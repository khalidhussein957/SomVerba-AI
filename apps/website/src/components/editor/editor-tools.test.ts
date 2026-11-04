// @vitest-environment jsdom
import {act, createElement, type ComponentProps} from "react";
import {createRoot, type Root} from "react-dom/client";
import {Editor} from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import {afterEach, beforeEach, expect, test, vi} from "vitest";
import {EditorRibbon} from "./editor-ribbon";
import {useUIStore} from "@/stores/ui";

let editor: Editor, root: Root, container: HTMLDivElement;
beforeEach(()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  editor=new Editor({extensions:[StarterKit],content:"<p>Text</p>"});
  container=document.createElement("div");document.body.append(container);root=createRoot(container);
});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();editor.destroy();vi.unstubAllGlobals();});
const props = () => ({editor,canEdit:true,hasSelection:false,onRunAi:vi.fn(),onOpenPanel:vi.fn(),onToggleFocus:vi.fn(),onTogglePanel:vi.fn(),onFindReplace:vi.fn(),onInsertImage:vi.fn(),onExport:vi.fn(),onImportDocx:vi.fn(),onPrint:vi.fn(),onDelete:vi.fn(),panelOpen:false,focusMode:false,wordCount:1,documentId:"one",workspaceId:null,citationStyle:"apa",onSetCitationStyle:vi.fn(),toolbar:actions=>createElement("div",null,actions)} satisfies ComponentProps<typeof EditorRibbon>);
async function openMenu(name:string){
  const button=[...document.querySelectorAll("button")].find(button=>button.textContent===name)!;
  await act(async()=>button.dispatchEvent(new MouseEvent("pointerdown",{bubbles:true,button:0,ctrlKey:false})));
}

test("advanced tools are hidden until selected, and can be closed",async()=>{
  await act(async()=>root.render(createElement(EditorRibbon,props())));
  expect(document.querySelector('[aria-label="Advanced document tools"]')).toBeNull();
  await openMenu("Tools");
  await act(async()=>[...document.querySelectorAll('[role="menuitem"]')].find(item=>item.textContent==="Insert")!.dispatchEvent(new MouseEvent("click",{bubbles:true})));
  expect(document.querySelector('[aria-label="Advanced document tools"]')?.textContent).toContain("Insert");
  await act(async()=>document.querySelector<HTMLButtonElement>('[aria-label="Close advanced tools"]')!.click());
  expect(document.querySelector('[aria-label="Advanced document tools"]')).toBeNull();
});

test("DOCX export is the first file action and works without opening advanced tools",async()=>{
  const properties=props();
  await act(async()=>root.render(createElement(EditorRibbon,{...properties,exportBusy:true})));
  expect([...document.querySelectorAll("button")].find(button=>button.textContent==="File")?.disabled).toBe(true);
  await act(async()=>root.render(createElement(EditorRibbon,properties)));
  await openMenu("File");
  const first=document.querySelector('[role="menuitem"]')!;
  expect(first.textContent).toBe("Export as DOCX");
  await act(async()=>first.dispatchEvent(new MouseEvent("click",{bubbles:true})));
  expect(properties.onExport).toHaveBeenCalledWith("docx");
});

test("old saved layouts cannot reopen the assistant or full ribbon",()=>{
  const current=useUIStore.getInitialState();
  expect(current.editorPanelOpen).toBe(false);
  const hydrated=useUIStore.persist.getOptions().merge!({editorPanelOpen:true,ribbonVisible:true,editorPanelTab:"research",activeWorkspaceId:"workspace-one"},current);
  expect(hydrated.editorPanelOpen).toBe(false);
  expect(hydrated).not.toHaveProperty("ribbonVisible");
  expect(hydrated.editorPanelTab).toBe("research");
  expect(hydrated.activeWorkspaceId).toBe("workspace-one");
});
