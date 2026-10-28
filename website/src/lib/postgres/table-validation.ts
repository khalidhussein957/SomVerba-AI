import type { Fragment, Node, Slice } from '@tiptap/pm/model';

// Bound the expanded grid, not just serialized JSON, before any TableMap/rendering.
export const TABLE_LIMITS={rows:200,columns:100,slots:10000,columnWidth:10000};
function dimensions(cell:Node) {
  const {colspan,rowspan,colwidth}=cell.attrs;
  if(!Number.isInteger(colspan) || colspan<1 || colspan>TABLE_LIMITS.columns ||
    !Number.isInteger(rowspan) || rowspan<1 || rowspan>TABLE_LIMITS.rows ||
    (colwidth!==null && (!Array.isArray(colwidth) || colwidth.length!==colspan ||
      colwidth.some((value:unknown)=>typeof value!=='number' || !Number.isInteger(value) || value<0 || value>TABLE_LIMITS.columnWidth))))
    throw new Error('Invalid or oversized table');
  return {colspan,rowspan};
}

// Clipboard slices may contain incomplete rows/cells. Bound the rectangular
// padding the table paste handler will allocate, without rejecting valid clips.
export function validatePastedTables(slice:Slice) {
  let total=0;
  const fail=()=>{throw new Error('Invalid or oversized pasted table');};
  function rows(groups:Node[][]) {
    if(groups.length>TABLE_LIMITS.rows)fail();
    const widths:number[]=groups.map(()=>0);
    groups.forEach((cells,index)=>cells.forEach(cell=>{
      const {colspan,rowspan}=dimensions(cell);
      if(index+rowspan>TABLE_LIMITS.rows)fail();
      for(let row=index;row<index+rowspan;row++){
        widths[row]=(widths[row]??0)+colspan;
        if(widths[row]>TABLE_LIMITS.columns)fail();
      }
    }));
    const width=Math.max(0,...widths);
    if(!width)fail();
    total+=width*Math.max(groups.length,widths.length);
    if(total>TABLE_LIMITS.slots)fail();
    for(const cells of groups)for(const cell of cells)walk(cell.content);
  }
  function children(node:Node){const result:Node[]=[];node.forEach(child=>result.push(child));return result;}
  function walk(fragment:Fragment) {
    for(let i=0;i<fragment.childCount;) {
      const node=fragment.child(i),role=node.type.spec.tableRole;
      if(role==='table'){rows(children(node).map(children));i++;}
      else if(role==='row') {
        const group:Node[][]=[];
        while(i<fragment.childCount && fragment.child(i).type.spec.tableRole==='row')group.push(children(fragment.child(i++)));
        rows(group);
      } else if(role==='cell' || role==='header_cell') {
        const group:Node[]=[];
        while(i<fragment.childCount && ['cell','header_cell'].includes(fragment.child(i).type.spec.tableRole??''))group.push(fragment.child(i++));
        rows([group]);
      } else {walk(node.content);i++;}
    }
  }
  walk(slice.content);
}

export function validateEditorTables(doc:Node) {
  let totalSlots=0;
  const fail=()=>{throw new Error('Invalid or oversized table');};
  doc.descendants(table=>{
    if(table.type.name!=='table')return;
    const height=table.childCount;
    if(!height || height>TABLE_LIMITS.rows)fail();
    const occupied=Array.from({length:height},()=>new Set<number>());
    let width=0;
    table.forEach((row,_offset,r)=>{
      let column=0;
      row.forEach(cell=>{
        while(occupied[r].has(column))column++;
        const {colspan,rowspan}=dimensions(cell);
        if(rowspan>height-r || column+colspan>TABLE_LIMITS.columns)fail();
        totalSlots+=colspan*rowspan;
        if(totalSlots>TABLE_LIMITS.slots)fail();
        for(let y=r;y<r+rowspan;y++)for(let x=column;x<column+colspan;x++){
          if(occupied[y].has(x))fail();occupied[y].add(x);
        }
        column+=colspan;width=Math.max(width,column);
      });
    });
    if(!width || occupied.some(row=>row.size!==width))fail();
  });
}
