// حساب أدمن المنصة: ملف الحساب، تغيير كلمة المرور، وتسجيل الخروج.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { pgConfig } from '../lib/pg-config.mjs';
import { requireDisposableDb } from '../lib/disposable-db.mjs';
import { handle } from '../lib/router.mjs';
import { closeDb } from '../lib/db.mjs';
import { hashSecret } from '../lib/passwords.mjs';

requireDisposableDb(process.env, ['ADMIN_DATABASE_URL', 'APP_DATABASE_URL', 'PLATFORM_DATABASE_URL']);
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) process.env.SESSION_SECRET = randomBytes(32).toString('hex');

const admin = new pg.Pool({ ...pgConfig(process.env.ADMIN_DATABASE_URL, 'ADMIN_DATABASE_URL'), max: 1 });
const run = randomBytes(3).toString('hex');
const LOGIN = `adm-${run}`;
const PASS = 'Platform-admin-pass-42';

function browser() {
  const jar = new Map();
  const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  async function req(method, path, body) {
    const headers = { cookie: cookieHeader() };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await handle(new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
    for (const c of res.headers.getSetCookie()) {
      const [pair, ...attrs] = c.split('; ');
      const [k, ...v] = pair.split('=');
      if (attrs.includes('Max-Age=0')) jar.delete(k); else jar.set(k, v.join('='));
    }
    return { status: res.status, body: await res.json(), cookies: res.headers.getSetCookie() };
  }
  return { req, get: (p) => req('GET', p), post: (p, b = {}) => req('POST', p, b) };
}

before(async () => {
  await admin.query(`INSERT INTO app.platform_admins (login, secret_hash) VALUES ($1,$2)
    ON CONFLICT (login) DO UPDATE SET secret_hash = $2, failed_logins = 0, locked_until = NULL, active = true`,
    [LOGIN, await hashSecret(PASS)]);
});
after(async () => {
  await admin.query('DELETE FROM app.platform_admin_audit WHERE platform_admin_id = (SELECT id FROM app.platform_admins WHERE login = $1)', [LOGIN]);
  await admin.query('DELETE FROM app.platform_admins WHERE login = $1', [LOGIN]);
  await closeDb(); await admin.end();
});

test('ملف الحساب بيرجّع بيانات الأدمن من غير أسرار', async () => {
  const b = browser();
  const login = await b.post('/api/p/login', { login: LOGIN, secret: PASS });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const me = await b.get('/api/p/me');
  assert.equal(me.status, 200, JSON.stringify(me.body));
  assert.equal(me.body.admin.login, LOGIN);
  assert.ok(me.body.admin.created_at, 'تاريخ الإنشاء موجود');
  assert.ok(me.body.admin.last_login_at, 'آخر دخول اتسجّل');
  assert.ok(!('secret_hash' in me.body.admin), 'مفيش hash في الرد');
  assert.ok(!JSON.stringify(me.body).includes('scrypt$'), 'مفيش أي hash في الرد');
});

test('الملف بيحتاج تسجيل دخول', async () => {
  const b = browser();
  assert.equal((await b.get('/api/p/me')).status, 401);
  assert.equal((await b.post('/api/p/logout')).status, 401);
  assert.equal((await b.post('/api/p/secret', { current: PASS, next: 'Another-pass-98765' })).status, 401);
});

test('تغيير كلمة المرور: كلمة المرور الحالية الغلط مترفضش', async () => {
  const b = browser();
  await b.post('/api/p/login', { login: LOGIN, secret: PASS });
  const r = await b.post('/api/p/secret', { current: 'totally-wrong-pass', next: 'Another-pass-98765' });
  assert.equal(r.status, 403, JSON.stringify(r.body));
  assert.equal(r.body.error, 'wrong_current_secret');
  // والجلسة لسه شغالة
  assert.equal((await b.get('/api/p/me')).status, 200);
});

test('تغيير كلمة المرور: الجديدة الضعيفة أو المتطابقة مترفضش', async () => {
  const b = browser();
  await b.post('/api/p/login', { login: LOGIN, secret: PASS });
  const weak = await b.post('/api/p/secret', { current: PASS, next: 'short' });
  assert.equal(weak.status, 422, JSON.stringify(weak.body));
  assert.equal(weak.body.error, 'weak_secret');
  const same = await b.post('/api/p/secret', { current: PASS, next: PASS });
  assert.equal(same.status, 422);
  const repeated = await b.post('/api/p/secret', { current: PASS, next: 'aaaaaaaaaaaaaa' });
  assert.equal(repeated.status, 422);
});

test('تغيير كلمة المرور: ينجح وبيقفل الجلسات التانية', async () => {
  const b1 = browser(); const b2 = browser();
  await b1.post('/api/p/login', { login: LOGIN, secret: PASS });
  await b2.post('/api/p/login', { login: LOGIN, secret: PASS });
  assert.equal((await b2.get('/api/p/me')).status, 200);

  const NEW = 'Brand-new-pass-2026';
  const r = await b1.post('/api/p/secret', { current: PASS, next: NEW });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(r.cookies.some((c) => c.includes('lz_admin=')), 'كوكي جديد اتبعت');

  // الجلسة الحالية فضلت شغالة
  assert.equal((await b1.get('/api/p/me')).status, 200);
  // الجلسة التانية اتقفلت (البصمة بقت مختلفة)
  assert.equal((await b2.get('/api/p/me')).status, 401);
  // والدخول بالكلمة القديمة بقى مرفوض
  const b3 = browser();
  assert.equal((await b3.post('/api/p/login', { login: LOGIN, secret: PASS })).status, 401);
  // والدخول بالجديدة نجح
  const b4 = browser();
  assert.equal((await b4.post('/api/p/login', { login: LOGIN, secret: NEW })).status, 200);

  // نرجّع الباسورد الأصلي عشان الـ test يفضل مستقل
  const back = await b4.post('/api/p/secret', { current: NEW, next: PASS });
  assert.equal(back.status, 200, JSON.stringify(back.body));
});

test('تسجيل الخروج بيمسح الجلسة', async () => {
  const b = browser();
  await b.post('/api/p/login', { login: LOGIN, secret: PASS });
  assert.equal((await b.get('/api/p/me')).status, 200);
  const out = await b.post('/api/p/logout');
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.ok(out.cookies.some((c) => c.includes('Max-Age=0')), 'كوكي اتمسح');
  assert.equal((await b.get('/api/p/me')).status, 401);
});

test('العملية اتسجّلت في سجل إجراءات الأدمن', async () => {
  const rows = (await admin.query(
    'SELECT action FROM app.platform_admin_audit WHERE platform_admin_id = (SELECT id FROM app.platform_admins WHERE login = $1)',
    [LOGIN])).rows;
  assert.ok(rows.some((r) => r.action === 'secret_change'), 'في سجل لتغيير كلمة المرور');
});
