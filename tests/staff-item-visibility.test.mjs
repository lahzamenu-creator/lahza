// الكاشير يقدر يتحكم في إظهار/إخفاء أصناف المنيو — اختبارات API على داتابيز حقيقية.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { pgConfig } from '../lib/pg-config.mjs';
import { requireDisposableDb } from '../lib/disposable-db.mjs';
import { handle } from '../lib/router.mjs';
import { closeDb, withTenant } from '../lib/db.mjs';
import { createDemoTenant } from '../scripts/fixtures.mjs';
import { hashSecret } from '../lib/passwords.mjs';

requireDisposableDb(process.env, ['ADMIN_DATABASE_URL', 'APP_DATABASE_URL', 'PLATFORM_DATABASE_URL']);
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) process.env.SESSION_SECRET = randomBytes(32).toString('hex');

const admin = new pg.Pool({ ...pgConfig(process.env.ADMIN_DATABASE_URL, 'ADMIN_DATABASE_URL'), max: 1 });
const run = randomBytes(3).toString('hex');
let A;

function browser() {
  const jar = new Map();
  async function req(method, path, body) {
    const headers = { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await handle(new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
    const setCookies = res.headers.getSetCookie();
    for (const c of setCookies) {
      const [pair, ...attrs] = c.split('; ');
      const [k, ...v] = pair.split('=');
      if (attrs.includes('Max-Age=0')) jar.delete(k); else jar.set(k, v.join('='));
    }
    return { status: res.status, body: await res.json() };
  }
  return { req, get: (p) => req('GET', p), post: (p, b = {}) => req('POST', p, b), patch: (p, b) => req('PATCH', p, b) };
}

async function staffLogin(t, login, secret) {
  const b = browser();
  const r = await b.post(`/api/s/${t.slug}/login`, { login, secret });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return b;
}

before(async () => {
  const base = {
    managerSecret: 'Manager-pass-1', cashierPin: '482913', kitchenPin: '736154',
    createFixtureTenant: (params) => admin.query('SELECT app.create_tenant($1,$2,$3,$4,$5,$6,$7,$8) AS id', params),
  };
  A = { ...(await createDemoTenant({ ...base, slug: `t-${run}-v`, name: 'مطعم الظهور', tables: 2 })), ...base };
});

after(async () => {
  await admin.query('DELETE FROM app.tenants WHERE slug LIKE $1', [`t-${run}-%`]);
  await admin.end();
  await closeDb();
});

const visibleId = async () => {
  const rows = await withTenant(A.id, (c) => c.query('SELECT id FROM app.menu_items WHERE name = $1', ['شاي']));
  return rows.rows[0]?.id;
};

test('الكاشير يقدر يخفي صنف من منيو العميل', async () => {
  const cashier = await staffLogin(A, 'cashier', A.cashierPin);
  const id = await visibleId();
  assert.ok(id, 'الصنف موجود');
  const r = await cashier.patch(`/api/s/${A.slug}/items/${id}/visibility`, { is_visible: false });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.item.is_visible, false);
  const rows = await withTenant(A.id, (c) => c.query('SELECT is_visible FROM app.menu_items WHERE id = $1', [id]));
  assert.equal(rows.rows[0].is_visible, false, 'اتخزّن في الداتابيز');
  // نرجّعه ظاهر عشان Tests بعده ما تتلخبطش
  await cashier.patch(`/api/s/${A.slug}/items/${id}/visibility`, { is_visible: true });
});

test('الصنف المخفي بيختفي من منيو العميل وبيرجع لما يظهر', async () => {
  const cashier = await staffLogin(A, 'cashier', A.cashierPin);
  const id = await visibleId();
  await cashier.patch(`/api/s/${A.slug}/items/${id}/visibility`, { is_visible: false });

  const cust = browser();
  const menu = await cust.get(`/api/t/${A.tables[0].token}`);
  assert.equal(menu.status, 200);
  const names = menu.body.menu.flatMap((c) => c.items).map((i) => i.name);
  assert.equal(names.includes('شاي'), false, 'المخفي مش باين للعميل');

  await cashier.patch(`/api/s/${A.slug}/items/${id}/visibility`, { is_visible: true });
  const menu2 = await cust.get(`/api/t/${A.tables[0].token}`);
  const names2 = menu2.body.menu.flatMap((c) => c.items).map((i) => i.name);
  assert.equal(names2.includes('شاي'), true, 'لما يظهر رجع للعميل');
});

test('منيو الكاشير بيرجّع كل الأصناف (بما فيها المخفية) مع حالة الظهور', async () => {
  const cashier = await staffLogin(A, 'cashier', A.cashierPin);
  const r = await cashier.get(`/api/s/${A.slug}/menu`);
  assert.equal(r.status, 200);
  const names = r.body.items.map((i) => i.name);
  assert.ok(names.includes('صنف مخفي'), 'الصنف المخفي موجود في منيو الكاشير');
  assert.ok(names.includes('شاي'), 'الصنف الظاهر موجود');
  assert.ok(r.body.items.every((i) => typeof i.is_visible === 'boolean'), 'كل صنف عليه حالة الظهور');
  assert.ok(r.body.items.every((i) => typeof i.category_visible === 'boolean'), 'كل صنف عليه حالة القسم');
});

test('المطبخ مش مسموحله يغيّر ظهور الأصناف', async () => {
  const kitchen = await staffLogin(A, 'kitchen', A.kitchenPin);
  const id = await visibleId();
  const r = await kitchen.patch(`/api/s/${A.slug}/items/${id}/visibility`, { is_visible: false });
  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'not_allowed');
});

test('طلب ناقص أو صنف مش موجود بيرجع خطأ واضح', async () => {
  const cashier = await staffLogin(A, 'cashier', A.cashierPin);
  const id = await visibleId();
  const missing = await cashier.patch(`/api/s/${A.slug}/items/${id}/visibility`, {});
  assert.equal(missing.status, 422);
  assert.equal(missing.body.error, 'invalid_field');
  const unknown = await cashier.patch(`/api/s/${A.slug}/items/00000000-0000-0000-0000-000000000000/visibility`, { is_visible: false });
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.error, 'item_not_found');
});

test('التغيير بيتسجل في سجل العمليات', async () => {
  const cashier = await staffLogin(A, 'cashier', A.cashierPin);
  const id = await visibleId();
  await cashier.patch(`/api/s/${A.slug}/items/${id}/visibility`, { is_visible: false });
  const rows = await withTenant(A.id, (c) =>
    c.query("SELECT action, entity, entity_id FROM app.audit_log WHERE action = 'menu_item.visibility' AND entity_id = $1", [id]));
  assert.ok(rows.rows.length >= 1, 'العملية اتسجلت');
  assert.equal(rows.rows[0].entity, 'menu_item');
  await cashier.patch(`/api/s/${A.slug}/items/${id}/visibility`, { is_visible: true });
});

test('مطعم تاني مش بيقدر يغيّر أصناف مطعم غيره', async () => {
  const other = { ...(await createDemoTenant({
    slug: `t-${run}-w`, name: 'مطعم تاني', tables: 1, managerSecret: 'Manager-pass-2', cashierPin: '111111', kitchenPin: '222222',
    createFixtureTenant: (params) => admin.query('SELECT app.create_tenant($1,$2,$3,$4,$5,$6,$7,$8) AS id', params),
  })) };
  const cashier = await staffLogin(other, 'cashier', '111111');
  const id = await visibleId();
  const r = await cashier.patch(`/api/s/${other.slug}/items/${id}/visibility`, { is_visible: false });
  assert.equal(r.status, 404, 'الصنف مش بتاعه — مفيش تعديل');
  const rows = await withTenant(A.id, (c) => c.query('SELECT is_visible FROM app.menu_items WHERE id = $1', [id]));
  assert.equal(rows.rows[0].is_visible, true, 'الصنف الأصلي ما اتغيّرش');
});

test('الكاشير يقدر يطلب صنف مخفي من الكاونتر (الإخفاء بيمنع العرض بس)', async () => {
  const cashier = await staffLogin(A, 'cashier', A.cashierPin);
  const id = await visibleId();
  await cashier.patch(`/api/s/${A.slug}/items/${id}/visibility`, { is_visible: false });

  // طلب الكاونتر لازم ينجح حتى لو الصنف مخفي.
  const key = randomBytes(8).toString('hex');
  const order = await cashier.post(`/api/s/${A.slug}/counter-orders`, { idempotency_key: key, items: [{ item_id: id, qty: 1 }] });
  assert.equal(order.status, 201, JSON.stringify(order.body));
  assert.equal(order.body.order.items[0].name, 'شاي');

  // العميل نفسه ما يقدرش يطلب الصنف المخفي.
  const table = A.tables[0];
  const open = await cashier.post(`/api/s/${A.slug}/tables/${table.id}/open`);
  const code = open.body.session?.join_code
    ?? (await cashier.get(`/api/s/${A.slug}/floor`)).body.tables.find((x) => x.id === table.id).join_code;
  const cust = browser();
  assert.equal((await cust.post(`/api/t/${table.token}/join`, { code })).status, 200);
  const custOrder = await cust.post(`/api/t/${table.token}/orders`, {
    idempotency_key: randomBytes(8).toString('hex'), items: [{ item_id: id, qty: 1 }],
  });
  assert.equal(custOrder.status, 422);
  assert.equal(custOrder.body.error, 'item_not_found');

  await cashier.patch(`/api/s/${A.slug}/items/${id}/visibility`, { is_visible: true });
});

test('صنف «خلص» (غير متاح) يفضل مش قابل للطلب حتى لو ظاهر', async () => {
  const cashier = await staffLogin(A, 'cashier', A.cashierPin);
  const rows = await withTenant(A.id, (c) => c.query('SELECT id FROM app.menu_items WHERE name = $1 AND is_available = false', ['كنافة']));
  const id = rows.rows[0]?.id;
  assert.ok(id, 'الصنف اللي خلص موجود');
  const order = await cashier.post(`/api/s/${A.slug}/counter-orders`, {
    idempotency_key: randomBytes(8).toString('hex'), items: [{ item_id: id, qty: 1 }],
  });
  assert.equal(order.status, 409);
  assert.equal(order.body.error, 'item_unavailable');
});

test('الكاشير بيشوف تبويب «الأصناف» في شاشته', async () => {
  const src = await readFile(new URL('../public/staff.html', import.meta.url), 'utf8');
  assert.match(src, /data-t="items">الأصناف</, 'تبويب الأصناف موجود');
  assert.match(src, /data-vis="\$\{esc\(i\.id\)\}"/, 'زرار الإظهار/الإخفاء موجود');
  const router = await readFile(new URL('../lib/router.mjs', import.meta.url), 'utf8');
  assert.match(router, /staff\.staffItemVisibility/, 'المسار متسجّل في الراوتر');
});
