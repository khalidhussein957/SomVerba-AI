import {expect,test} from 'vitest';
import {isReloadedCursorCancellation,isSuccessfulDocumentPoll,type RecordedPageError} from './page-errors';
const url='http://localhost:3200/api/postgres/documents/doc-id/cursors';
const event:RecordedPageError={message:'/localhost:3200/api/postgres/documents/doc-id/cursors due to access control checks.',stack:`Fetch API cannot load ${url} due to access control checks.\n at request`,reload:{start:10,end:20,origin:'http://localhost:3200'}};
test('requires a successful fresh exact cursor request after explicit WebKit reload',()=>{expect(isReloadedCursorCancellation(event,'webkit',[{url,started:21}])).toBe(true);for(const success of [[],[{url,started:19}],[{url:url+'/other',started:21}]])expect(isReloadedCursorCancellation(event,'webkit',success)).toBe(false);});
test('never filters runtime errors, real access failures outside reload, other origins, endpoints or browsers',()=>{
 const success=[{url,started:21}];for(const error of [{...event,reload:undefined},{...event,stack:'TypeError: Cannot read property x'},{...event,stack:event.stack!.replace('/cursors','/steps')},{...event,stack:event.stack!.replace('localhost:3200','evil.example')},{...event,reload:{...event.reload!,end:undefined}}])expect(isReloadedCursorCancellation(error,'webkit',success)).toBe(false);
 for(const browser of ['firefox','chromium'])expect(isReloadedCursorCancellation(event,browser,success)).toBe(false);
});

test('reload synchronization matches a successful metadata poll for the exact document',()=>{
 const poll={url:'http://localhost:3200/api/postgres/editor/documents.get',status:200,method:'POST',documentId:'document-one'};
 expect(isSuccessfulDocumentPoll(poll,'document-one')).toBe(true);
 for(const changed of [{...poll,status:403},{...poll,method:'GET'},{...poll,documentId:'document-two'},{...poll,url:'http://localhost:3200/api/postgres/editor/documents.list'}])expect(isSuccessfulDocumentPoll(changed,'document-one')).toBe(false);
});
