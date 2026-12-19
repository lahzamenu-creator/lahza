// لوحة المنصة (/api/p): صاحب النظام بس.
import { withPlatform } from './db.mjs';
import { HttpError, json, readJson, setCookie, clearCookie } from './http.mjs';
import { sign, verify } from './tokens.mjs';
import { verifySecret, hashSecret, fingerprint } from './passwords.mjs';
import { uuid } from './validate.mjs';
import { validateSubscriptionAction } from './subscription-action.mjs';
import { createHmac, createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const TTL = 8 * 3600;
const totpSecretBytes = (raw) => {
  if(typeof raw!=='string'||raw.length<16||raw.length>128||!/^[A-Z2-7]+=*$/i.test(raw))return null;
  const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let bits=0,value=0,out=[];
  for(const ch of raw.toUpperCase().replace(/=+$/,'')){value=(value<<5)|alphabet.indexOf(ch);bits+=5;if(bits>=8){bits-=8;out.push((value>>bits)&255);value&=(1<<bits)-1}}
  return Buffer.from(out);
};
export function verifyPlatformTotp(code,secret,now=Date.now()){
  if(typeof code!=='string'||!/^\d{6}$/.test(code))return false;
  const key=totpSecretBytes(secret);if(!key||key.length<10)return false;
  const supplied=Buffer.from(code);
  for(const step of [-1,0,1]){
    const counter=BigInt(Math.floor(now/30000)+step),msg=Buffer.alloc(8);msg.writeBigUInt64BE(counter);
    const digest=createHmac('sha1',key).update(msg).digest(),offset=digest[digest.length-1]&15;
    const binary=((digest[offset]&127)<<24)|(digest[offset+1]<<16)|(digest[offset+2]<<8)|digest[offset+3];
    const expected=Buffer.from(String(binary%1000000).padStart(6,'0'));
    if(timingSafeEqual(supplied,expected))return true;
  }
  return false;
}

export async function login(ctx) {
  const body = await readJson(ctx.request);
  const name = String(body.login ?? '').trim().toLowerCase().slice(0, 40);
  const secret = String(body.secret ?? '').slice(0, 128);
  const totpSecret=process.env.PLATFORM_ADMIN_TOTP_SECRET||'';
  if(process.env.VERCEL==='1'&&!totpSecret)return json(503,{error:'mfa_unconfigured'});
  const r = await withPlatform(async (c) => {
    // Avoid accumulating a queue of expensive checks on one login across workers.
    const guard=(await c.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS acquired', [`platform-login:${name}`])).rows[0];
    if (!guard?.acquired) return { status: 429 };
    const a = (await c.query('SELECT id, secret_hash, locked_until > now() AS locked FROM app.platform_admins WHERE login = $1 AND active FOR UPDATE', [name])).rows[0];
    if (a?.locked) return { status: 429 };
    const passwordOk=await verifySecret(secret,a?.secret_hash);
    const totpOk=!totpSecret&&process.env.VERCEL!=='1' ? true : verifyPlatformTotp(body.totp,totpSecret);
    if (!passwordOk || !totpOk) {
      if (a) await c.query(`UPDATE app.platform_admins SET
        locked_until = CASE WHEN failed_logins >= 4 THEN now() + interval '15 minutes' ELSE locked_until END,
        failed_logins = CASE WHEN failed_logins >= 4 THEN 0 ELSE failed_logins + 1 END WHERE id = $1`, [a.id]);
      return { status: 401 };
    }
    await c.query('UPDATE app.platform_admins SET failed_logins = 0, locked_until = NULL, last_login_at = now() WHERE id = $1', [a.id]);
    return { status: 200, a };
  });
  if (r.status !== 200) return json(r.status, { error: r.status === 429 ? 'too_many_attempts' : 'invalid_credentials' });
  const cookie = sign('platform', { a: r.a.id, f: fingerprint(r.a.secret_hash) }, TTL);
  return json(200, { ok: true }, [setCookie('lz_admin', cookie, { path: '/api/p', maxAgeSeconds: TTL })]);
}

async function requireAdmin(ctx) {
  const t = verify('platform', ctx.cookies.lz_admin);
  const a = t && (await withPlatform((c) => c.query(
    'SELECT id, login, secret_hash, created_at, last_login_at FROM app.platform_admins WHERE id = $1 AND active', [t.a]))).rows[0];
  if (!a || fingerprint(a.secret_hash) !== t.f) throw new HttpError(401, 'login_required');
  return a;
}

export async function listTenants(ctx) {
  await requireAdmin(ctx);
  const r = await withPlatform((c) => c.query('SELECT slug, name, status, created_at FROM app.tenants ORDER BY created_at DESC LIMIT 500'));
  return json(200, { tenants: r.rows });
}

// Draft endpoint: approved platform admins see only owner contact and venue aggregates.
export async function listClients(ctx) {
  await requireAdmin(ctx);
  const raw = ctx.url.searchParams.get('offset') ?? '0';
  if (!/^\d{1,6}$/.test(raw) || Number(raw) > 100000) throw new HttpError(422, 'invalid_offset');
  const offset = Number(raw);
  const rows = (await withPlatform(c => c.query('SELECT * FROM app.platform_clients_page($1)', [offset]))).rows;
  const page=rows.slice(0,50);
  const balances=page.length?(await withPlatform(c=>c.query('SELECT * FROM app.platform_billing_clients_status($1::uuid[])',[page.map(x=>x.tenant_id)]))).rows:[];
  const manual=page.length?(await withPlatform(c=>c.query('SELECT * FROM app.platform_manual_client_contacts($1::uuid[])',[page.map(x=>x.tenant_id)]))).rows:[];
  const byTenant=new Map(balances.map(x=>[x.tenant_id,x])),byManual=new Map(manual.map(x=>[x.tenant_id,x]));
  const clients=page.map(x=>{const m=byManual.get(x.tenant_id);return {...x,owner_name:x.owner_name||m?.contact_name||null,owner_phone:x.owner_phone||m?.contact_phone||null,business_type:m?.business_type||null,city:m?.city||null,manual_created:!!m,billing:byTenant.get(x.tenant_id)||{invoiced_piasters:'0',collected_piasters:'0',outstanding_piasters:'0'}}});
  return json(200, { clients, has_more: rows.length > 50, next_offset: offset + 50 });
}

// Only verified owners whose venue has not yet been created. No secrets or activity data.
export async function incompleteSignups(ctx) {
  await requireAdmin(ctx);
  const raw=ctx.url.searchParams.get('offset') ?? '0';
  if(!/^\d{1,6}$/.test(raw)||Number(raw)>100000) throw new HttpError(422,'invalid_offset');
  const offset=Number(raw);
  const rows=(await withPlatform(c=>c.query('SELECT * FROM app.platform_incomplete_signups($1)',[offset]))).rows;
  return json(200,{signups:rows.slice(0,50),has_more:rows.length>50,next_offset:offset+50});
}

// Administrative action only. Repeated request IDs return the original result.
export async function subscriptionAction(ctx) {
  const admin = await requireAdmin(ctx);
  const adminId = admin.id;
  const tenantId = uuid(ctx.params.id, 'tenant_id');
  const {action,requestId,days}=validateSubscriptionAction(await readJson(ctx.request));
  try {
    const result=await withPlatform(c=>c.query('SELECT * FROM app.apply_subscription_action($1,$2,$3,$4,$5)',[adminId,tenantId,requestId,action,days]));
    if(result.rows.length!==1) throw new HttpError(500,'server_error');
    return json(200,{subscription:result.rows[0]});
  } catch(e) {
    if(e?.code==='P0002') throw new HttpError(404,'tenant_not_found');
    if(e?.code==='22023') throw new HttpError(422,'invalid_action');
    if(e?.code==='P0001') throw new HttpError(422,'billing_price_not_set');
    throw e;
  }
}

// Legacy route intentionally returns no tenant data or credentials, even for an admin.
export async function createTenant() {
  throw new HttpError(410, 'platform_creation_removed');
}

// Admin-created accounts use a one-time invite. Only a hash of the token is stored.
export function generateManualInviteToken(){
  const token=randomBytes(32).toString('base64url');
  return {token,tokenHash:createHash('sha256').update(token).digest('hex')};
}
export async function createManualClient(ctx){
  const admin=await requireAdmin(ctx),body=await readJson(ctx.request,{maxBytes:4096});
  const requestId=uuid(body.request_id,'request_id');
  const slug=typeof body.slug==='string'?body.slug.trim().toLowerCase():'';
  const venueName=typeof body.venue_name==='string'?body.venue_name.trim():'';
  const contactName=typeof body.contact_name==='string'?body.contact_name.trim():'';
  const contactPhone=typeof body.contact_phone==='string'?body.contact_phone.trim().replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632)).replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-1776)).replace(/[\s()-]/g,''):'';
  const businessType=body.business_type,city=typeof body.city==='string'?body.city.trim():'';
  const tableCount=body.table_count,expiryHours=body.expiry_hours;
  if(!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(slug)||venueName.length<2||venueName.length>80||contactName.length<2||contactName.length>80||!/^\+?[0-9]{7,20}$/.test(contactPhone)||!['cafe','restaurant','other'].includes(businessType)||city.length<1||city.length>60||!Number.isInteger(tableCount)||tableCount<1||tableCount>200||![1,24].includes(expiryHours))throw new HttpError(422,'invalid_client_data');
  const {token,tokenHash}=generateManualInviteToken();
  // Manager receives a random unusable secret until the invite is accepted.
  const [unusedManagerHash,unusedCashierHash,unusedKitchenHash]=await Promise.all([randomBytes(32),randomBytes(32),randomBytes(32)].map(x=>hashSecret(x.toString('base64url'))));
  try{
    const result=(await withPlatform(c=>c.query('SELECT * FROM app.platform_create_manual_client($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)',[admin.id,requestId,slug,venueName,contactName,contactPhone,businessType,city,tableCount,unusedManagerHash,unusedCashierHash,unusedKitchenHash,tokenHash,expiryHours]))).rows[0];
    if(!result)throw new HttpError(500,'server_error');
    return json(result.reused?200:201,{ok:true,tenant_id:result.tenant_id,slug,invite_token:token,expires_at:result.expires_at,expiry_hours:expiryHours,reused:result.reused});
  }catch(e){if(e?.code==='23505')throw new HttpError(409,'client_or_request_conflict');if(e?.code==='22023')throw new HttpError(422,'invalid_client_data');throw e;}
}
export async function reissueManualInvite(ctx){
  const admin=await requireAdmin(ctx),tenantId=uuid(ctx.params.id,'tenant_id'),body=await readJson(ctx.request,{maxBytes:1024});
  const expiryHours=body.expiry_hours;
  if(![1,24].includes(expiryHours))throw new HttpError(422,'invalid_expiry');
  const {token,tokenHash}=generateManualInviteToken();
  try{
    const row=(await withPlatform(c=>c.query('SELECT * FROM app.platform_issue_manual_invite($1,$2,$3,$4)',[admin.id,tenantId,tokenHash,expiryHours]))).rows[0];
    if(!row)throw new HttpError(404,'manual_client_not_found');
    const slug=(await withPlatform(c=>c.query('SELECT slug FROM app.tenants WHERE id=$1',[tenantId]))).rows[0]?.slug;
    if(!slug)throw new HttpError(404,'manual_client_not_found');
    return json(200,{ok:true,slug,invite_token:token,expires_at:row.expires_at,expiry_hours:expiryHours});
  }catch(e){if(e?.code==='P0002')throw new HttpError(404,'manual_client_not_found');if(e?.code==='22023')throw new HttpError(422,'invalid_expiry');throw e;}
}
export async function acceptManualInvite(ctx){
  const body=await readJson(ctx.request,{maxBytes:2048});
  const token=typeof body.token==='string'?body.token:'';
  const secret=typeof body.secret==='string'?body.secret:'';
  if(!/^[A-Za-z0-9_-]{43}$/.test(token)||secret.length<8||secret.length>128||secret.trim()!==secret)throw new HttpError(422,'invalid_invite_data');
  const tokenHash=createHash('sha256').update(token).digest('hex'),secretHash=await hashSecret(secret);
  try{
    const rows=(await withPlatform(c=>c.query('SELECT * FROM app.platform_accept_manual_invite($1,$2)',[tokenHash,secretHash]))).rows;
    if(rows.length!==1)throw new HttpError(410,'invite_expired_or_used');
    return json(200,{ok:true,slug:rows[0].slug});
  }catch(e){if(e?.code==='P0002')throw new HttpError(410,'invite_expired_or_used');if(e?.code==='22023')throw new HttpError(422,'invalid_invite_data');throw e;}
}

/* ─────────────── حساب الأدمن ─────────────── */

const MIN_SECRET = 12;
const MAX_SECRET = 128;

// كلمة مرور الأدمن: 12 حرف على الأقل. مفيش شرط أرقام/رموز (بيتناسق مع generator في scripts/create-admin.mjs).
export function validPlatformSecret(s) {
  if (typeof s !== 'string') return false;
  if (s.length < MIN_SECRET || s.length > MAX_SECRET) return false;
  if (/\s$/.test(s)) return false;
  if (new Set(s).size < 5) return false;          // مش كلمة مكررة زي aaaaaaaaaaaa
  if (/^(.)\1+$/.test(s)) return false;
  return true;
}

// GET /api/p/me — بيانات الحساب الحالي (من غير أي سر).
export async function me(ctx) {
  const a = await requireAdmin(ctx);
  return json(200, {
    admin: {
      login: a.login,
      created_at: a.created_at,
      last_login_at: a.last_login_at,
    },
  });
}

// POST /api/p/logout — مسح كوكي الجلسة.
export async function logout(ctx) {
  await requireAdmin(ctx);
  return json(200, { ok: true }, [clearCookie('lz_admin', '/api/p')]);
}

// POST /api/p/secret {current, next} — تغيير كلمة مرور الأدمن بنفسه.
// تغيير البصمة بيبطل كل الجلسات القديمة (بما فيها الليستة) على طول.
export async function changeSecret(ctx) {
  const a = await requireAdmin(ctx);
  const body = await readJson(ctx.request);
  const current = typeof body.current === 'string' && body.current.length <= MAX_SECRET ? body.current : '';
  const next = typeof body.next === 'string' ? body.next : '';

  const result = await withPlatform(async (c) => {
    const guard = (await c.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS acquired',
      [`platform-secret:${a.id}`])).rows[0];
    if (!guard?.acquired) return { status: 429 };
    // نتأكد إن الباسورد لسه زي ما كنا اتسجّلنا بيه (محدش غيّره في نفس الوقت).
    const latest = (await c.query('SELECT secret_hash FROM app.platform_admins WHERE id = $1 AND active FOR UPDATE', [a.id])).rows[0];
    if (!latest || fingerprint(latest.secret_hash) !== fingerprint(a.secret_hash)) return { status: 401 };
    if (!(await verifySecret(current, latest.secret_hash))) return { status: 403 };
    if (!validPlatformSecret(next)) return { status: 422 };
    if (next === current) return { status: 422 };
    const hash = await hashSecret(next);
    await c.query('UPDATE app.platform_admins SET secret_hash = $1 WHERE id = $2', [hash, a.id]);
    // السجل ده مش حرج: لو الجدول لسه مش متطبّق (migration لسه ماوصلتش) مش هنمنع تغيير كلمة المرور.
    await c.query(
      `INSERT INTO app.platform_admin_audit(platform_admin_id, action, details)
       VALUES ($1, 'secret_change', jsonb_build_object('login', $2::text))`, [a.id, a.login])
      .catch(() => console.error('[lahza] platform_admin_audit insert failed (table missing?)'));
    return { status: 200, hash };
  });

  if (result.status === 429) throw new HttpError(429, 'too_many_attempts');
  if (result.status === 401) throw new HttpError(401, 'login_required');
  if (result.status === 403) throw new HttpError(403, 'wrong_current_secret');
  if (result.status === 422) throw new HttpError(422, 'weak_secret');
  // كوكي جديد بالبصمة الجديدة: الجلسة الحاليةفضلت شغالة، والباقي اتقفل.
  const cookie = sign('platform', { a: a.id, f: fingerprint(result.hash) }, TTL);
  return json(200, { ok: true }, [setCookie('lz_admin', cookie, { path: '/api/p', maxAgeSeconds: TTL })]);
}

/* ─────────────── سجل الاشتراكات والتحصيل ─────────────── */
const billingInt=(v,name,{min=0,max=999999999999}={})=>{
  const n=typeof v==='number'?v:(typeof v==='string'&&/^\d+$/.test(v)?Number(v):NaN);
  if(!Number.isSafeInteger(n)||n<min||n>max)throw new HttpError(422,'invalid_field',{field:name});
  return n;
};

export async function billingSettings(ctx){
  await requireAdmin(ctx);
  const row=(await withPlatform(c=>c.query('SELECT * FROM app.platform_billing_settings_get()'))).rows[0];
  return json(200,{settings:row});
}
export async function updateBillingSettings(ctx){
  const admin=await requireAdmin(ctx),body=await readJson(ctx.request);
  const q=billingInt(body.price_3_months_piasters,'price_3_months_piasters');
  const y=billingInt(body.price_12_months_piasters,'price_12_months_piasters');
  try{
    await withPlatform(c=>c.query('SELECT app.platform_billing_settings_set($1,$2,$3)',[admin.id,q,y]));
  }catch(e){if(e?.code==='22023')throw new HttpError(422,'invalid_field');throw e;}
  return json(200,{ok:true});
}
export async function billingSummary(ctx){
  await requireAdmin(ctx);
  const [summary,settings]=await Promise.all([
    withPlatform(c=>c.query('SELECT * FROM app.platform_billing_summary()')),
    withPlatform(c=>c.query('SELECT * FROM app.platform_billing_settings_get()')),
  ]);
  return json(200,{summary:summary.rows[0],settings:settings.rows[0]});
}
export async function clientBilling(ctx){
  await requireAdmin(ctx);const tenant=uuid(ctx.params.id,'tenant_id');
  const [client,summary]=await Promise.all([
    withPlatform(c=>c.query('SELECT * FROM app.platform_billing_client($1)',[tenant])),
    withPlatform(c=>c.query('SELECT * FROM app.platform_billing_clients_status(ARRAY[$1::uuid])',[tenant])),
  ]);
  return json(200,{invoices:client.rows,billing:summary.rows[0]||{invoiced_piasters:'0',collected_piasters:'0',outstanding_piasters:'0'}});
}
export async function createBillingInvoice(ctx){
  const admin=await requireAdmin(ctx),body=await readJson(ctx.request);
  const requestId=uuid(body.request_id,'request_id'),tenant=uuid(ctx.params.id,'tenant_id');
  const amount=billingInt(body.amount_piasters,'amount_piasters',{min:1});
  const note=typeof body.note==='string'?body.note.trim():'';
  if(note.length>500)throw new HttpError(422,'invalid_field',{field:'note'});
  try{
    const row=(await withPlatform(c=>c.query('SELECT app.create_platform_billing_invoice($1,$2,$3,$4,$5) AS invoice_id',[admin.id,requestId,tenant,amount,note]))).rows[0];
    return json(200,{invoice_id:row.invoice_id});
  }catch(e){if(e?.code==='P0002')throw new HttpError(404,'tenant_not_found');if(e?.code==='22023')throw new HttpError(422,'invalid_field');throw e;}
}
export async function recordBillingPayment(ctx){
  const admin=await requireAdmin(ctx),body=await readJson(ctx.request);
  const requestId=uuid(body.request_id,'request_id'),invoice=uuid(body.invoice_id,'invoice_id');
  const amount=billingInt(body.amount_piasters,'amount_piasters',{min:1});
  const note=typeof body.note==='string'?body.note.trim():'';
  if(note.length>500)throw new HttpError(422,'invalid_field',{field:'note'});
  try{
    const result=(await withPlatform(c=>c.query('SELECT * FROM app.record_platform_billing_payment($1,$2,$3,$4,$5)',[admin.id,requestId,invoice,amount,note]))).rows[0];
    return json(200,{payment:result});
  }catch(e){if(e?.code==='P0002')throw new HttpError(404,'invoice_not_found');if(e?.code==='22023')throw new HttpError(422,'payment_exceeds_balance');if(e?.code==='23505')throw new HttpError(409,'payment_request_conflict');throw e;}
}

// Permanently remove a venue's application data. Billing and subscription audit
// history is detached and retained so lifetime collections are never erased.
export async function deleteClient(ctx){
  const admin=await requireAdmin(ctx),body=await readJson(ctx.request),tenant=uuid(ctx.params.id,'tenant_id');
  const confirmSlug=typeof body.confirm_slug==='string'?body.confirm_slug.trim():'';
  if(!confirmSlug||confirmSlug.length>80)throw new HttpError(422,'delete_confirmation_required');
  try{
    await withPlatform(c=>c.query('SELECT app.platform_delete_client($1,$2,$3)',[admin.id,tenant,confirmSlug]));
    return json(200,{ok:true});
  }catch(e){
    if(e?.code==='P0002')throw new HttpError(404,'tenant_not_found');
    if(e?.code==='22023')throw new HttpError(422,'delete_confirmation_mismatch');
    throw e;
  }
}
