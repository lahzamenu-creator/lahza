// لوحة المنصة (/api/p): صاحب النظام بس.
import { withPlatform } from './db.mjs';
import { HttpError, json, readJson, setCookie } from './http.mjs';
import { sign, verify } from './tokens.mjs';
import { verifySecret, fingerprint } from './passwords.mjs';
import { uuid } from './validate.mjs';
import { validateSubscriptionAction } from './subscription-action.mjs';

const TTL = 8 * 3600;

export async function login(ctx) {
  const body = await readJson(ctx.request);
  const name = String(body.login ?? '').trim().toLowerCase().slice(0, 40);
  const secret = String(body.secret ?? '').slice(0, 128);
  const r = await withPlatform(async (c) => {
    // Avoid accumulating a queue of expensive checks on one login across workers.
    const guard=(await c.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS acquired', [`platform-login:${name}`])).rows[0];
    if (!guard?.acquired) return { status: 429 };
    const a = (await c.query('SELECT id, secret_hash, locked_until > now() AS locked FROM app.platform_admins WHERE login = $1 AND active FOR UPDATE', [name])).rows[0];
    if (a?.locked) return { status: 429 };
    if (!(await verifySecret(secret, a?.secret_hash))) {
      if (a) await c.query(`UPDATE app.platform_admins SET
        locked_until = CASE WHEN failed_logins >= 4 THEN now() + interval '15 minutes' ELSE locked_until END,
        failed_logins = CASE WHEN failed_logins >= 4 THEN 0 ELSE failed_logins + 1 END WHERE id = $1`, [a.id]);
      return { status: 401 };
    }
    await c.query('UPDATE app.platform_admins SET failed_logins = 0, locked_until = NULL WHERE id = $1', [a.id]);
    return { status: 200, a };
  });
  if (r.status !== 200) return json(r.status, { error: r.status === 429 ? 'too_many_attempts' : 'invalid_credentials' });
  const cookie = sign('platform', { a: r.a.id, f: fingerprint(r.a.secret_hash) }, TTL);
  return json(200, { ok: true }, [setCookie('lz_admin', cookie, { path: '/api/p', maxAgeSeconds: TTL })]);
}

async function requireAdmin(ctx) {
  const t = verify('platform', ctx.cookies.lz_admin);
  const a = t && (await withPlatform((c) => c.query('SELECT secret_hash FROM app.platform_admins WHERE id = $1 AND active', [t.a]))).rows[0];
  if (!a || fingerprint(a.secret_hash) !== t.f) throw new HttpError(401, 'login_required');
  return t.a;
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
  return json(200, { clients: rows.slice(0,50), has_more: rows.length > 50, next_offset: offset + 50 });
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
  const adminId = await requireAdmin(ctx);
  const tenantId = uuid(ctx.params.id, 'tenant_id');
  const {action,requestId,days}=validateSubscriptionAction(await readJson(ctx.request));
  try {
    const result=await withPlatform(c=>c.query('SELECT * FROM app.apply_subscription_action($1,$2,$3,$4,$5)',[adminId,tenantId,requestId,action,days]));
    if(result.rows.length!==1) throw new HttpError(500,'server_error');
    return json(200,{subscription:result.rows[0]});
  } catch(e) {
    if(e?.code==='P0002') throw new HttpError(404,'tenant_not_found');
    if(e?.code==='22023') throw new HttpError(422,'invalid_action');
    throw e;
  }
}

// Legacy route intentionally returns no tenant data or credentials, even for an admin.
export async function createTenant() {
  throw new HttpError(410, 'platform_creation_removed');
}
