import {recordPageErrors} from './page-errors';
import {test,expect,type Page} from './postgres-fixtures';
import {readFile} from 'node:fs/promises';
import mammoth from 'mammoth';
async function login(page:Page){const subnet=crypto.randomUUID().slice(0,8).match(/.{4}/g)!.join(':');await page.context().setExtraHTTPHeaders({'x-forwarded-for':`2001:db8:${subnet}::1`,'cf-connecting-ip':`2001:db8:${subnet}::1`});await page.goto('/postgres');await page.getByLabel('Email',{exact:true}).fill('postgres-e2e-0@example.test');await page.getByLabel('Password',{exact:true}).fill('Postgres-e2e-password-123!');await page.getByRole('button',{name:'Continue',exact:true}).click();await expect(page.getByText('Signed in as Student 0')).toBeVisible();}
async function operation(page:Page,name:string,args:unknown){const response=await page.request.post(`/api/postgres/editor/${name}`,{headers:{origin:'http://localhost:3200'},data:args});expect(response.ok(),await response.text()).toBeTruthy();return response.json();}

test('clean editor exposes advanced tools on demand and exports the latest title and text to Word',async({page},testInfo)=>{
 await login(page);
 const id=await operation(page,'documents.create',{title:'Before export'});
 await page.goto(`/dashboard/documents/${id}`);
 const editor=page.locator('.sv-postgres-editor');
 await expect(editor).toHaveAttribute('contenteditable','true');
 await expect(page.getByRole('region',{name:'Advanced document tools'})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Open assistant',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Tools',exact:true}).click();
 await page.getByRole('menuitem',{name:'Review',exact:true}).click();
 await expect(page.getByRole('region',{name:'Advanced document tools'})).toBeVisible();
 await page.getByRole('button',{name:'Close advanced tools',exact:true}).click();
 await expect(page.getByRole('region',{name:'Advanced document tools'})).toHaveCount(0);
 await page.getByRole('textbox',{name:'Document title',exact:true}).fill('Latest Word title');
 await editor.fill('Latest student evidence exported without losing pending edits.');
 // Do not wait for autosave: exporting must settle pending title and content itself.
 const download=page.waitForEvent('download');
 await page.getByRole('button',{name:'File',exact:true}).click();
 await page.getByRole('menuitem',{name:'Export as DOCX',exact:true}).click();
 const file=await download;
 expect(file.suggestedFilename()).toMatch(/^Latest[-_ ]Word[-_ ]title\.docx$/i);
 const path=await file.path();expect(path).not.toBeNull();
 const extracted=await mammoth.extractRawText({buffer:await readFile(path!)});
 expect(extracted.value).toContain('Latest student evidence exported without losing pending edits.');
 const saved=await operation(page,'documents.get',{id});
 expect(saved.title).toBe('Latest Word title');
 expect(saved.contentJson).toContain('Latest student evidence exported without losing pending edits.');
 await page.screenshot({path:testInfo.outputPath('clean-editor.png'),fullPage:true});
});

test('editor comments use a custom multiline dialog and cancellation preserves selected text',async({page,browserName,isMobile},testInfo)=>{
 await login(page);
 const id=await operation(page,'documents.create',{title:'Custom comment dialog'});
 await page.goto(`/dashboard/documents/${id}`);
 const editor=page.locator('.sv-postgres-editor');
 await expect(editor).toHaveAttribute('contenteditable','true');
 await editor.fill('Evidence needing a source');
 if(browserName==='webkit'&&isMobile){
  // iOS emulation does not implement desktop select-all. Use the browser's
  // selection API and real selectionchange event so the editor observes it.
  await editor.evaluate(element=>{
   element.focus();
   const range=document.createRange();range.selectNodeContents(element);
   const selection=window.getSelection()!;selection.removeAllRanges();selection.addRange(range);
   document.dispatchEvent(new Event('selectionchange'));
  });
 }else await editor.press('ControlOrMeta+A');
 // Desktop WebKit includes the paragraph's trailing line break in select-all.
 await expect.poll(()=>page.evaluate(()=>window.getSelection()?.toString().trim())).toBe('Evidence needing a source');
 await page.getByRole('button',{name:'Tools',exact:true}).click();
 await page.getByRole('menuitem',{name:'Review',exact:true}).click();
 await expect(page.getByRole('button',{name:'Comment',exact:true})).toBeEnabled();
 await page.getByRole('button',{name:'Comment',exact:true}).click();
 const dialog=page.getByRole('dialog');
 await expect(dialog.getByRole('textbox',{name:'Comment:',exact:true})).toBeVisible();
 await dialog.getByRole('textbox',{name:'Comment:',exact:true}).fill('First line\nSecond line');
 await page.screenshot({path:testInfo.outputPath('comment-dialog.png'),fullPage:true});
 await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
 await expect(dialog).toHaveCount(0);
 await expect(editor).toHaveText('Evidence needing a source');
 await expect(editor.locator('[data-comment-thread]')).toHaveCount(0);
});
test('full main editor renders rich content and saves edits through refresh',async({page,browserName})=>{
 const errors=recordPageErrors(page,browserName);await login(page);
 const id=await operation(page,'documents.create',{title:'Rich migration browser'});
 const json={type:'doc',content:[{type:'heading',attrs:{level:2},content:[{type:'text',text:'Research heading'}]},{type:'paragraph',content:[{type:'text',text:'Formatted evidence',marks:[{type:'bold'},{type:'textStyle',attrs:{fontFamily:'Georgia',fontSize:'18px'}}]}]},{type:'table',content:[{type:'tableRow',content:[{type:'tableCell',attrs:{colspan:1,rowspan:1,colwidth:[140]},content:[{type:'paragraph',content:[{type:'text',text:'Verified table cell'}]}]}]}]},{type:'paragraph',content:[{type:'text',text:'Append here'}]}]};
 await operation(page,'documents.updateContent',{id,contentJson:JSON.stringify(json)});await page.goto(`/dashboard/documents/${id}`);
 const editor=page.locator('.sv-postgres-editor');await expect(editor).toHaveAttribute('contenteditable','true');await expect(editor.locator('h2')).toHaveText('Research heading');await expect(editor.locator('strong')).toHaveText('Formatted evidence');await expect(editor.locator('td')).toHaveText('Verified table cell');
 await editor.locator('p').last().click();await page.keyboard.press('End');await page.keyboard.type(' saved browser edit');await expect(page.getByTestId('editor-status')).toHaveText('Shared notes saved.');await errors.reload();await expect(editor).toContainText('Append here saved browser edit');await expect(editor.locator('td')).toHaveText('Verified table cell');await expect.poll(errors.unexpected).toEqual([]);
});
test('main editor uses each document own saved content across navigation and history snapshots',async({page})=>{
 await login(page);const first=await operation(page,'documents.create',{title:'First identity'}),second=await operation(page,'documents.create',{title:'Second identity'});
 for(const [id,text] of [[first,'First student content'],[second,'Second student content']])await operation(page,'documents.updateContent',{id,contentJson:JSON.stringify({type:'doc',content:[{type:'paragraph',content:[{type:'text',text}]}]})});
 await page.goto(`/dashboard/documents/${first}`);const editor=page.locator('.sv-postgres-editor');await expect(editor).toHaveText('First student content');await page.goto(`/dashboard/documents/${second}`);await expect(editor).toHaveText('Second student content');await editor.fill('Second student revised');await expect(page.getByTestId('editor-status')).toHaveText('Shared notes saved.');
 await page.goto(`/dashboard/documents/${first}`);await expect(editor).toHaveText('First student content');const firstSaved=await operation(page,'documents.get',{id:first});expect(firstSaved.contentJson).toContain('First student content');expect(firstSaved.contentJson).not.toContain('Second student');
});
