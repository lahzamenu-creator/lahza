// اختبارات الـ API: بتكلّم الراوتر بنفس الطلبات اللي التليفون هيبعتها، على داتابيز حقيقية.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { pgConfig, requireSafeEnv } from '../lib/pg-config.mjs';
import { handle } from '../lib/router.mjs';
import { closeDb, withTenant } from '../lib/db.mjs';
import { createDemoTenant } from '../scripts/fixtures.mjs';
import { hashSecret } from '../lib/passwords.mjs';

requireSafeEnv();
process.env.SESSION_SECRET ||= randomBytes(32).toString('hex');

const admin = new pg.Pool({ ...pgConfig(process.env.ADMIN_DATABASE_URL, 'ADMIN_DATABASE_URL'), max: 1 });
const run = randomBytes(3).toString('hex');
let A, B;

// متصفح صغير: بيحفظ الكوكيز زي التليفون بالظبط
function browser() {
  const jar = new Map();
  async function req(method, path, body) {
    const headers = { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await handle(new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
    for (const c of res.headers.getSetCookie()) {
      const [pair, ...attrs] = c.split('; ');
      const [k, ...v] = pair.split('=');
      if (attrs.includes('Max-Age=0')) jar.delete(k); else jar.set(k, v.join('='));
    }
    return { status: res.status, body: await res.json() };
  }
  return { req, jar, get: (p) => req('GET', p), post: (p, b = {}) => req('POST', p, b), patch: (p, b) => req('PATCH', p, b) };
}

const idem = () => randomBytes(8).toString('hex');

async function staffLogin(t, login, secret) {
  const b = browser();
  const r = await b.post(`/api/s/${t.slug}/login`, { login, secret });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return b;
}

async function seatedCustomer(t, cashier, tableIdx = 0) {
  const table = t.tables[tableIdx];
  let code;
  const open = await cashier.post(`/api/s/${t.slug}/tables/${table.id}/open`);
  if (open.status === 201) code = open.body.session.join_code;
  else code = (await cashier.get(`/api/s/${t.slug}/floor`)).body.tables.find((x) => x.id === table.id).join_code;
  const cust = browser();
  const j = await cust.post(`/api/t/${table.token}/join`, { code });
  assert.equal(j.status, 200);
  return { cust, token: table.token, code };
}

before(async () => {
  const base = { managerSecret: 'Manager-pass-1', cashierPin: '482913', kitchenPin: '736154' };
  A = { ...(await createDemoTenant({ ...base, slug: `t-${run}-a`, name: 'مطعم A', tables: 4 })), ...base };
  B = { ...(await createDemoTenant({ ...base, slug: `t-${run}-b`, name: 'مطعم B', tables: 5, tax_bps: 1400, service_bps: 1200 })), ...base };
  // موظف لاختبار القفل بس، عشان القفل مايأثرش على باقي الاختبارات
  const hash = await hashSecret('593017');
  await withTenant(A.id, (c) => c.query(
    "INSERT INTO app.staff_users (tenant_id, role, display_name, login, secret_hash) VALUES ($1,'cashier','كاشير ٢','cashier2',$2)", [A.id, hash]));
});

after(async () => {
  await admin.query('DELETE FROM app.tenants WHERE slug LIKE $1', [`t-${run}-%`]);
  await admin.end();
  await closeDb();
});

// Slice C1: CRUD الأساسي للترابيزات مع الصلاحيات وعزل المطاعم.
test('المدير يدير ترابيزات مطعمه فقط، والاسم لا يغيّر الرابط', async () => {
  const hash = await hashSecret('Tables-manager-pass-1');
  for (const tenant of [A, B]) {
    await withTenant(tenant.id, (c) => c.query(
      "INSERT INTO app.staff_users (tenant_id, role, display_name, login, secret_hash) VALUES ($1,'manager','مدير الترابيزات','tables-manager',$2)", [tenant.id, hash]));
  }
  const a = await staffLogin(A, 'tables-manager', 'Tables-manager-pass-1');
  const b = await staffLogin(B, 'tables-manager', 'Tables-manager-pass-1');
  const cashier = await staffLogin(A, 'cashier', A.cashierPin);
  const path = `/api/s/${A.slug}/manager-tables`;
  assert.equal((await cashier.get(path)).status, 403);
  assert.equal((await cashier.post(path, { label: 'ممنوع' })).status, 403);
  assert.equal((await browser().get(path)).status, 401);
  assert.equal((await a.post(path, { label: '   ' })).status, 422);
  const created = await a.post(path, { label: 'حديقة ١' });
  assert.equal(created.status, 201);
  assert.equal(created.body.table.label, 'حديقة ١');
  const table = created.body.table;
  assert.equal((await a.post(path, { label: 'حديقة ١' })).status, 409);
  assert.equal((await b.patch(`/api/s/${B.slug}/manager-tables/${table.id}`, { label: 'غير مسموح' })).status, 404);
  assert.ok(!(await b.get(`/api/s/${B.slug}/manager-tables`)).body.tables.some(t => t.id === table.id));
  const renamed = await a.patch(`${path}/${table.id}`, { label: 'حديقة ٢' });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.table.token, table.token);
  assert.equal((await browser().get(`/api/t/${table.token}`)).body.table.label, 'حديقة ٢');
  assert.equal((await a.get(path)).body.tables.find(t => t.id === table.id).label, 'حديقة ٢');
  assert.equal((await cashier.post(`${path}/${table.id}/active`, { active: false })).status, 403);
  assert.equal((await a.post(`${path}/${table.id}/active`, { active: false })).status, 200);
  assert.equal((await browser().get(`/api/t/${table.token}`)).status, 404);
  assert.equal((await cashier.post(`/api/s/${A.slug}/tables/${table.id}/open`)).status, 404);
  assert.equal((await a.post(`${path}/${table.id}/active`, { active: true })).status, 200);
  assert.equal((await browser().get(`/api/t/${table.token}`)).status, 200);
  assert.equal((await cashier.post(`/api/s/${A.slug}/tables/${table.id}/open`)).status, 201);
  const blocked = await a.post(`${path}/${table.id}/active`, { active: false });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.error, 'table_has_open_session');

});

test('فتح المنيو ينبه الكاشير مرة لكل ترابيزة ولا يفتح الجلسة بنفسه', async () => {
  const t = A.tables[3];
  const cashier = await staffLogin(A, 'cashier', A.cashierPin);
  const otherCashier = await staffLogin(B, 'cashier', B.cashierPin);
  const guest = browser();
  assert.equal((await guest.post(`/api/t/${t.token}/visit`, {})).status, 200);
  assert.equal((await guest.post(`/api/t/${t.token}/visit`, {})).status, 200);
  const floor = (await cashier.get(`/api/s/${A.slug}/floor`)).body;
  assert.equal(floor.tables.find(x => x.id === t.id).needs_code, true);
  assert.equal(floor.tables.find(x => x.id === t.id).session_id, null);
  assert.ok(!(await otherCashier.get(`/api/s/${B.slug}/floor`)).body.tables.some(x => x.id === t.id));
  assert.equal((await withTenant(A.id, c => c.query('SELECT count(*)::int AS n FROM app.table_visit_alerts WHERE table_id=$1', [t.id]))).rows[0].n, 1);
  assert.deepEqual((await guest.get(`/api/t/${t.token}/table-status`)).body, { open: false });
  const opened = await cashier.post(`/api/s/${A.slug}/tables/${t.id}/open`);
  assert.equal(opened.status, 201);
  assert.deepEqual((await guest.get(`/api/t/${t.token}/table-status`)).body, { open: true });
  assert.equal((await cashier.get(`/api/s/${A.slug}/floor`)).body.tables.find(x => x.id === t.id).needs_code, false);
  await guest.post(`/api/t/${t.token}/visit`, {});
  assert.equal((await cashier.get(`/api/s/${A.slug}/floor`)).body.tables.find(x => x.id === t.id).needs_code, false);
  await withTenant(A.id, c => c.query("UPDATE app.table_sessions SET status='closed', closed_at=now() WHERE id=$1", [opened.body.session.id]));
});

// ───────────────────────── المنيو
test('المنيو بيرجع بشكل المطعم، ومن غير الأقسام والأصناف المخفية', async () => {
  const r = await browser().get(`/api/t/${A.tables[0].token}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.restaurant.name, 'مطعم A');
  assert.equal(r.body.restaurant.color_primary, '#4C1D95');
  assert.equal(r.body.restaurant.slug, undefined);
  const names = r.body.menu.flatMap((k) => k.items.map((i) => i.name));
  assert.ok(names.includes('لاتيه') && names.includes('كنافة'));
  assert.equal(r.body.menu.flatMap((k) => k.items).find((i) => i.name === 'لاتيه').is_featured, true);
  assert.ok(!names.includes('صنف مخفي') && !names.includes('صنف في قسم مخفي'));
  assert.equal(r.body.menu.flatMap((k) => k.items).find((i) => i.name === 'كنافة').is_available, false);
  assert.deepEqual(r.body.table, { label: '1', open: false, joined: false });
});

test('توكن غلط = 404، ومسار مش موجود = 404', async () => {
  assert.equal((await browser().get('/api/t/AAAAAAAAAAAAAAAAAAAAAA')).status, 404);
  assert.equal((await browser().get('/api/nothing')).status, 404);
});

// ───────────────────────── الدخول للترابيزة
test('الطلب من غير كود الترابيزة مرفوض', async () => {
  const cashier = await staffLogin(A, 'cashier', A.cashierPin);
  await cashier.post(`/api/s/${A.slug}/tables/${A.tables[1].id}/open`);
  const r = await browser().post(`/api/t/${A.tables[1].token}/orders`, { items: [{ item_id: A.menu.tea, qty: 1 }], idempotency_key: idem() });
  assert.equal(r.status, 403);
});

test('ترابيزة مقفولة = مفيش join', async () => {
  const r = await browser().post(`/api/t/${A.tables[3].token}/join`, { code: '1234' });
  assert.equal(r.status, 409);
});

test('كود غلط ٥ مرات = قفل مؤقت حتى لو الكود الصح', async () => {
  const cashier = await staffLogin(A, 'cashier', A.cashierPin);
  const open = await cashier.post(`/api/s/${A.slug}/tables/${A.tables[2].id}/open`);
  const right = open.body.session.join_code;
  const wrong = right === '0000' ? '1111' : '0000';
  const guest = browser();
  for (let i = 0; i < 5; i++) assert.equal((await guest.post(`/api/t/${A.tables[2].token}/join`, { code: wrong })).status, 403);
  assert.equal((await guest.post(`/api/t/${A.tables[2].token}/join`, { code: right })).status, 429);
  assert.equal((await browser().post(`/api/t/${A.tables[2].token}/join`, { code: right })).status, 200, 'ضيف تاني على نفس الترابيزة لسه يقدر');
});

test('٣٠ محاولة غلط من أجهزة مختلفة = الكود يتلغي، واللي جوه يكمل، والكاشير يطلّع كود جديد', async () => {
  const cashier = await staffLogin(B, 'cashier', B.cashierPin);
  const t = B.tables[4];
  let code = (await cashier.post(`/api/s/${B.slug}/tables/${t.id}/open`)).body.session?.join_code
    ?? (await cashier.get(`/api/s/${B.slug}/floor`)).body.tables.find((x) => x.id === t.id).join_code;
  const inside = browser();
  assert.equal((await inside.post(`/api/t/${t.token}/join`, { code })).status, 200);
  const wrong = code === '0000' ? '1111' : '0000';
  for (let i = 0; i < 30; i++) await browser().post(`/api/t/${t.token}/join`, { code: wrong });
  assert.equal((await browser().post(`/api/t/${t.token}/join`, { code })).body.error, 'code_expired');
  const row = (await cashier.get(`/api/s/${B.slug}/floor`)).body.tables.find((x) => x.id === t.id);
  assert.equal(row.code_locked, true);
  assert.equal((await inside.post(`/api/t/${t.token}/orders`, { idempotency_key: idem(), items: [{ item_id: B.menu.tea, qty: 1 }] })).status, 201);
  code = (await cashier.post(`/api/s/${B.slug}/sessions/${row.session_id}/new-code`)).body.session.join_code;
  assert.equal((await browser().post(`/api/t/${t.token}/join`, { code })).status, 200);
});

// ───────────────────────── الطلب
test('السعر بيتحسب من الداتابيز مش من التليفون، مع الإضافات', async () => {
  const cashier = await staffLogin(A, 'cashier', A.cashierPin);
  const { cust, token } = await seatedCustomer(A, cashier, 0);
  const r = await cust.post(`/api/t/${token}/orders`, {
    idempotency_key: idem(), note: 'من غير سكر',
    items: [
      { item_id: A.menu.latte, qty: 2, option_ids: [A.menu.large, A.menu.shot], price_piasters: 1 },
      { item_id: A.menu.tea, qty: 1 },
    ],
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const o = r.body.order;
  assert.equal(o.items[0].unit_price_piasters, 6500 + 1500 + 1000);
  assert.equal(o.items[0].line_total_piasters, 9000 * 2);
  assert.equal(o.subtotal_piasters, 18000 + 2500);
  assert.equal(o.items[0].name, 'لاتيه');
  assert.equal(o.items[1].name, 'شاي');
  assert.equal(o.table_label, '1');
});

test('قواعد الإضافات: لازم حجم، ومفيش إضافة من صنف تاني ولا خلصانة', async () => {
  const cashier = await staffLogin(A, 'cashier', A.cashierPin);
  const { cust, token } = await seatedCustomer(A, cashier, 0);
  const send = (items) => cust.post(`/api/t/${token}/orders`, { idempotency_key: idem(), items });
  assert.equal((await send([{ item_id: A.menu.latte, qty: 1 }])).body.error, 'option_rules');
  assert.equal((await send([{ item_id: A.menu.latte, qty: 1, option_ids: [A.menu.small, A.menu.large] }])).body.error, 'option_rules');
  assert.equal((await send([{ item_id: A.menu.tea, qty: 1, option_ids: [A.menu.shot] }])).body.error, 'option_not_found');
  assert.equal((await send([{ item_id: A.menu.latte, qty: 1, option_ids: [A.menu.small, A.menu.vanilla] }])).status, 409);
  assert.equal((await send([{ item_id: A.menu.soldOut, qty: 1 }])).body.error, 'item_unavailable');
  assert.equal((await send([{ item_id: A.menu.hiddenItem, qty: 1 }])).body.error, 'item_not_found');
  assert.equal((await send([{ item_id: B.menu.tea, qty: 1 }])).body.error, 'item_not_found', 'صنف من مطعم تاني');
  assert.equal((await send([{ item_id: A.menu.tea, qty: 0 }])).status, 422);
});

test('نفس الطلب مرتين (نت ضعيف) = طلب واحد', async () => {
  const cashier = await staffLogin(A, 'cashier', A.cashierPin);
  const { cust, token } = await seatedCustomer(A, cashier, 0);
  const body = { idempotency_key: idem(), items: [{ item_id: A.menu.tea, qty: 1 }] };
  const [x, y] = await Promise.all([cust.post(`/api/t/${token}/orders`, body), cust.post(`/api/t/${token}/orders`, body)]);
  assert.equal(x.body.order.id, y.body.order.id);
  assert.deepEqual([x.status, y.status].sort(), [200, 201]);
});

test('اللي قاعد على ترابيزة ١ مايقدرش يطلب على ترابيزة ٢ في نفس المطعم', async () => {
  const cashier = await staffLogin(A, 'cashier', A.cashierPin);
  const { cust } = await seatedCustomer(A, cashier, 0);
  await cashier.post(`/api/s/${A.slug}/tables/${A.tables[1].id}/open`);
  const r = await cust.post(`/api/t/${A.tables[1].token}/orders`, { idempotency_key: idem(), items: [{ item_id: A.menu.tea, qty: 1 }] });
  assert.equal(r.status, 403);
});

test('كوكي ترابيزة من مطعم A مالوش لازمة على ترابيزة في B', async () => {
  const cashierA = await staffLogin(A, 'cashier', A.cashierPin);
  const cashierB = await staffLogin(B, 'cashier', B.cashierPin);
  const { cust } = await seatedCustomer(A, cashierA, 0);
  await cashierB.post(`/api/s/${B.slug}/tables/${B.tables[0].id}/open`);
  const r = await cust.post(`/api/t/${B.tables[0].token}/orders`, { idempotency_key: idem(), items: [{ item_id: B.menu.tea, qty: 1 }] });
  assert.equal(r.status, 403);
});

test('نداء الجرسون: مرة واحدة مفتوحة لحد ما الكاشير يقفلها', async () => {
  const cashier = await staffLogin(A, 'cashier', A.cashierPin);
  const { cust, token } = await seatedCustomer(A, cashier, 0);
  await cust.post(`/api/t/${token}/calls`, { kind: 'call_waiter' });
  await cust.post(`/api/t/${token}/calls`, { kind: 'call_waiter' });
  const calls = (await cashier.get(`/api/s/${A.slug}/floor`)).body.calls.filter((c) => c.table_label === '1' && c.kind === 'call_waiter');
  assert.equal(calls.length, 1);
  assert.equal((await cashier.post(`/api/s/${A.slug}/calls/${calls[0].id}/done`)).status, 200);
  assert.equal((await cashier.post(`/api/s/${A.slug}/calls/${calls[0].id}/done`)).status, 404);
});

// ───────────────────────── الموظفين
test('دخول غلط ٥ مرات = قفل ١٥ دقيقة حتى بالـ PIN الصح', async () => {
  const b = browser();
  for (let i = 0; i < 5; i++) assert.equal((await b.post(`/api/s/${A.slug}/login`, { login: 'cashier2', secret: '000001' })).status, 401);
  assert.equal((await b.post(`/api/s/${A.slug}/login`, { login: 'cashier2', secret: '593017' })).status, 429);
});

test('يوزر مش موجود وباسورد غلط بيرجعوا نفس الرد', async () => {
  const x = await browser().post(`/api/s/${A.slug}/login`, { login: 'nobody', secret: 'x' });
  const y = await browser().post(`/api/s/${A.slug}/login`, { login: 'cashier', secret: '999999' });
  assert.deepEqual([x.status, x.body], [y.status, y.body]);
});

test('كاشير A مايقدرش يدخل على لوحة B بكوكيه', async () => {
  const cashierA = await staffLogin(A, 'cashier', A.cashierPin);
  const stolen = browser();
  stolen.jar.set('lz_staff', cashierA.jar.get('lz_staff'));
  assert.equal((await stolen.get(`/api/s/${B.slug}/floor`)).status, 401);
});

test('كاشير A مايقدرش يقفل جلسة في B حتى لو عرف الـ id', async () => {
  const cashierA = await staffLogin(A, 'cashier', A.cashierPin);
  const cashierB = await staffLogin(B, 'cashier', B.cashierPin);
  const open = await cashierB.post(`/api/s/${B.slug}/tables/${B.tables[1].id}/open`);
  const r = await cashierA.post(`/api/s/${A.slug}/sessions/${open.body.session.id}/close`, { payment_method: 'cash' });
  assert.equal(r.status, 404);
});

test('كوكي متلاعب فيه = 401', async () => {
  const cashier = await staffLogin(A, 'cashier', A.cashierPin);
  const [body, sig] = cashier.jar.get('lz_staff').split('.');
  const p = JSON.parse(Buffer.from(body, 'base64url'));
  p.exp += 999999;
  cashier.jar.set('lz_staff', `${Buffer.from(JSON.stringify(p)).toString('base64url')}.${sig}`);
  assert.equal((await cashier.get(`/api/s/${A.slug}/floor`)).status, 401);
});

test('المطبخ مايقدرش يصدر فاتورة ولا يفتح ترابيزة', async () => {
  const kitchen = await staffLogin(B, 'kitchen', B.kitchenPin);
  assert.equal((await kitchen.post(`/api/s/${B.slug}/tables/${B.tables[2].id}/open`)).status, 403);
  assert.equal((await kitchen.get(`/api/s/${B.slug}/floor`)).status, 403);
});

test('المدير لازم يغيّر الباسورد المؤقت قبل أي حاجة، وبعدها الكوكي القديم يبطل', async () => {
  const m = await staffLogin(A, 'manager', A.managerSecret);
  assert.equal((await m.get(`/api/s/${A.slug}/floor`)).body.error, 'must_change_secret');
  assert.equal((await m.get(`/api/s/${A.slug}/me`)).status, 200);
  const old = m.jar.get('lz_staff');
  assert.equal((await m.post(`/api/s/${A.slug}/secret`, { current: A.managerSecret, next: 'short' })).body.error, 'weak_secret');
  assert.equal((await m.post(`/api/s/${A.slug}/secret`, { current: A.managerSecret, next: 'New-manager-pass-2' })).status, 200);
  assert.equal((await m.get(`/api/s/${A.slug}/floor`)).status, 200);
  const stale = browser();
  stale.jar.set('lz_staff', old);
  assert.equal((await stale.get(`/api/s/${A.slug}/floor`)).status, 401);
});

test('موظف اتوقف = يخرج فوراً', async () => {
  const kitchen = await staffLogin(A, 'kitchen', A.kitchenPin);
  assert.equal((await kitchen.get(`/api/s/${A.slug}/orders`)).status, 200);
  await withTenant(A.id, (c) => c.query("UPDATE app.staff_users SET active = false WHERE login = 'kitchen'"));
  assert.equal((await kitchen.get(`/api/s/${A.slug}/orders`)).status, 401);
});

// ───────────────────────── حالة الطلب
test('حالات الطلب: انتقال غلط مرفوض، والمطبخ ليه تحضير وجاهز بس', async () => {
  const cashier = await staffLogin(B, 'cashier', B.cashierPin);
  const kitchen = await staffLogin(B, 'kitchen', B.kitchenPin);
  const { cust, token } = await seatedCustomer(B, cashier, 3);
  const o = (await cust.post(`/api/t/${token}/orders`, { idempotency_key: idem(), items: [{ item_id: B.menu.tea, qty: 1 }] })).body.order;
  const set = (who, status) => who.patch(`/api/s/${B.slug}/orders/${o.id}`, { status });
  assert.equal((await set(cashier, 'served')).status, 409);
  assert.equal((await set(kitchen, 'accepted')).status, 403);
  assert.equal((await set(cashier, 'accepted')).status, 200);
  assert.equal((await set(kitchen, 'preparing')).status, 200);
  assert.equal((await set(kitchen, 'ready')).status, 200);
  assert.equal((await set(kitchen, 'served')).status, 403);
  assert.equal((await set(cashier, 'served')).status, 200);
  const mine = await cust.get(`/api/t/${token}/session`);
  assert.equal(mine.body.orders.find((x) => x.id === o.id).status, 'served');
});

test('شاشة الطلبات الحية: since بيرجع اللي اتغير بس', async () => {
  const cashier = await staffLogin(B, 'cashier', B.cashierPin);
  const first = await cashier.get(`/api/s/${B.slug}/orders`);
  assert.equal(first.status, 200);
  const cursor = new Date(new Date(first.body.cursor).getTime() + 60_000).toISOString(); // بعد دقيقة: مفيش جديد
  assert.equal((await cashier.get(`/api/s/${B.slug}/orders?since=${cursor}`)).body.orders.length, 0);
  assert.equal((await cashier.get(`/api/s/${B.slug}/orders?since=bad`)).status, 422);
});

// ───────────────────────── الحساب والفاتورة والولاء
test('قفل الترابيزة: الخدمة والضريبة صح، رقم الفاتورة، الزيارة، والجلسة تتقفل', async () => {
  const cashier = await staffLogin(B, 'cashier', B.cashierPin);
  const { cust, token } = await seatedCustomer(B, cashier, 2);
  assert.equal((await cust.post(`/api/t/${token}/customer`, { phone: '01012345678', nickname: 'أحمد', accepts_offers: true })).status, 200);
  const o = (await cust.post(`/api/t/${token}/orders`, { idempotency_key: idem(), items: [{ item_id: B.menu.burger, qty: 2 }] })).body.order;
  const floor = (await cashier.get(`/api/s/${B.slug}/floor`)).body.tables.find((t) => t.id === B.tables[2].id);

  assert.equal((await cashier.post(`/api/s/${B.slug}/sessions/${floor.session_id}/close`, { payment_method: 'cash' })).body.error, 'pending_orders');
  await cashier.patch(`/api/s/${B.slug}/orders/${o.id}`, { status: 'accepted' });
  assert.equal((await cashier.post(`/api/s/${B.slug}/sessions/${floor.session_id}/close`, { payment_method: 'cash', discount_piasters: 999999 })).status, 422);

  const r = await cashier.post(`/api/s/${B.slug}/sessions/${floor.session_id}/close`, { payment_method: 'card', discount_piasters: 3000 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const rc = r.body.receipt;
  // 30000 − 3000 = 27000 ؛ خدمة 12% = 3240 ؛ ضريبة 14% على 30240 = 4234 ؛ الإجمالي 34474
  assert.deepEqual(
    [rc.subtotal_piasters, rc.discount_piasters, rc.service_piasters, rc.tax_piasters, rc.total_piasters],
    [30000, 3000, 3240, 4234, 34474]);
  assert.equal(rc.snapshot.table, '3');
  assert.equal(rc.snapshot.lines[0].name, 'برجر');
  assert.equal(r.body.loyalty.counted, true);
  assert.equal(r.body.loyalty.visits_in_cycle, 1);

  assert.equal((await cust.post(`/api/t/${token}/orders`, { idempotency_key: idem(), items: [{ item_id: B.menu.tea, qty: 1 }] })).status, 409);
  assert.equal((await cashier.post(`/api/s/${B.slug}/sessions/${floor.session_id}/close`, { payment_method: 'cash' })).status, 409);
});

test('طلب كاونتر من الكاشير + الدفع = فاتورة، ومرة واحدة بس', async () => {
  const cashier = await staffLogin(B, 'cashier', B.cashierPin);
  const key = idem();
  const o = await cashier.post(`/api/s/${B.slug}/counter-orders`, { idempotency_key: key, items: [{ item_id: B.menu.tea, qty: 2 }] });
  assert.equal(o.status, 201);
  assert.equal(o.body.order.status, 'accepted');
  assert.equal((await cashier.post(`/api/s/${B.slug}/counter-orders`, { idempotency_key: key, items: [{ item_id: B.menu.tea, qty: 2 }] })).body.order.id, o.body.order.id);
  const pay = await cashier.post(`/api/s/${B.slug}/counter-orders/${o.body.order.id}/pay`, { payment_method: 'cash' });
  assert.equal(pay.status, 200);
  assert.ok(pay.body.receipt.number >= 2, 'الترقيم مستمر في نفس المطعم');
  assert.equal((await cashier.post(`/api/s/${B.slug}/counter-orders/${o.body.order.id}/pay`, { payment_method: 'cash' })).status, 409);
  assert.equal((await cashier.patch(`/api/s/${B.slug}/orders/${o.body.order.id}`, { status: 'cancelled' })).body.error, 'order_already_paid');
});

test('رقم الفاتورة في A بيبدأ من ١ مستقل عن B', async () => {
  const cashier = await staffLogin(A, 'cashier', A.cashierPin);
  const o = await cashier.post(`/api/s/${A.slug}/counter-orders`, { idempotency_key: idem(), items: [{ item_id: A.menu.tea, qty: 1 }] });
  const pay = await cashier.post(`/api/s/${A.slug}/counter-orders/${o.body.order.id}/pay`, { payment_method: 'wallet' });
  assert.equal(pay.body.receipt.number, 1);
});

// ───────────────────────── مدخلات غلط
test('body مش JSON أو كبير أو من غير content-type = مرفوض', async () => {
  const path = `/api/t/${A.tables[0].token}/join`;
  const send = (body, ct) => handle(new Request(`http://localhost${path}`, { method: 'POST', headers: ct ? { 'content-type': ct } : {}, body }));
  assert.equal((await send('{"code":"1234"}')).status, 415);
  assert.equal((await send('{bad', 'application/json')).status, 400);
  assert.equal((await send(JSON.stringify({ code: 'x'.repeat(20000) }), 'application/json')).status, 413);
  assert.equal((await handle(new Request(`http://localhost${path}`, { method: 'GET' }))).status, 405);
});

test('مطعم موقوف: المنيو والدخول مقفولين', async () => {
  await admin.query("UPDATE app.tenants SET status = 'suspended' WHERE id = $1", [A.id]);
  try {
    assert.equal((await browser().get(`/api/t/${A.tables[0].token}`)).status, 403);
    assert.equal((await browser().post(`/api/s/${A.slug}/login`, { login: 'cashier', secret: A.cashierPin })).status, 403);
  } finally {
    await admin.query("UPDATE app.tenants SET status = 'trial' WHERE id = $1", [A.id]);
  }
});

test('آخر طلب بيظهر لنفس الموبايل بس بعد قفل الجلسة', async () => {
  const cashier = await staffLogin(B, 'cashier', B.cashierPin);
  const { cust, token } = await seatedCustomer(B, cashier, 1);
  await cashier.post(`/api/s/${B.slug}/tables/${B.tables[1].id}/open`);
  const o = (await cust.post(`/api/t/${token}/orders`, { idempotency_key: idem(), items: [{ item_id: B.menu.tea, qty: 2 }] })).body.order;
  assert.deepEqual((await cust.get(`/api/t/${token}`)).body.last_order, []);
  await cashier.patch(`/api/s/${B.slug}/orders/${o.id}`, { status: 'accepted' });
  const row = (await cashier.get(`/api/s/${B.slug}/floor`)).body.tables.find((x) => x.id === B.tables[1].id);
  assert.equal((await cashier.post(`/api/s/${B.slug}/sessions/${row.session_id}/close`, { payment_method: 'cash' })).status, 200);
  assert.equal((await cust.get(`/api/t/${token}`)).body.last_order[0].item_id, B.menu.tea);
  assert.deepEqual((await browser().get(`/api/t/${token}`)).body.last_order, []);
});

test('الدفع قبل التحضير: مفيش قبول من غير دفع، والمدفوع مابيتحسبش تاني عند القفل', async () => {
  await withTenant(B.id, (c) => c.query('UPDATE app.tenant_settings SET pay_first = true'));
  const cashier = await staffLogin(B, 'cashier', B.cashierPin);
  const { cust, token } = await seatedCustomer(B, cashier, 0);
  const o = (await cust.post(`/api/t/${token}/orders`, { idempotency_key: idem(), items: [{ item_id: B.menu.tea, qty: 1 }] })).body.order;
  assert.equal((await cashier.patch(`/api/s/${B.slug}/orders/${o.id}`, { status: 'accepted' })).body.error, 'payment_required');
  const paidRes = await cashier.post(`/api/s/${B.slug}/orders/${o.id}/pay`, { payment_method: 'cash' });
  assert.equal(paidRes.status, 200);
  assert.equal(o.due_piasters, paidRes.body.receipt.total_piasters, 'المطلوب على الشاشة = الفاتورة');
  const after = (await cust.get(`/api/t/${token}/session`)).body.orders.find((x) => x.id === o.id);
  assert.deepEqual([after.status, after.paid], ['accepted', true]);
  const row = (await cashier.get(`/api/s/${B.slug}/floor`)).body.tables.find((x) => x.id === B.tables[0].id);
  const closed = await cashier.post(`/api/s/${B.slug}/sessions/${row.session_id}/close`, { payment_method: 'cash' });
  assert.deepEqual([closed.status, closed.body.receipt], [200, null]);
  await withTenant(B.id, (c) => c.query('UPDATE app.tenant_settings SET pay_first = false'));
});

test('المنصة: من غير دخول مرفوض، والأدمن يعمل مطعم بكاشير شغال', async () => {
  const b = browser();
  assert.equal((await b.get('/api/p/tenants')).status, 401);
  await admin.query('INSERT INTO app.platform_admins (login, secret_hash) VALUES ($1,$2)', [`adm-${run}`, await hashSecret('Admin-pass-123456')]);
  try {
    assert.equal((await b.post('/api/p/login', { login: `adm-${run}`, secret: 'x' })).status, 401);
    assert.equal((await b.post('/api/p/login', { login: `adm-${run}`, secret: 'Admin-pass-123456' })).status, 200);
    const r = await b.post('/api/p/tenants', { slug: `t-${run}-new`, name: 'جديد', tables: 2 });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.tables.length, 2);
    await staffLogin({ slug: r.body.slug }, 'cashier', r.body.cashier_pin);
    assert.equal((await b.post('/api/p/tenants', { slug: `t-${run}-new`, name: 'x', tables: 1 })).status, 409);
  } finally {
    await admin.query('DELETE FROM app.platform_admins WHERE login = $1', [`adm-${run}`]);
  }
});

test('ملخص المدير: عزل المطاعم وتسجيل الجاهزية من غير تخمين للقديم', async () => {
  const hash = await hashSecret('Dashboard-pass-1');
  for (const tenant of [A, B]) await withTenant(tenant.id, c => c.query(
    "INSERT INTO app.staff_users (tenant_id, role, display_name, login, secret_hash) VALUES ($1,'manager','مدير الملخص','dashboard-manager',$2)", [tenant.id, hash]));
  const manager = await staffLogin(A, 'dashboard-manager', 'Dashboard-pass-1');
  const other = await staffLogin(B, 'dashboard-manager', 'Dashboard-pass-1');
  const cashier = await staffLogin(A, 'cashier', A.cashierPin);
  assert.equal((await cashier.get(`/api/s/${A.slug}/dashboard`)).status, 403);
  assert.equal((await browser().get(`/api/s/${A.slug}/dashboard`)).status, 401);
  assert.equal((await manager.get(`/api/s/${A.slug}/dashboard-orders?offset=-1`)).status, 422);
  const made = await cashier.post(`/api/s/${A.slug}/counter-orders`, { idempotency_key: idem(), items: [{ item_id: A.menu.tea, qty: 1 }] });
  assert.equal(made.status, 201);
  const id = made.body.order.id;
  let list = (await manager.get(`/api/s/${A.slug}/dashboard-orders`)).body.orders;
  const before = list.find(o => o.id === id);
  assert.equal(before.ready_at, null);
  assert.equal(before.elapsed_seconds, null);
  assert.equal((await cashier.patch(`/api/s/${A.slug}/orders/${id}`, { status: 'ready' })).status, 200);
  list = (await manager.get(`/api/s/${A.slug}/dashboard-orders`)).body.orders;
  const ready = list.find(o => o.id === id);
  assert.ok(ready.ready_at);
  assert.ok(ready.elapsed_seconds >= 0);
  assert.ok(ready.items.length > 0);
  assert.ok(!(await other.get(`/api/s/${B.slug}/dashboard-orders`)).body.orders.some(o => o.id === id));
  assert.equal((await manager.get(`/api/s/${A.slug}/dashboard`)).status, 200);
  assert.equal((await manager.get(`/api/s/${A.slug}/dashboard?period=custom&from=2025-02-30&to=2025-03-01`)).status, 422);
  await withTenant(A.id, c => c.query(`UPDATE app.orders SET
    created_at = ((date_trunc('day', now() AT TIME ZONE 'Africa/Cairo') - interval '12 hours') AT TIME ZONE 'Africa/Cairo'),
    ready_at = ((date_trunc('day', now() AT TIME ZONE 'Africa/Cairo') - interval '11 hours') AT TIME ZONE 'Africa/Cairo') WHERE id=$1`, [id]));
  const yesterday = await manager.get(`/api/s/${A.slug}/dashboard-orders?period=yesterday`);
  assert.equal(yesterday.status, 200);
  assert.ok(yesterday.body.orders.some(o => o.id === id));
  assert.ok(!(await manager.get(`/api/s/${A.slug}/dashboard-orders?period=today`)).body.orders.some(o => o.id === id));
  assert.ok(!(await other.get(`/api/s/${B.slug}/dashboard-orders?period=yesterday`)).body.orders.some(o => o.id === id));
  assert.equal((await cashier.get(`/api/s/${A.slug}/dashboard?period=yesterday`)).status, 403);
  assert.equal((await manager.get(`/api/s/${A.slug}/dashboard?period=last_week`)).status, 200);
  assert.equal((await manager.get(`/api/s/${A.slug}/dashboard?period=last_month`)).status, 200);
  const csvRequest = async (client, slug) => handle(new Request(`http://localhost/api/s/${slug}/dashboard-export?period=yesterday`, {headers:{cookie:[...client.jar].map(([k,v])=>`${k}=${v}`).join('; ')}}));
  const exported = await csvRequest(manager, A.slug);
  assert.equal(exported.status, 200);
  assert.match(exported.headers.get('content-type'), /text\/csv/);
  assert.ok((await exported.text()).includes(id));
  const another = await csvRequest(other, B.slug);
  assert.equal(another.status, 200);
  assert.ok(!(await another.text()).includes(id));
  assert.equal((await csvRequest(cashier, A.slug)).status, 403);
  assert.equal((await csvRequest(browser(), A.slug)).status, 401);
});

test('الاسم الإنجليزي الاختياري محفوظ ومعزول ولا يكسر الأصناف القديمة', async () => {
  const hash = await hashSecret('Item-name-pass-1');
  for (const tenant of [A, B]) await withTenant(tenant.id, c => c.query(
    "INSERT INTO app.staff_users (tenant_id, role, display_name, login, secret_hash) VALUES ($1,'manager','مدير','name-manager',$2)", [tenant.id,hash]));
  const a=await staffLogin(A,'name-manager','Item-name-pass-1');
  const b=await staffLogin(B,'name-manager','Item-name-pass-1');
  const cat=await a.post(`/api/s/${A.slug}/categories`,{name:'مشروبات تجريبية'});
  assert.equal(cat.status,201);
  const created=await a.post(`/api/s/${A.slug}/items`,{category_id:cat.body.category.id,name:'قهوة',name_en:'Coffee',price_piasters:1000});
  assert.equal(created.status,201);assert.equal(created.body.item.name_en,'Coffee');const id=created.body.item.id;
  const old=await a.post(`/api/s/${A.slug}/items`,{category_id:cat.body.category.id,name:'شاي',price_piasters:1000});
  assert.equal(old.status,201);assert.equal(old.body.item.name_en,'');
  const modified=await a.patch(`/api/s/${A.slug}/items/${id}`,{name:'قهوة معدلة'});assert.equal(modified.status,200);assert.equal(modified.body.item.name_en,'Coffee');
  assert.equal((await a.patch(`/api/s/${A.slug}/items/${id}`,{name_en:'x'.repeat(81)})).status,422);
  assert.equal((await b.patch(`/api/s/${B.slug}/items/${id}`,{name_en:'Other'})).status,404);
  const menu=await browser().get(`/api/t/${A.tables[0].token}`);assert.equal(menu.status,200);assert.equal(menu.body.menu.flatMap(c=>c.items).find(i=>i.id===id).name_en,'Coffee');
  const empty=await a.patch(`/api/s/${A.slug}/items/${id}`,{name_en:''});assert.equal(empty.body.item.name_en,'');
});
