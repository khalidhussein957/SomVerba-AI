import {test, expect} from '@playwright/test';
import {createServer} from 'node:http';

test.describe('Word support navigation',()=>{
  test.afterEach(async({page,browserName})=>{if(browserName==='firefox')await page.goto('about:blank');});
  for(const signedIn of [true,false])test(`contact navigation respects the browser session (${signedIn?'signed in':'guest'})`,async({page})=>{
    // Playwright omits the JSON MIME type for json:null; keep the guest response
    // faithful to the API and avoid Firefox sniffing an intercepted unknown type.
    await page.route('**/api/postgres/auth/get-session',route=>route.fulfill({contentType:'application/json',json:signedIn?{user:{id:'support-student',name:'Student',email:'student@test.example',emailVerified:true}}:null}));
    const sessionLoaded=page.waitForResponse('**/api/postgres/auth/get-session');
    await page.setViewportSize({width:1280,height:900});
    await page.goto('/en/contact');await sessionLoaded;
    const label=signedIn?'Dashboard':'Get started';
    const destination=signedIn?'/en/dashboard':'/en/auth/sign-up';
    const header=page.getByRole('banner');
    await expect(header.getByRole('link',{name:label,exact:true})).toHaveAttribute('href',destination);
    if(signedIn)await expect(page.getByRole('link',{name:'Sign in',exact:true})).toHaveCount(0);
    else await expect(header.getByRole('link',{name:'Sign in',exact:true})).toBeVisible();
    await expect(page.getByRole('contentinfo').getByRole('link',{name:signedIn?'Dashboard':'Create account',exact:true})).toHaveAttribute('href',destination);
    if(signedIn)await expect(page.getByRole('link',{name:'Create account',exact:true})).toHaveCount(0);
    await page.setViewportSize({width:360,height:800});
    await expect(header.getByRole('link',{name:label,exact:true})).toHaveAttribute('href',destination);
    await page.getByRole('button',{name:'Open navigation',exact:true}).click();
    const menu=page.getByRole('dialog');
    await expect(menu.getByRole('link',{name:label,exact:true})).toHaveAttribute('href',destination);
    await expect(menu.getByRole('link',{name:'Sign in',exact:true})).toHaveCount(signedIn?0:1);
  });
});

test.describe('Office taskpane', () => {
let pageErrors:string[];
test.beforeEach(async ({page}) => {
  pageErrors=[];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.route('https://appsforoffice.microsoft.com/**', route => route.fulfill({contentType:'application/javascript', body:`
    window.history.pushState = null;
    window.history.replaceState = null;
    window.wordMock = {text: 'A student passage.', inserted: '', location: '', reads: 0, writes: 0, failWrite: false, tracked: 0, failRead: false};
    let queued = null, trackingPending = false;
    const range = {get text(){return window.wordMock.text}, load(){}, insertText(text, location){queued={text,location};}};
    const context = {document:{getSelection(){window.wordMock.reads++;return range}},trackedObjects:{add(){window.wordMock.tracked++;trackingPending=true;},remove(){window.wordMock.tracked--;trackingPending=false;}},sync:async()=>{
      if(trackingPending){trackingPending=false;if(window.wordMock.failRead){window.wordMock.failRead=false;throw new Error('Selection tracking acknowledgement lost');}}
      if(queued){const write=queued;queued=null;window.wordMock.inserted=write.text;window.wordMock.location=write.location;window.wordMock.writes++;
        if(window.wordMock.failWrite)throw new Error('Host acknowledgement lost');}
    }};
    window.Word = {run:async(first,second)=>(second || first)(context)};
    window.Office = {onReady:async()=>({host:'Word'}),context:{requirements:{isSetSupported:()=>true}}};
  `}));
  await page.route('**/api/postgres/extension/**', async route => {
    const path = new URL(route.request().url()).pathname.split('/').pop();
    const result = path === 'exchange' ? {token:'b'.repeat(64),expiresAt:Date.now()+3_600_000}
      : path === 'user' ? {name:'Student'} : path === 'rewrite' ? {text:'A clearer student passage.'} : {revoked:true};
    await route.fulfill({json:result});
  });
  await page.goto('/en/word/taskpane');
  await page.getByLabel('Connection code').fill('a'.repeat(64));
  await page.getByRole('button',{name:'Connect',exact:true}).click();
  await expect(page.getByText('Connected as Student')).toBeVisible();
  await page.getByText('Preview selection without AI', {exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>typeof history.pushState + ':' + typeof history.replaceState)).toBe('function:function');
});
test.afterEach(async ({page, browserName}) => {
  // Firefox can stall disposing a context with the Next dev page still active.
  // Complete the page unload first; keep timeout and trace failures visible.
  if (browserName === 'firefox') await page.goto('about:blank');
  expect(pageErrors).toEqual([]);
});

test('one click reads and rewrites, with no automatic document change', async ({page}, testInfo) => {
  await page.getByText('Preview selection without AI',{exact:true}).click();
  await page.setViewportSize({width:320,height:720});
  const request=page.waitForRequest('**/api/postgres/extension/rewrite');
  await page.getByRole('button',{name:'Fix grammar',exact:true}).click();
  expect((await request).postDataJSON()).toMatchObject({text:'A student passage.',intent:'fix'});
  await expect(page.getByRole('textbox',{name:'Suggestion',exact:true})).toHaveValue('A clearer student passage.');
  expect(await page.evaluate(()=> (window as unknown as {wordMock:{writes:number}}).wordMock.writes)).toBe(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:testInfo.outputPath('word-one-click.png'),fullPage:true});
});

test('all one-click actions capture the latest selection without editing Word', async ({page}) => {
  for(const [index,[label,intent]] of [['Improve clarity','improve'],['Fix grammar','fix'],['Rewrite','rewrite'],['Shorten','shorten']].entries()) {
    const text='Fresh passage '+index;
    await page.evaluate(text=>{(window as unknown as {wordMock:{text:string}}).wordMock.text=text;},text);
    const pending=page.waitForRequest('**/api/postgres/extension/rewrite');
    await page.getByRole('button',{name:label,exact:true}).click();
    expect((await pending).postDataJSON()).toMatchObject({text,intent});
    await expect(page.getByRole('textbox',{name:'Suggestion',exact:true})).toHaveValue('A clearer student passage.');
    await expect(page.getByRole('button',{name:label,exact:true})).toBeEnabled();
  }
  expect(await page.evaluate(()=>(window as unknown as {wordMock:{writes:number}}).wordMock.writes)).toBe(0);
});

test('failed action capture preserves an ambiguous retry and its task', async ({page}) => {
  const bodies:unknown[]=[];
  await page.route('**/api/postgres/extension/rewrite',async route=>{
    bodies.push(route.request().postDataJSON());
    await route.fulfill({json:bodies.length===1?{}:{text:'Recovered suggestion.'}});
  });
  await page.getByRole('button',{name:'Fix grammar',exact:true}).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('incomplete suggestion');
  await page.evaluate(()=>{(window as unknown as {wordMock:{failRead:boolean}}).wordMock.failRead=true;});
  await page.getByRole('button',{name:'Shorten',exact:true}).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Selection tracking acknowledgement lost');
  await page.getByRole('button',{name:'Generate suggestion',exact:true}).click();
  await expect(page.getByRole('textbox',{name:'Suggestion',exact:true})).toHaveValue('Recovered suggestion.');
  expect(bodies).toHaveLength(2);expect(bodies[1]).toEqual(bodies[0]);
});

test('a stalled request times out, unlocks editing and retries the same charged request', async ({page}) => {
  await page.clock.install();
  const bodies:unknown[]=[];let stalled:import('@playwright/test').Route|undefined;
  await page.route('**/api/postgres/extension/rewrite',async route=>{
    bodies.push(route.request().postDataJSON());
    if(bodies.length===1){stalled=route;return;}
    await route.fulfill({json:{text:'Recovered cached answer.'}});
  });
  const started=page.waitForRequest('**/api/postgres/extension/rewrite');
  await page.getByRole('button',{name:'Fix grammar',exact:true}).click();await started;
  await expect(page.getByRole('button',{name:'Fix grammar',exact:true})).toBeDisabled();
  await page.clock.fastForward(60_001);
  await expect(page.getByRole('main').getByRole('alert')).toContainText('request took too long');
  await expect(page.getByRole('button',{name:'Fix grammar',exact:true})).toBeEnabled();
  await stalled?.abort().catch(()=>{});
  await page.getByRole('button',{name:'Fix grammar',exact:true}).click();
  await expect(page.getByRole('textbox',{name:'Suggestion',exact:true})).toHaveValue('Recovered cached answer.');
  expect(bodies).toHaveLength(2);expect(bodies[1]).toEqual(bodies[0]);
  expect(await page.evaluate(()=>(window as unknown as {wordMock:{writes:number}}).wordMock.writes)).toBe(0);
});

test('a stalled response body is aborted and manual preview preserves the cached retry', async ({page}) => {
  const bodies:{requestId:string}[]=[];
  const committed=new Set<string>();
  const server=createServer((req,res)=>{
    res.setHeader('Access-Control-Allow-Origin','*');
    res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');
    if(req.method==='OPTIONS'){res.writeHead(204);res.end();return;}
    let body='';req.on('data',chunk=>{body+=chunk;});
    req.on('end',()=>{
      const payload=JSON.parse(body) as {requestId:string};
      bodies.push(payload);committed.add(payload.requestId);
      res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
      if(bodies.length===1){
        res.flushHeaders();res.write('{"text":"');
      }else res.end(JSON.stringify({text:'Recovered streamed answer.'}));
    });
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    const address=server.address();
    if(!address||typeof address==='string')throw new Error('Missing test server port');
    const url=`http://127.0.0.1:${address.port}/rewrite`;
    // Observe the native body reader, not socket disposal (which differs by engine).
    // Route this request to a real local stream; WebKit cannot fulfill mocked redirects.
    await page.evaluate(endpoint=>{
      const nativeFetch=window.fetch.bind(window);
      window.fetch=async (...args)=>{
        const response=await nativeFetch(args[0]==='/api/postgres/extension/rewrite'?endpoint:args[0],args[1]);
        if(response.url.endsWith('/rewrite')){
          const json=response.json.bind(response);
          response.json=async ()=>{
            try{return await json();}catch(error){
              (window as unknown as {bodyReadError:string}).bodyReadError=(error as Error).name;
              throw error;
            }
          };
        }
        return response;
      };
    },url);
    await page.clock.install();
    const headers=page.waitForResponse(response=>response.url()===url&&response.status()===200);
    await page.getByRole('button',{name:'Fix grammar',exact:true}).click();await headers;
    await expect(page.getByRole('button',{name:'Fix grammar',exact:true})).toBeDisabled();
    await expect(page.getByRole('textbox',{name:'Suggestion',exact:true})).toHaveCount(0);
    await page.clock.fastForward(60_001);
    await expect(page.getByRole('main').getByRole('alert')).toContainText('request took too long');
    await expect.poll(()=>page.evaluate(()=>(window as unknown as {bodyReadError:string}).bodyReadError)).toBe('AbortError');
    await page.getByRole('button',{name:'Read selection',exact:true}).click();
    await page.getByRole('button',{name:'Generate suggestion',exact:true}).click();
    await expect(page.getByRole('textbox',{name:'Suggestion',exact:true})).toHaveValue('Recovered streamed answer.');
    expect(bodies).toHaveLength(2);expect(bodies[1]).toEqual(bodies[0]);expect(committed.size).toBe(1);
    expect(await page.evaluate(()=>(window as unknown as {wordMock:{writes:number}}).wordMock.writes)).toBe(0);
  }finally{
    server.closeAllConnections();
    await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
  }
});

test('explicit selection, preview and apply; refresh forgets the connection', async ({page}, testInfo) => {
  await expect(page.getByLabel('Original selection')).toHaveCount(0);
  await page.getByRole('button',{name:'Read selection',exact:true}).click();
  await expect(page.getByLabel('Original selection')).toHaveValue('A student passage.');
  const request = page.waitForRequest('**/api/postgres/extension/rewrite');
  await page.getByRole('button',{name:'Generate suggestion',exact:true}).click();
  expect((await request).postDataJSON()).toMatchObject({text:'A student passage.',intent:'improve'});
  await expect(page.getByRole('textbox',{name:'Suggestion',exact:true})).toHaveValue('A clearer student passage.');
  await page.screenshot({path:testInfo.outputPath('word-taskpane.png'),fullPage:true});
  await page.getByRole('button',{name:'Replace original selection',exact:true}).click();
  await expect(page.getByText('Original selection replaced. You can undo this in Word.')).toBeVisible();
  expect(await page.evaluate(()=> (window as unknown as {wordMock:{inserted:string}}).wordMock.inserted)).toBe('A clearer student passage.');
  await page.reload();
  await expect(page.getByRole('heading',{name:'Connect your account'})).toBeVisible();
});

test('changed original passage blocks applying a generated suggestion', async ({page}) => {
  await page.getByRole('button',{name:'Read selection',exact:true}).click();
  await page.getByRole('button',{name:'Generate suggestion',exact:true}).click();
  await expect(page.getByRole('textbox',{name:'Suggestion',exact:true})).toBeVisible();
  await page.evaluate(()=>{(window as unknown as {wordMock:{text:string}}).wordMock.text='New collaborator text.';});
  await page.getByRole('button',{name:'Replace original selection',exact:true}).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('original passage changed');
  expect(await page.evaluate(()=> (window as unknown as {wordMock:{inserted:string}}).wordMock.inserted)).toBe('');
});

test('inserts the reviewed suggestion after the captured selection', async ({page}) => {
  await page.getByRole('button',{name:'Read selection',exact:true}).click();
  await page.getByRole('button',{name:'Generate suggestion',exact:true}).click();
  await expect(page.getByRole('textbox',{name:'Suggestion',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Insert after original selection',exact:true}).click();
  await expect(page.getByText('Suggestion inserted after the original selection. You can undo this in Word.')).toBeVisible();
  expect(await page.evaluate(()=> (window as unknown as {wordMock:{text:string;inserted:string;location:string;writes:number}}).wordMock)).toMatchObject({
    text:'A student passage.', inserted:'\nA clearer student passage.', location:'After', writes:1,
  });
});

test('source changed while AI is pending cannot be replaced by the eventual response', async ({page}) => {
  let finish!: () => void;
  const responseReady = new Promise<void>(resolve=>{finish=resolve;});
  await page.route('**/api/postgres/extension/rewrite', async route=>{
    await responseReady;
    await route.fulfill({json:{text:'A stale rewrite.'}});
  });
  await page.getByRole('button',{name:'Read selection',exact:true}).click();
  const requested=page.waitForRequest('**/api/postgres/extension/rewrite');
  try {
    await page.getByRole('button',{name:'Generate suggestion',exact:true}).click();
    await requested;
    await page.evaluate(()=>{(window as unknown as {wordMock:{text:string}}).wordMock.text='Revised while AI was running.';});
  } finally {finish();}
  await expect(page.getByRole('textbox',{name:'Suggestion',exact:true})).toHaveValue('A stale rewrite.');
  await page.getByRole('button',{name:'Replace original selection',exact:true}).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('original passage changed');
  expect(await page.evaluate(()=> (window as unknown as {wordMock:{writes:number}}).wordMock.writes)).toBe(0);
});

test('uncertain Word write clears the capture and blocks repeating an insertion', async ({page}) => {
  await page.getByRole('button',{name:'Read selection',exact:true}).click();
  await page.getByRole('button',{name:'Generate suggestion',exact:true}).click();
  await expect(page.getByRole('textbox',{name:'Suggestion',exact:true})).toBeVisible();
  await page.evaluate(()=>{(window as unknown as {wordMock:{failWrite:boolean}}).wordMock.failWrite=true;});
  await page.getByRole('button',{name:'Insert after original selection',exact:true}).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Inspect your document');
  await expect(page.getByRole('button',{name:'Insert after original selection',exact:true})).toHaveCount(0);
  await expect(page.getByLabel('Original selection')).toHaveCount(0);
  expect(await page.evaluate(()=> (window as unknown as {wordMock:{writes:number}}).wordMock.writes)).toBe(1);
});

for (const [label, body] of [['truncated JSON', '{"text":'], ['missing text', '{}'], ['empty text', '{"text":"   "}']]) {
  test(`retrying a successful response with ${label} recovers the same charged request`, async ({page}) => {
    const ids:string[]=[];
    const charged = new Set<string>();
    await page.route('**/api/postgres/extension/rewrite', async route => {
      const {requestId} = route.request().postDataJSON() as {requestId:string};
      ids.push(requestId);
      charged.add(requestId); // The server has completed before its first reply is damaged.
      if (ids.length === 1) await route.fulfill({status:200, contentType:'application/json', body});
      else await route.fulfill({json:{text:'Recovered cached suggestion.'}});
    });
    await page.getByRole('button',{name:'Read selection',exact:true}).click();
    await page.getByRole('button',{name:'Generate suggestion',exact:true}).click();
    await expect(page.getByRole('main').getByRole('alert')).toBeVisible();
    await expect(page.getByRole('textbox',{name:'Suggestion',exact:true})).toHaveCount(0);
    await page.getByRole('button',{name:'Generate suggestion',exact:true}).click();
    await expect(page.getByRole('textbox',{name:'Suggestion',exact:true})).toHaveValue('Recovered cached suggestion.');
    expect(ids).toHaveLength(2);
    expect(ids[1]).toBe(ids[0]);
    expect(charged.size).toBe(1);
  });
}

test('failed selection tracking is released before a new read', async ({page}) => {
  await page.evaluate(()=>{(window as unknown as {wordMock:{failRead:boolean}}).wordMock.failRead=true;});
  await page.getByRole('button',{name:'Read selection',exact:true}).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Selection tracking acknowledgement lost');
  await expect(page.getByLabel('Original selection')).toHaveCount(0);
  expect(await page.evaluate(()=> (window as unknown as {wordMock:{tracked:number}}).wordMock.tracked)).toBe(0);
  await page.getByRole('button',{name:'Read selection',exact:true}).click();
  await expect(page.getByLabel('Original selection')).toHaveValue('A student passage.');
  expect(await page.evaluate(()=> (window as unknown as {wordMock:{tracked:number}}).wordMock.tracked)).toBe(1);
});
});

test.describe('before hydration', () => {
  test.use({javaScriptEnabled:false});
  test('connection fields remain disabled until JavaScript can preserve input', async ({page}) => {
    await page.goto('/en/word/taskpane');
    await expect(page.getByLabel('Connection code')).toBeDisabled();
    await expect(page.getByRole('button',{name:'Connect',exact:true})).toBeDisabled();
  });
});
