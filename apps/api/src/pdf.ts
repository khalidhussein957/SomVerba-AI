import pdfjs from 'pdf-parse/lib/pdf.js/v1.10.100/build/pdf.js';

// The Node parser dynamically requires its version. Pin the same engine for a
// static Worker bundle and disable code generation/font rendering (text only).
Object.assign(globalThis,{PDFJS:{disableWorker:true,isEvalSupported:false,disableFontFace:true}});
export default async function extractPdf(bytes:Uint8Array):Promise<{text:string;numpages:number}>{
 const document=await pdfjs.getDocument({data:new Uint8Array(bytes)});
 try{
  let text='';
  for(let page=1;page<=document.numPages;page++){
   const content=await (await document.getPage(page)).getTextContent({normalizeWhitespace:false,disableCombineTextItems:false});
   let lastY:number|undefined,paragraph='';
   for(const item of content.items){paragraph+=(lastY===undefined||lastY===item.transform[5]?'':'\n')+item.str;lastY=item.transform[5];}
   text+='\n\n'+paragraph;
   if(text.length>1_000_000)throw new Error('Extracted file exceeds one million characters');
  }
  return {text,numpages:document.numPages};
 }finally{await document.destroy();}
}
