// Local-only in-process concurrency exercise. Not an internet, browser or Vercel load test.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import pg from 'pg';
import {requireDisposableDb} from '../lib/disposable-db.mjs';
import {createDemoTenant} from './fixtures.mjs';
import {handle} from '../lib/router.mjs';
import {closeDb} from '../lib/db.mjs';
requireDisposableDb(process.env,['ADMIN_DATABASE_URL','APP_DATABASE_URL','PLATFORM_DATABASE_URL']);
process.env.SESSION_SECRET=randomBytes(32).toString('hex');
const admin=new pg.Pool({connectionString:process.env.ADMIN_DATABASE_URL,max:1});
const slug='load-'+randomBytes(6).toString('hex');const measured={};
const count=25, guestsPerTable=3;
function browser(){const jar=new Map();return {async req(method,path,body){const headers={cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; ')};if(body!==undefined)headers['content-type']='application/json';const res=await handle(new Request('http://localhost'+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)}));for(const c of res.headers.getSetCookie()){const pair=c.split(';')[0],i=pair.indexOf('=');jar.set(pair.slice(0,i),pair.slice(i+1))}return{status:res.status,body:await res.json()}}}}
async function measuredRequest(phase,fn){const started=performance.now();try{return await fn()}finally{(measured[phase]??=[]).push(performance.now()-started)}}
const post=(b,p,body,phase)=>measuredRequest(phase,()=>b.req('POST',p,body));
const get=(b,p,phase)=>measuredRequest(phase,()=>b.req('GET',p));
function ok(r,status,phase){if(!status.includes(r.status))throw new Error(`${phase}: HTTP ${r.status}, code ${r.body?.error||'unknown'}`)}
const percentile=(xs,p)=>{const arr=[...xs].sort((a,b)=>a-b);return Math.round(arr[Math.ceil(arr.length*p)-1])};
let report;
try {
 const t=await createDemoTenant({slug,name:'مطعم اختبار ضغط',tables:count,managerSecret:'test-manager-pass',cashierPin:'482913',kitchenPin:'736154',createFixtureTenant:params=>admin.query('SELECT app.create_tenant($1,$2,$3,$4,$5,$6,$7,$8) AS id',params)});
 const cashier=browser(),login=await post(cashier,`/api/s/${slug}/login`,{login:'cashier',secret:'482913'},'cashier_login');ok(login,[200],'cashier_login');
 const users=t.tables.flatMap((table,index)=>Array.from({length:guestsPerTable},(_,i)=>({table,index,i,b:browser()})));
 const start=performance.now();
 const scans=await Promise.all(users.map(u=>Promise.all([get(u.b,`/api/t/${u.table.token}`,'menu'),post(u.b,`/api/t/${u.table.token}/visit`,{},'scan_notice')])));
 for(const pair of scans){ok(pair[0],[200],'menu');ok(pair[1],[200],'scan_notice')}
 const open=await Promise.all(t.tables.map(table=>post(cashier,`/api/s/${slug}/tables/${table.id}/open`,{},'open_table')));
 for(const x of open)ok(x,[201],'open_table');
 const joined=await Promise.all(users.map(u=>post(u.b,`/api/t/${u.table.token}/join`,{code:open[u.index].body.session.join_code},'join')));for(const x of joined)ok(x,[200],'join');
 // Same device retries immediately as if a response was lost; all 150 requests overlap.
 const orders=await Promise.all(users.map(u=>{const body={idempotency_key:randomBytes(12).toString('hex'),items:[{item_id:t.menu.tea,qty:1}]};return Promise.all([post(u.b,`/api/t/${u.table.token}/orders`,body,'order'),post(u.b,`/api/t/${u.table.token}/orders`,body,'order')])}));
 for(const pair of orders){ok(pair[0],[200,201],'order');ok(pair[1],[200,201],'order');assert.deepEqual(pair.map(x=>x.status).sort(),[200,201]);assert.equal(pair[0].body.order.id,pair[1].body.order.id)}
 const checks=await Promise.all(users.map(u=>get(u.b,`/api/t/${u.table.token}/session`,'session')));for(const r of checks){ok(r,[200],'session');assert.equal(r.body.orders.length,guestsPerTable)}
 const cross=await get(users[0].b,`/api/t/${t.tables[1].token}/session`,'cross_table');ok(cross,[403],'cross_table');
 const summary=(await admin.query("SELECT (SELECT count(*)::int FROM app.orders WHERE tenant_id=$1) AS orders,(SELECT count(*)::int FROM app.table_sessions WHERE tenant_id=$1 AND status='open') AS sessions,(SELECT count(*)::int FROM app.table_visit_alerts WHERE tenant_id=$1 AND handled_at IS NOT NULL) AS handled_alerts",[t.id])).rows[0];
 assert.equal(summary.orders,count*guestsPerTable);assert.equal(summary.sessions,count);assert.equal(summary.handled_alerts,count);
 report={scenario:'local in-process only; one venue; simulated QR/NFC requests, no browser/network',tables:count,guests_per_table:guestsPerTable,unique_orders:summary.orders,order_requests:orders.length*2,open_sessions:summary.sessions,handled_alerts:summary.handled_alerts,cross_table_access:'denied',phase_latency_ms:Object.fromEntries(Object.entries(measured).map(([k,v])=>[k,{requests:v.length,p50:percentile(v,.5),p95:percentile(v,.95),max:Math.round(Math.max(...v))}])),scenario_duration_ms:Math.round(performance.now()-start),app_db_pool_max:Number(process.env.PG_POOL_MAX||3)};
} finally {
 await admin.query('DELETE FROM app.tenants WHERE slug=$1',[slug]);await Promise.all([admin.end(),closeDb()]);
}
console.log(JSON.stringify(report,null,2));
