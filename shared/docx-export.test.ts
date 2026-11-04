// @vitest-environment node
import {createRequire} from "node:module";
import {expect,test,vi} from "vitest";
import {exportDocxDocument} from "./docx-export";
import {convertDocxBuffer} from "./docx-import";
const require=createRequire(import.meta.url);
// Read the package with the same ZIP implementation used by the DOCX writer.
const JSZip=createRequire(require.resolve("docx"))("jszip");
const text=(value:string,marks:unknown[]=[])=>({type:"text",text:value,marks});
const paragraph=(...content:unknown[])=>({type:"paragraph",content});
async function output(content:unknown[],attrs:Record<string,unknown>={}) {
  const result=await exportDocxDocument({title:"Research / draft",contentJson:JSON.stringify({type:"doc",attrs,content})});
  const zip=await JSZip.loadAsync(Buffer.from(result.base64,"base64"));
  return {result,zip,xml:await zip.file("word/document.xml").async("string") as string};
}
test("Word export preserves formatted editable text, links, table cells and citation text through import",async()=>{
  const {result,zip,xml}=await output([
    {type:"heading",attrs:{level:1},content:[text("Research findings")]},
    paragraph(text("Bold evidence",[{type:"bold"}]),text(" and italic",[{type:"italic"}]),text(" (Smith, 2025)"),text("Open source",[{type:"link",attrs:{href:"https://example.org/paper"}}])),
    {type:"table",content:[{type:"tableRow",content:[{type:"tableHeader",content:[paragraph(text("Measure"))]},{type:"tableHeader",content:[paragraph(text("Value"))]}]},{type:"tableRow",content:[{type:"tableCell",content:[paragraph(text("Participants"))]},{type:"tableCell",content:[paragraph(text("42"))]}]}]},
  ]);
  expect(result.fileName).toBe("Research - draft.docx");expect(result.warnings).toEqual([]);
  expect(xml).toContain('w:pStyle w:val="Heading1"');expect(xml).toContain("<w:b/>");expect(xml).toContain("<w:i/>");expect(xml).toContain("<w:tbl>");
  expect(await zip.file("word/_rels/document.xml.rels").async("string")).toContain('Target="https://example.org/paper"');
  const imported=JSON.parse((await convertDocxBuffer(Buffer.from(result.base64,"base64"))).json);
  expect(imported.content[0]).toMatchObject({type:"heading",attrs:{level:1}});
  const serialized=JSON.stringify(imported);for(const value of ["Bold evidence","italic","(Smith, 2025)","Participants","42","https://example.org/paper"])expect(serialized).toContain(value);
  expect(imported.content.some((node:{type:string})=>node.type==="table")).toBe(true);
});
test("page settings and native footnotes survive in the Word package",async()=>{
  const {zip,xml}=await output([paragraph(text("Finding"),{type:"footnote",attrs:{refId:"note-1"}}),{type:"footnoteList",content:[{type:"footnoteItem",attrs:{refId:"note-1"},content:[text("Verified source detail")]}]}],{paperSize:"A4",orientation:"landscape",margin:"narrow",headerText:"Study header",footerText:"Study footer"});
  expect(xml).toContain('w:orient="landscape"');expect(xml).toContain('w:top="720"');expect(xml).toContain('w:footnoteReference w:id="1"');
  expect(await zip.file("word/footnotes.xml").async("string")).toContain("Verified source detail");
  expect(await zip.file("word/header1.xml").async("string")).toContain("Study header");expect(await zip.file("word/footer1.xml").async("string")).toContain("Study footer");
});
test("authorized images embed as real media with captions rather than exposing asset URLs",async()=>{
  const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=","base64");
  const resolveImage=vi.fn(async()=>({type:"png" as const,bytes:png}));
  const result=await exportDocxDocument({title:"Figure",contentJson:JSON.stringify({type:"doc",content:[{type:"image",attrs:{src:"/api/postgres/files/owned-id",alt:"Study diagram",caption:"Figure 1. Study design"}}]})},{resolveImage});
  const zip=await JSZip.loadAsync(Buffer.from(result.base64,"base64")),xml=await zip.file("word/document.xml").async("string");
  const media=Object.keys(zip.files).filter(name=>name.startsWith("word/media/")&&!name.endsWith("/"));expect(media).toHaveLength(1);
  expect(Buffer.from(await zip.file(media[0]).async("uint8array"))).toEqual(png);expect(xml).toContain("<w:drawing>");expect(xml).toContain("Figure 1. Study design");expect(xml).not.toContain("/api/postgres/files/");expect(result.imageCount).toBe(0);
});
test("unembedded images and unsupported visual features produce explicit warnings without dropping equation text",async()=>{
  const {result,xml}=await output([{type:"image",attrs:{src:"https://private.example/image",alt:"Diagram"}},paragraph({type:"mathInline",attrs:{expr:"x^2"}}),{type:"mathBlock",attrs:{expr:"E=mc^2"}}],{watermark:"Draft"});
  expect(result.imageCount).toBe(1);for(const term of ["image","LaTeX","watermark"])expect(result.warnings.join(" ")).toContain(term);expect(xml).toContain("x^2");expect(xml).toContain("E=mc^2");expect(xml).not.toContain("private.example");
});
test("ordered lists restart independently and do not number continuation paragraphs",async()=>{
  const list=(start:number)=>({type:"orderedList",attrs:{start},content:[{type:"listItem",content:[paragraph(text("Item")),paragraph(text("Continuation"))]}]});
  const {zip,xml}=await output([list(3),paragraph(text("Between lists")),list(1)]);
  expect(xml.match(/<w:numPr>/g)).toHaveLength(2);
  const numbering=await zip.file("word/numbering.xml").async("string");expect(numbering).toContain('w:start w:val="3"');expect(numbering).toContain('w:start w:val="1"');
});
test("corrupt documents fail instead of silently downloading an empty Word file",async()=>{
  for(const contentJson of ["broken","null",'{}'])await expect(exportDocxDocument({title:"Title",contentJson})).rejects.toThrow(/content/);
  const blank=await exportDocxDocument({title:"   ",contentJson:'{"type":"doc","content":[]}'});expect(blank.fileName).toBe("Untitled.docx");
});
test("oversized embedded images fail before package creation",async()=>{
  await expect(exportDocxDocument({title:"Image",contentJson:JSON.stringify({type:"doc",content:[{type:"image",attrs:{src:"local"}}]})},{resolveImage:async()=>({type:"png",bytes:new Uint8Array(8*1024*1024+1)})})).rejects.toThrow(/8 MB/);
});
test("orphan footnotes remain visible while referenced notes become native Word footnotes",async()=>{
  const {result,zip,xml}=await output([paragraph(text("Finding"),{type:"footnote",attrs:{refId:"kept"}}),{type:"footnoteList",content:[{type:"footnoteItem",attrs:{refId:"kept"},content:[text("Referenced source")]},{type:"footnoteItem",attrs:{refId:"orphan"},content:[text("Never lose this orphan note")]}]}]);
  expect(xml).toContain("Never lose this orphan note");expect(xml).not.toContain("Referenced source");
  expect(await zip.file("word/footnotes.xml").async("string")).toContain("Referenced source");
  expect(result.warnings.join(" ")).toContain("Unreferenced footnotes");
});
test("advanced formatting approximations warn only when those attributes are present",async()=>{
  const {result}=await output([
    paragraph(text("Custom highlights",[{type:"highlight",attrs:{color:"#ff0000"}},{type:"textStyle",attrs:{letterSpacing:"0.05em"}}])),
    {type:"orderedList",attrs:{listStyle:"i"},content:[{type:"listItem",content:[paragraph(text("Roman item"))]}]},
    {type:"table",content:[{type:"tableRow",content:[{type:"tableCell",attrs:{colwidth:[120]},content:[paragraph(text("Sized cell"))]}]}]},
  ]);
  const warnings=result.warnings.join(" ");for(const feature of ["highlight","letter spacing","list-marker","column widths"])expect(warnings).toContain(feature);
  expect((await output([paragraph(text("Ordinary text"))])).result.warnings).toEqual([]);
});
