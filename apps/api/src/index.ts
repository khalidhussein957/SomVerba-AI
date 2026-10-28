import {Hono} from 'hono';
import {dispatch} from './routes';
import {serveRequest,type Bindings} from './lifetime';
import {scheduledMaintenance} from './scheduled';

const app=new Hono<{Bindings:Bindings}>();
app.get('/health',c=>c.json({status:'ok',service:'somverba-api'}));
app.all('/api/postgres/*',c=>serveRequest(c.req.raw,c.env,c.executionCtx,dispatch));
app.notFound(c=>c.json({error:'Not found'},404));
export {app};
export default {fetch:app.fetch,scheduled:(_event:unknown,env:Bindings,ctx:{waitUntil(work:Promise<unknown>):void})=>scheduledMaintenance(env,ctx)};
