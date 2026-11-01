// Representative JSON from the legacy editor's node/attribute contracts.
// Intentionally independent of the PostgreSQL schema: these unmapped defaults
// must be rejected, not silently stripped during activation.
const paragraph=(text:string)=>({type:'paragraph',attrs:{textAlign:null,lineHeight:null,spaceBefore:null,spaceAfter:null,hangingIndent:null},content:[{type:'text',text}]});
export const legacyRichDocument={type:'doc',attrs:{paperSize:'Letter',orientation:'portrait',margin:'normal',headerText:'',footerText:'',watermark:''},content:[
  paragraph('Legacy paragraph'),
  {type:'taskList',content:[{type:'taskItem',attrs:{checked:true},content:[paragraph('Legacy task')]}]},
  {type:'table',content:[{type:'tableRow',content:[{type:'tableCell',attrs:{colspan:1,rowspan:1,colwidth:[120],align:null},content:[paragraph('Legacy cell')]}]}]},
]};
