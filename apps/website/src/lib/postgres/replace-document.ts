import type {Node} from '@tiptap/pm/model';
import {Transform} from '@tiptap/pm/transform';
/** Include document-level page layout in collaborative replacements. */
export function replaceDocument(before:Node,after:Node){
 const transform=new Transform(before);
 if(!before.content.eq(after.content))transform.replaceWith(0,before.content.size,after.content);
 for(const [name,value] of Object.entries(after.attrs))if(JSON.stringify(before.attrs[name])!==JSON.stringify(value))transform.setDocAttribute(name,value);
 return transform;
}
