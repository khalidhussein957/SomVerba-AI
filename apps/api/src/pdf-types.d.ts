declare module 'pdf-parse/lib/pdf.js/v1.10.100/build/pdf.js' {
 const pdfjs:{getDocument(input:{data:Uint8Array}):Promise<{numPages:number;getPage(index:number):Promise<{getTextContent(options:unknown):Promise<{items:{str:string;transform:number[]}[]}>}>;destroy():Promise<void>}>};
 export default pdfjs;
}
