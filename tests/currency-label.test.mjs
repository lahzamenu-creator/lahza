// رمز العملة: الافتراضي فاضي (الرقم بس)، والمدير يحدّده من الإعدادات.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { pgConfig } from '../lib/pg-config.mjs';
import { requireDisposableDb } from '../lib/disposable-db.mjs';
import { handle } from '../lib/router.mjs';
import { closeDb, withTenant } from '../lib/db.mjs';
import { createDemoTenant } from '../scripts/fixtures.mjs';

requireDisposableDb(process.env, ['ADMIN_DATABASE_URL', 'APP_DATABASE_URL', 'PLATFORM_DATABASE_URL']);
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) process.env.SESSION_SECRET = randomBytes(32).toString('hex');

const admin = new pg.Pool({ ...pgConfig(process.env.ADMIN_DATABASE_URL, 'ADMIN_DATABASE_URL'), max: 1 });
const run = randomBytes(3).toString('hex');
let A;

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
    return { status: res.status, body: await res.json() };
  }
  // رد خام (نص) للتقارير
  async function raw(method, path, body) {
    const headers = { cookie: cookieHeader() };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await handle(new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
    for (const c of res.headers.getSetCookie()) {
      const [pair, ...attrs] = c.split('; ');
      const [k, ...v] = pair.split('=');
      if (attrs.includes('Max-Age=0')) jar.delete(k); else jar.set(k, v.join('='));
    }
    return { status: res.status, text: await res.text(), headers: res.headers };
  }
  return { req, raw, get: (p) => req('GET', p), post: (p, b = {}) => req('POST', p, b), patch: (p, b = {}) => req('PATCH', p, b) };
}

before(async () => {
  const base = {
    managerSecret: 'Manager-pass-1', cashierPin: '482913', kitchenPin: '736154',
    createFixtureTenant: (params) => admin.query('SELECT app.create_tenant($1,$2,$3,$4,$5,$6,$7,$8) AS id', params),
  };
  A = { ...(await createDemoTenant({ ...base, slug: `t-${run}-cur`, name: 'مطعم العملة', tables: 1 })), ...base };
  await withTenant(A.id, (c) => c.query('UPDATE app.staff_users SET must_change_secret = false WHERE role = \'manager\''));
});
after(async () => { await closeDb(); await admin.end(); });

test('الافتراضي: الأسعار من غير وحدة عملة (الرقم بس)', async () => {
  const b = browser();
  const login = await b.post(`/api/s/${A.slug}/login`, { login: 'manager', secret: A.managerSecret });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const me = await b.get(`/api/s/${A.slug}/me`);
  assert.equal(me.status, 200);
  assert.equal(me.body.restaurant.currency_label, '', 'الافتراضي فاضي');
  const settings = await b.get(`/api/s/${A.slug}/settings`);
  assert.equal(settings.body.settings.currency_label, '', 'الإعدادات فيها الحقل');
});

test('المدير يقدر يحط رمز العملة ويمسحه تاني', async () => {
  const b = browser();
  await b.post(`/api/s/${A.slug}/login`, { login: 'manager', secret: A.managerSecret });
  const set = await b.patch(`/api/s/${A.slug}/settings`, { currency_label: 'ج.م' });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  assert.equal(set.body.settings.currency_label, 'ج.م');
  const me = await b.get(`/api/s/${A.slug}/me`);
  assert.equal(me.body.restaurant.currency_label, 'ج.م');
  // المنيو بيبعت الرمز للعميل
  const menu = await b.get(`/api/t/${A.tables[0].token}`);
  assert.equal(menu.status, 200, JSON.stringify(menu.body));
  assert.equal(menu.body.restaurant.currency_label, 'ج.م');
  // مسحه = رجع فاضي
  const clear = await b.patch(`/api/s/${A.slug}/settings`, { currency_label: '' });
  assert.equal(clear.status, 200);
  assert.equal(clear.body.settings.currency_label, '');
});

test('رمز العملة طويل أوي يترفض', async () => {
  const b = browser();
  await b.post(`/api/s/${A.slug}/login`, { login: 'manager', secret: A.managerSecret });
  const r = await b.patch(`/api/s/${A.slug}/settings`, { currency_label: 'حرف كتير أوي أوي' });
  assert.equal(r.status, 422, JSON.stringify(r.body));
  assert.equal(r.body.details?.field, 'currency_label');
});

test('تقرير الفترة بيحط رمز العملة لو موجود ومش لو فاضي', async () => {
  const b = browser();
  await b.post(`/api/s/${A.slug}/login`, { login: 'manager', secret: A.managerSecret });
  // من غير رمز عملة
  const plain = await b.raw('GET', `/api/s/${A.slug}/dashboard-export?format=print`);
  assert.equal(plain.status, 200);
  assert.ok(!plain.text.includes('ج.م'), 'مفيش ج.م من غير إعداد');
  // بعد ما المدير يحط رمز العملة
  await b.patch(`/api/s/${A.slug}/settings`, { currency_label: 'ج.م' });
  const withCur = await b.raw('GET', `/api/s/${A.slug}/dashboard-export?format=print`);
  assert.equal(withCur.status, 200);
  assert.ok(withCur.text.includes('ج.م'), 'الرمز ظهر في التقرير');
  // CSV كمان
  const csv = await b.raw('GET', `/api/s/${A.slug}/dashboard-export?format=csv`);
  assert.ok(csv.text.includes('ج.م'), 'الرمز في CSV');
  await b.patch(`/api/s/${A.slug}/settings`, { currency_label: '' });
});
