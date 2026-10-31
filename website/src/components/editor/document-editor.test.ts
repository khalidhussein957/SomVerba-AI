// @vitest-environment jsdom
import {act,createElement,StrictMode,useState} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,expect,test,vi} from 'vitest';
import {DocumentEditor} from './document-editor';
const boundary=vi.hoisted(()=>({expectedDocId:'document-1',doc:undefined as undefined|null|{role:string;archived:boolean;contentJson:string;title:string},session:true,render:vi.fn()}));
vi.mock('@/lib/postgres/session',()=>({usePostgresSession:()=>({data:boundary.session?{user:{id:'student-1'}}:null})}));
vi.mock('@/lib/postgres/editor-api',()=>({api:{documents:{get:{name:'documents.get'}}},useQuery:(_operation:unknown,args:unknown)=>{expect(args).toEqual({id:boundary.expectedDocId});return boundary.doc;}}));
vi.mock("@/app/[locale]/postgres/editor",()=>({PostgresEditor:(props:Record<string,unknown>)=>{const [instance]=useState(()=>crypto.randomUUID());boundary.render({...props,instance});return createElement('div',{'data-testid':'postgres-editor'});}}));
vi.mock('next/navigation',()=>({useRouter:()=>({push:vi.fn()})}));
vi.mock("@/lib/use-streaming-rewrite", () => ({ useStreamingRewrite: () => ({ status: { kind: "idle" }, partial: "" }) }));
vi.mock("@/lib/import-docx", () => ({ convertDocx: vi.fn() }));
vi.mock("./compact-toolbar", () => ({ CompactToolbar: () => null }));
vi.mock("./margin-notes", () => ({ MarginNotes: () => null }));
vi.mock("./editor-ribbon", () => ({ EditorRibbon: () => null }));
vi.mock("./find-replace-dialog", () => ({ FindReplaceDialog: () => null }));
vi.mock("./inline-editor-popover", () => ({ InlineEditorPopover: () => null }));
vi.mock("./editor-right-panel", () => ({ EditorRightPanel: () => null }));
vi.mock("./mention-picker", () => ({ MentionPicker: () => null }));


let root:Root,container:HTMLDivElement;
const content={type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'First saved document'}]}]};
const saved={title:'First',role:'editor',archived:false,contentJson:JSON.stringify(content)};
beforeEach(()=>{vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);boundary.doc=undefined;boundary.session=true;boundary.expectedDocId='document-1';container=document.createElement('div');document.body.append(container);root=createRoot(container);});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();vi.clearAllMocks();vi.unstubAllGlobals();});
async function render(id='document-1'){boundary.expectedDocId=id;await act(async()=>root.render(createElement(StrictMode,null,createElement(DocumentEditor,{docId:id}))));}
test('waits for authentication and document metadata before starting a PostgreSQL editor session',async()=>{await render();expect(boundary.render).not.toHaveBeenCalled();boundary.doc=saved;boundary.session=false;await render();expect(boundary.render).not.toHaveBeenCalled();boundary.session=true;await render();expect(boundary.render).toHaveBeenCalled();});
test.each(['admin','editor','viewer'])('passes the exact document identity and %s permission to the shared editor',async role=>{boundary.doc={...saved,role};await render();const props=boundary.render.mock.lastCall![0];expect(props).toMatchObject({project:{id:'document-1',role,archived:false},userId:'student-1',resource:'documents'});expect(props.renderEditor).toEqual(expect.any(Function));expect(props).not.toHaveProperty('initialContent');});
test('missing documents never initialize an editable session',async()=>{boundary.doc=null;await render();expect(boundary.render).not.toHaveBeenCalled();expect(container.textContent).toContain('Document not found');});
test('switching documents uses the second document identity and permission without copying stale content',async()=>{boundary.doc=saved;await render();const firstInstance=boundary.render.mock.lastCall![0].instance;boundary.doc=undefined;await render('document-2');const calls=boundary.render.mock.calls.length;boundary.doc={...saved,title:'Second',role:'viewer',archived:true,contentJson:JSON.stringify({type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Different content'}]}]})};await render('document-2');expect(boundary.render.mock.calls.length).toBeGreaterThan(calls);expect(boundary.render.mock.lastCall![0].instance).not.toBe(firstInstance);expect(boundary.render.mock.lastCall![0]).toMatchObject({project:{id:'document-2',role:'viewer',archived:true},resource:'documents'});expect(boundary.render.mock.lastCall![0]).not.toHaveProperty('initialContent');});

test('cached document navigation remounts the collaboration session immediately',async()=>{boundary.doc=saved;await render();const first=boundary.render.mock.lastCall![0].instance;boundary.doc={...saved,title:'Cached second'};await render('document-2');expect(boundary.render.mock.lastCall![0].instance).not.toBe(first);});
