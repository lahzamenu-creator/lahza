// لوحة المنصة (/api/p): صاحب النظام بس.
import { withPlatform } from './db.mjs';
import { HttpError, json, readJson, setCookie, clearCookie } from './http.mjs';
import { sign, verify } from './tokens.mjs';
import { verifySecret, hashSecret, fingerprint } from './passwords.mjs';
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
    throw e;
  }
}

// Legacy route intentionally returns no tenant data or credentials, even for an admin.
export async function createTenant() {
  throw new HttpError(410, 'platform_creation_removed');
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
