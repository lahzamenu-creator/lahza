// اختبارات الـ API: بتكلّم الراوتر بنفس الطلبات اللي التليفون هيبعتها، على داتابيز حقيقية.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { pgConfig } from '../lib/pg-config.mjs';
import { requireDisposableDb } from '../lib/disposable-db.mjs';
import { handle } from '../lib/router.mjs';
import { closeDb, withTenant } from '../lib/db.mjs';
import { createDemoTenant } from '../scripts/fixtures.mjs';
import { hashSecret } from '../lib/passwords.mjs';

requireDisposableDb(process.env,['ADMIN_DATABASE_URL','APP_DATABASE_URL','PLATFORM_DATABASE_URL']);
// لو القيمة جاية من CI (أو YAML مسيء) قصيرة، نولّد واحدة سليمة بدل ما
// كل تسجيل دخول للموظف يرجع 500 بسبب «SESSION_SECRET لازم يكون ٣٢ حرف».
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) process.env.SESSION_SECRET = randomBytes(32).toString('hex');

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
    const setCookies = res.headers.getSetCookie();
    for (const c of setCookies) {
      const [pair, ...attrs] = c.split('; ');
      const [k, ...v] = pair.split('=');
      if (attrs.includes('Max-Age=0')) jar.delete(k); else jar.set(k, v.join('='));
    }
    return { status: res.status, body: await res.json(), setCookies };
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
  const base = { managerSecret: 'Manager-pass-1', cashierPin: '482913', kitchenPin: '736154', createFixtureTenant: params=>admin.query('SELECT app.create_tenant($1,$2,$3,$4,$5,$6,$7,$8) AS id',params) };
  A = { ...(await createDemoTenant({ ...base, slug: `t-${run}-a`, name: 'مطعم A', tables: 4 })), ...base };
  B = { ...(await createDemoTenant({ ...base, slug: `t-${run}-b`, name: 'مطعم B', tables: 5, tax_bps: 1400, service_bps: 1200 })), ...base };
  // Explicitly enable the payment methods exercised below; production defaults remain unchanged.
  for(const tenant of [A,B]) await withTenant(tenant.id,c=>c.query('UPDATE app.tenant_settings SET pay_card=true, pay_wallet=true'));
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
  // الإضافة بالعدد: أرقام تلقائية متسلسلة من غير أسماء، وبتتخطّى الأرقام المأخوذة
  const bulk = await a.post(path, { count: 3 });
  assert.equal(bulk.status, 201);
  assert.equal(bulk.body.tables.length, 3);
  const bulkLabels = bulk.body.tables.map(t => t.label);
  assert.equal(new Set(bulkLabels).size, 3);
  assert.deepEqual(bulkLabels, [...bulkLabels].sort((x, y) => Number(x) - Number(y)));
  assert.ok(bulkLabels.every(l => /^\d+$/.test(l)));
  assert.equal((await a.post(path, { count: 0 })).status, 422);
  assert.equal((await a.post(path, { count: 61 })).status, 422);
  // الترقيم ما بيعيدش رقم مستخدم في نفس المطعم
  const bulkAgain = await a.post(path, { count: 2 });
  assert.equal(bulkAgain.status, 201);
  assert.ok(!bulkAgain.body.tables.some(t => bulkLabels.includes(t.label)));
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
  assert.deepEqual(r.body.table, { label: '1', kind: 'table', open: false, joined: false });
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
  const kitchen = await staffLogin(B, 'kitchen', B.kitchenPin);
  const beforeKitchen = await kitchen.get(`/api/s/${B.slug}/orders`);
  assert.equal(beforeKitchen.status,200);
  assert.equal(beforeKitchen.body.orders.some(x=>x.id===o.id),false, 'غير المدفوع لا يرجع للمطبخ من السيرفر');
  assert.equal((await cashier.get(`/api/s/${B.slug}/orders`)).body.orders.some(x=>x.id===o.id),true, 'الكاشير يشوفه للتحصيل');
  assert.equal((await cashier.patch(`/api/s/${B.slug}/orders/${o.id}`, { status: 'accepted' })).body.error, 'payment_required');
  const paidRes = await cashier.post(`/api/s/${B.slug}/orders/${o.id}/pay`, { payment_method: 'cash' });
  assert.equal(paidRes.status, 200);
  assert.equal((await kitchen.get(`/api/s/${B.slug}/orders`)).body.orders.some(x=>x.id===o.id&&x.status==='accepted'),true);
  assert.equal((await kitchen.get(`/api/s/${B.slug}/orders?since=2000-01-01T00%3A00%3A00Z`)).body.orders.some(x=>x.id===o.id),true);
  assert.equal(o.due_piasters, paidRes.body.receipt.total_piasters, 'المطلوب على الشاشة = الفاتورة');
  const after = (await cust.get(`/api/t/${token}/session`)).body.orders.find((x) => x.id === o.id);
  assert.deepEqual([after.status, after.paid], ['accepted', true]);
  const row = (await cashier.get(`/api/s/${B.slug}/floor`)).body.tables.find((x) => x.id === B.tables[0].id);
  const closed = await cashier.post(`/api/s/${B.slug}/sessions/${row.session_id}/close`, { payment_method: 'cash' });
  assert.deepEqual([closed.status, closed.body.receipt], [200, null]);
  await withTenant(B.id, (c) => c.query('UPDATE app.tenant_settings SET pay_first = false'));
});

test('المنصة: إلغاء إنشاء المطعم القديم حتى للأدمن', async () => {
  const b = browser();
  assert.equal((await b.get('/api/p/tenants')).status, 401);
  assert.equal((await b.post('/api/p/tenants', {})).status, 410);
  await admin.query('INSERT INTO app.platform_admins (login, secret_hash) VALUES ($1,$2)', [`adm-${run}`, await hashSecret('Admin-pass-123456')]);
  try {
    assert.equal((await b.post('/api/p/login', { login: `adm-${run}`, secret: 'x' })).status, 401);
    assert.equal((await b.post('/api/p/login', { login: `adm-${run}`, secret: 'Admin-pass-123456' })).status, 200);
    const r = await b.post('/api/p/tenants', { slug: `t-${run}-new`, name: 'جديد', tables: 2 });
    assert.equal(r.status, 410);
    assert.equal(r.body.error, 'platform_creation_removed');
    assert.equal((await admin.query('SELECT 1 FROM app.tenants WHERE slug=$1', [`t-${run}-new`])).rowCount, 0);
    for(const key of ['manager_password','cashier_pin','kitchen_pin','tables']) assert.equal(key in r.body,false);
    assert.equal((await b.get('/api/p/tenants')).status, 200);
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

test('إدارة الموظفين للمدير فقط مع عزل المطاعم وتغيير PIN', async () => {
  const hash=await hashSecret('Staff-manage-123');
  for(const tenant of [A,B]) await withTenant(tenant.id,c=>c.query("INSERT INTO app.staff_users (tenant_id,role,display_name,login,secret_hash) VALUES ($1,'manager','مدير','staff-management-test',$2)",[tenant.id,hash]));
  const a=await staffLogin(A,'staff-management-test','Staff-manage-123'), b=await staffLogin(B,'staff-management-test','Staff-manage-123');
  const cashier=await staffLogin(A,'cashier',A.cashierPin);
  const path=`/api/s/${A.slug}/manager-staff`;
  assert.equal((await browser().get(path)).status,401);
  assert.equal((await cashier.get(path)).status,403);
  const list=await a.get(path);assert.equal(list.status,200);
  assert.ok(list.body.staff.every(x=>['cashier','kitchen'].includes(x.role) && !('secret_hash' in x)));
  const target=list.body.staff.find(x=>x.login==='cashier');assert.ok(target);
  assert.equal((await b.post(`/api/s/${B.slug}/manager-staff/${target.id}/pin`,{})).status,404);
  const changed=await a.patch(`${path}/${target.id}`,{display_name:'كاشير جديد',login:'cashier-new'});assert.equal(changed.status,200);assert.equal(changed.body.staff.login,'cashier-new');
  const reset=await a.post(`${path}/${target.id}/pin`,{});assert.equal(reset.status,200);assert.match(reset.body.temporary_pin,/^[0-9]{6}$/);assert.notEqual(reset.body.temporary_pin,A.cashierPin);
  assert.equal((await cashier.get(`/api/s/${A.slug}/me`)).status,401);
  const newLogin=browser(), logged=await newLogin.post(`/api/s/${A.slug}/login`,{login:'cashier-new',secret:reset.body.temporary_pin});assert.equal(logged.status,200);assert.equal(logged.body.must_change_secret,true);
});

test('محاولات دخول متزامنة للحساب نفسه لا تتجاوز قفل المحاولات', async () => {
  const name='burst-login',pin='284739',hash=await hashSecret(pin);
  await withTenant(A.id,c=>c.query("INSERT INTO app.staff_users (tenant_id,role,display_name,login,secret_hash) VALUES ($1,'cashier','اختبار',$2,$3)",[A.id,name,hash]));
  const attempts=await Promise.all(Array.from({length:12},()=>browser().post(`/api/s/${A.slug}/login`,{login:name,secret:'999999'})));
  assert(attempts.every(x=>[401,429].includes(x.status)));
  assert(attempts.some(x=>x.status===429),'رفض محاولات متزامنة بدون انتظار جميعها');
  for(let i=0;i<5;i++)await browser().post(`/api/s/${A.slug}/login`,{login:name,secret:'999999'});
  assert.equal((await browser().post(`/api/s/${A.slug}/login`,{login:name,secret:pin})).status,429);
});

test('رفع الصور وربطها بمكانها فقط مع رفض روابط خارجية وكاشير', async()=>{
  const {rm}=await import('node:fs/promises');
  const h=await hashSecret('Assets-test-pass-42');
  for(const t of [A,B])await withTenant(t.id,c=>c.query("INSERT INTO app.staff_users(tenant_id,role,display_name,login,secret_hash) VALUES($1,'manager','صور','assets-manager',$2)",[t.id,h]));
  const awaitHash=await hashSecret('826315');
  await withTenant(A.id,c=>c.query("INSERT INTO app.staff_users(tenant_id,role,display_name,login,secret_hash) VALUES($1,'cashier','صور','assets-cashier',$2)",[A.id,awaitHash]));
  const a=await staffLogin(A,'assets-manager','Assets-test-pass-42'),b=await staffLogin(B,'assets-manager','Assets-test-pass-42'),cashier=await staffLogin(A,'assets-cashier','826315');
  const image='iVBORw0KGgoAAAANSUhEUgAAAAwAAAAICAIAAABChommAAAAFUlEQVR4nGNMqfrPQAgwEVQx7BUBAC25Ae3AICyWAAAAAElFTkSuQmCC';
  const upload=(who,t,kind)=>who.post(`/api/s/${t.slug}/upload`,{kind,filename:'.png',content_type:'image/png',data_base64:image});
  let logo,item,cover;
  try {
    assert.equal((await upload(cashier,A,'logo')).status,403);
    const l=await upload(a,A,'logo'),i=await upload(a,A,'item');assert.equal(l.status,201);assert.equal(i.status,201);logo=l.body.url;item=i.body.url;
    const cv=await upload(a,A,'cover');assert.equal(cv.status,201);cover=cv.body.url;
    assert.equal((await upload(cashier,A,'cover')).status,403);
    assert.equal((await a.patch(`/api/s/${A.slug}/settings`,{cover_path:cover})).status,200);
    assert.equal((await b.patch(`/api/s/${B.slug}/settings`,{cover_path:cover})).status,422);
    assert.equal((await a.patch(`/api/s/${A.slug}/settings`,{cover_path:'https://evil.test/x'})).status,422);
    assert.equal((await browser().get(`/api/t/${A.tables[0].token}`)).body.restaurant.cover_path,cover);
    assert.equal((await browser().get(`/api/t/${B.tables[0].token}`)).body.restaurant.cover_path,null);
    assert.equal((await a.patch(`/api/s/${A.slug}/settings`,{cover_path:null})).status,200);
    assert.equal((await browser().get(`/api/t/${A.tables[0].token}`)).body.restaurant.cover_path,null);
    assert.equal((await a.patch(`/api/s/${A.slug}/settings`,{logo_path:logo})).status,200);
    assert.equal((await a.patch(`/api/s/${A.slug}/items/${A.menu.tea}`,{image_path:item})).status,200);
    const menu=await browser().get(`/api/t/${A.tables[0].token}`);assert.equal(menu.body.restaurant.logo_path,logo);assert.equal(menu.body.menu.flatMap(x=>x.items).find(x=>x.id===A.menu.tea).image_path,item);
    assert.equal((await b.patch(`/api/s/${B.slug}/settings`,{logo_path:logo})).status,422);
    assert.equal((await a.patch(`/api/s/${A.slug}/settings`,{logo_path:'https://evil.test/pixel'})).status,422);
    assert.equal((await a.patch(`/api/s/${A.slug}/items/${A.menu.tea}`,{image_path:logo})).status,422);
    assert.equal((await a.patch(`/api/s/${A.slug}/settings`,{instagram_url:'https://instagram.com/lahza'})).status,200);
    assert.equal((await a.patch(`/api/s/${A.slug}/settings`,{instagram_url:'https://user:secret@evil.test'})).status,422);
    assert.equal((await a.patch(`/api/s/${A.slug}/settings`,{logo_path:null})).status,200);
    assert.equal((await a.patch(`/api/s/${A.slug}/items/${A.menu.tea}`,{image_path:null})).status,200);
  }finally {for(const url of [logo,item,cover])if(url?.startsWith(`/uploads/${A.id}/`))await rm('public'+url,{force:true})}
});

test('الجملة المميزة: المدير يحفظها، بتظهر للعميل، وبتتقيّد بالطول',async()=>{
  const {rm}=await import('node:fs/promises');
  const h=await hashSecret('Tagline-test-pass-42');
  await withTenant(A.id,c=>c.query("INSERT INTO app.staff_users(tenant_id,role,display_name,login,secret_hash) VALUES($1,'manager','جملة','tagline-manager',$2)",[A.id,h]));
  const a=await staffLogin(A,'tagline-manager','Tagline-test-pass-42');
  const text='قهوتك الطازجة كل يوم — اطلب في ثانية';
  try {
    const saved=await a.patch(`/api/s/${A.slug}/settings`,{tagline:text});
    assert.equal(saved.status,200);
    assert.equal(saved.body.settings.tagline,text);
    // العميل بيشوف الجملة في منيو المطعم
    assert.equal((await browser().get(`/api/t/${A.tables[0].token}`)).body.restaurant.tagline,text);
    // سطر واحد: سطر جديد بيتشال
    assert.equal((await a.patch(`/api/s/${A.slug}/settings`,{tagline:'سطر ١\nسطر ٢'})).status,200);
    assert.equal((await browser().get(`/api/t/${A.tables[0].token}`)).body.restaurant.tagline,'سطر ١ سطر ٢');
    // حد الطول
    assert.equal((await a.patch(`/api/s/${A.slug}/settings`,{tagline:'ا'.repeat(161)})).status,422);
    // تفريغ الجملة
    assert.equal((await a.patch(`/api/s/${A.slug}/settings`,{tagline:''})).status,200);
    assert.equal((await browser().get(`/api/t/${A.tables[0].token}`)).body.restaurant.tagline,null);
    // اسم المطعم لسه بيتحفظ (صلاحاحية UPDATE على app.tenants)
    const renamed=await a.patch(`/api/s/${A.slug}/settings`,{name:'مطعم الجملة'});
    assert.equal(renamed.status,200);
    assert.equal(renamed.body.settings.name,'مطعم الجملة');
  }finally { /* رول التطبيق مالوش صلاحية DELETE على staff_users — السجل بيتنضف مع الداتابيز */ }
});

test('محاولات تغيير الرقم السري محكومة ومتزامنة والجلسات القديمة تتوقف',async()=>{
 const name='change-guard',old='829471',next='493827';const hash=await hashSecret(old);
 await withTenant(A.id,c=>c.query("INSERT INTO app.staff_users(tenant_id,role,display_name,login,secret_hash) VALUES($1,'cashier','اختبار تغيير',$2,$3)",[A.id,name,hash]));
 const a=await staffLogin(A,name,old),b=await staffLogin(A,name,old),path=`/api/s/${A.slug}/secret`;
 const attempts=await Promise.all(Array.from({length:12},()=>a.post(path,{current:'111111',next})));
 assert(attempts.every(r=>[403,429].includes(r.status)));assert(attempts.some(r=>r.status===429));
 for(let i=0;i<5;i++)await a.post(path,{current:'111111',next});
 assert.equal((await a.post(path,{current:old,next})).status,429);
 // Simulate expiry without waiting 15 minutes; a different staff account is unaffected.
 await withTenant(A.id,c=>c.query("UPDATE app.login_attempts SET locked_until=now()-interval '1 second' WHERE tenant_id=$1",[A.id]));
 assert.equal((await a.post(path,{current:old,next})).status,200);
 assert.equal((await b.get(`/api/s/${A.slug}/me`)).status,401);
 assert.equal((await a.get(`/api/s/${A.slug}/me`)).status,200);
});

test('محاولات كود الترابيزة المتزامنة لنفس الضيف لا تتخطى الحد',async()=>{
 const name='join-guard',pin='826315',hash=await hashSecret(pin);
 await withTenant(A.id,c=>c.query("INSERT INTO app.staff_users(tenant_id,role,display_name,login,secret_hash) VALUES($1,'cashier','اختبار ترابيزة',$2,$3)",[A.id,name,hash]));
 const cashier=await staffLogin(A,name,pin),t=A.tables[3];const opened=await cashier.post(`/api/s/${A.slug}/tables/${t.id}/open`);assert.equal(opened.status,201);const right=opened.body.session.join_code,wrong=right==='0000'?'1111':'0000';
 const g=browser();g.jar.set('lz_g',randomBytes(16).toString('hex'));const path=`/api/t/${t.token}/join`;
 const rs=await Promise.all(Array.from({length:14},()=>g.post(path,{code:wrong})));
 assert.equal(rs.filter(r=>r.status===403).length,5);assert.equal(rs.filter(r=>r.status===429).length,9);
 assert.equal((await g.post(path,{code:right})).status,429);
 assert.equal((await browser().post(path,{code:right})).status,200);
 const session=(await withTenant(A.id,c=>c.query("SELECT failed_joins,code_locked FROM app.table_sessions WHERE table_id=$1 AND status='open'",[t.id]))).rows[0];assert.equal(session.failed_joins,5);assert.equal(session.code_locked,false);
});

test('دخول أدمن المنصة المتزامن لا يتخطى قفل المحاولات',async()=>{
 const name=`burst-admin-${run}`,secret='admin-burst-pass-123';await admin.query('INSERT INTO app.platform_admins(login,secret_hash) VALUES($1,$2)',[name,await hashSecret(secret)]);
 try{const path='/api/p/login';const results=await Promise.all(Array.from({length:12},()=>browser().post(path,{login:name,secret:'wrong'})));assert(results.every(r=>[401,429].includes(r.status)));assert(results.some(r=>r.status===429));for(let i=0;i<5;i++)await browser().post(path,{login:name,secret:'wrong'});assert.equal((await browser().post(path,{login:name,secret})).status,429)}finally{await admin.query('DELETE FROM app.platform_admins WHERE login=$1',[name])}
});

test('مصفوفة صلاحيات الأدوار وجلسات المنصة والموظفين منفصلة',async()=>{
 const defs=[['manager','matrix-manager','Matrix-manager-pass-24'],['cashier','matrix-cashier','827415'],['kitchen','matrix-kitchen','927416']];
 for(const [role,login,secret] of defs)await withTenant(A.id,async c=>c.query('INSERT INTO app.staff_users(tenant_id,role,display_name,login,secret_hash) VALUES($1,$2,$3,$4,$5)',[A.id,role,'اختبار صلاحيات',login,await hashSecret(secret)]));
 const [m,c,k]=await Promise.all(defs.map(x=>staffLogin(A,x[1],x[2]))),anon=browser(),base=`/api/s/${A.slug}`;
 for(const path of ['/settings','/manager-staff','/manager-tables','/menu-admin','/dashboard']){
  assert.equal((await m.get(base+path)).status,200,path+' manager');assert.equal((await c.get(base+path)).status,403,path+' cashier');assert.equal((await k.get(base+path)).status,403,path+' kitchen');assert.equal((await anon.get(base+path)).status,401,path+' anon');
 }
 for(const user of [m,c])assert.equal((await user.get(base+'/floor')).status,200);
 assert.equal((await k.get(base+'/floor')).status,403);
 for(const user of [m,c,k])assert.equal((await user.get(base+'/orders')).status,200);
 assert.equal((await k.post(base+`/tables/${A.tables[0].id}/open`)).status,403);
 const adminName=`matrix-admin-${run}`;await admin.query('INSERT INTO app.platform_admins(login,secret_hash) VALUES($1,$2)',[adminName,await hashSecret('Matrix-admin-pass-24')]);
 try{const p=browser();assert.equal((await p.post('/api/p/login',{login:adminName,secret:'Matrix-admin-pass-24'})).status,200);assert.equal((await p.get('/api/p/clients')).status,200);assert.equal((await m.get('/api/p/clients')).status,401);assert.equal((await p.get(base+'/settings')).status,401);
 const forged=new Request('http://localhost/api/p/clients',{headers:{authorization:'Bearer fake-owner-access-token'}});assert.equal((await handle(forged)).status,401);
 }finally{await admin.query('DELETE FROM app.platform_admins WHERE login=$1',[adminName])}
});

test('قائمة المطبخ المدفوعة وتصفح كل طلبات الكاشير بعد ٣٠٠',async()=>{
 const hash=await hashSecret('736482');for(const [role,name] of [['cashier','queue-cashier'],['kitchen','queue-kitchen']])await withTenant(A.id,c=>c.query('INSERT INTO app.staff_users(tenant_id,role,display_name,login,secret_hash) VALUES($1,$2,$3,$4,$5)',[A.id,role,'اختبار قائمة',name,hash]));
 const c=await staffLogin(A,'queue-cashier','736482'),k=await staffLogin(A,'queue-kitchen','736482'),base=`/api/s/${A.slug}`;
 try{
  await withTenant(A.id,async db=>{await db.query('UPDATE app.tenant_settings SET pay_first=true');await db.query("INSERT INTO app.orders(tenant_id,channel,guest_key,idempotency_key,status,note,subtotal_piasters,created_at) SELECT $1,'counter','synthetic-guest-12345',lpad(i::text,8,'0'),'submitted','queue-test-pending',0,'2000-01-01'::timestamptz FROM generate_series(1,301) AS i",[A.id]);await db.query("INSERT INTO app.orders(tenant_id,channel,guest_key,idempotency_key,status,note,subtotal_piasters,created_at) VALUES($1,'counter','synthetic-guest-12345','sentinel1','accepted','queue-test-ready',0,'2001-01-01'::timestamptz)",[A.id])});
  const klist=await k.get(base+'/orders');assert.equal(klist.status,200);assert(klist.body.orders.some(o=>o.note==='queue-test-ready'));assert(!klist.body.orders.some(o=>o.note==='queue-test-pending'));
  const a=await c.get(base+'/orders'),b=await c.get(base+'/orders');assert.equal(a.status,200);assert.equal(a.body.orders.length,300);assert(a.body.next);assert.deepEqual(a.body.orders.map(o=>o.id),b.body.orders.map(o=>o.id));assert.deepEqual(a.body.orders.map(o=>o.id),a.body.orders.map(o=>o.id).sort());
  const next=await c.get(base+'/orders?after='+encodeURIComponent(a.body.next));assert.equal(next.status,200);assert.equal(next.body.orders.filter(o=>o.note?.startsWith('queue-test-')).length,2);assert.equal(next.body.next,null);assert(next.body.orders.some(o=>o.note==='queue-test-ready'));assert.equal(new Set([...a.body.orders,...next.body.orders].filter(o=>o.note?.startsWith('queue-test-')).map(o=>o.id)).size,302);
  assert.equal((await c.get(base+'/orders?after=bad!')).status,422);
  const changed=await c.get(base+'/orders?since=1999-01-01T00%3A00%3A00Z');assert(changed.body.next);const changed2=await c.get(base+'/orders?since=1999-01-01T00%3A00%3A00Z&after='+encodeURIComponent(changed.body.next));assert.equal(changed2.body.orders.filter(o=>o.note?.startsWith('queue-test-')).length,2);
  await admin.query("UPDATE app.orders SET status='served' WHERE tenant_id=$1 AND id=$2",[A.id,next.body.orders[0].id]);const refreshed=await c.get(base+'/orders?after='+encodeURIComponent(a.body.next));assert.equal(refreshed.body.orders.filter(o=>o.note?.startsWith('queue-test-')).length,1);
 }finally{await admin.query("DELETE FROM app.orders WHERE tenant_id=$1 AND note LIKE 'queue-test-%'",[A.id]);await withTenant(A.id,c=>c.query('UPDATE app.tenant_settings SET pay_first=false'))}
});
test('فاتورة ٧٥١ طلب تشمل المقدّم والخدمة والضريبة بدون تكرار',async()=>{
 const cashier=await staffLogin(A,'queue-cashier','736482');await seatedCustomer(A,cashier,3);const floor=await cashier.get(`/api/s/${A.slug}/floor`),id=floor.body.tables.find(t=>t.id===A.tables[3].id).session_id,base=`/api/s/${A.slug}`;
 try{
  await withTenant(A.id,async c=>{await c.query('UPDATE app.tenant_settings SET tax_bps=1400,service_bps=1200');await c.query("INSERT INTO app.orders(tenant_id,channel,session_id,guest_key,idempotency_key,status,note,subtotal_piasters) SELECT $1,'table',$2,'session-burst-guest',lpad(i::text,8,'0'),CASE WHEN i<=400 THEN 'served' ELSE 'accepted' END,'session-limit-test',100 FROM generate_series(1,751)i",[A.id,id]);await c.query("INSERT INTO app.order_items(tenant_id,order_id,name_snapshot,unit_price_piasters,quantity,line_total_piasters,line_no) SELECT tenant_id,id,'اختبار',100,1,100,1 FROM app.orders WHERE session_id=$1 AND note='session-limit-test'",[id])});
  const preview=await cashier.get(`${base}/sessions/${id}/orders`);assert.equal(preview.status,200);assert.equal(preview.body.orders.filter(o=>o.note==='session-limit-test').length,751);assert.equal(preview.body.orders.filter(o=>o.status==='served'&&o.note==='session-limit-test').length,400);
  const [one,two]=await Promise.all([cashier.post(`${base}/sessions/${id}/close`,{payment_method:'cash',discount_piasters:100}),cashier.post(`${base}/sessions/${id}/close`,{payment_method:'cash',discount_piasters:100})]);const ok=[one,two].find(r=>r.status===200),fail=[one,two].find(r=>r.status===409);assert(ok);assert(fail);assert.equal(ok.body.receipt.subtotal_piasters,75100);assert.equal(ok.body.receipt.discount_piasters,100);assert.equal(ok.body.receipt.service_piasters,9000);assert.equal(ok.body.receipt.tax_piasters,11760);assert.equal(ok.body.receipt.total_piasters,95760);assert.equal(ok.body.receipt.snapshot.lines.length,751);assert.equal((await withTenant(A.id,c=>c.query('SELECT count(*) AS n FROM app.receipts WHERE session_id=$1',[id]))).rows[0].n,1);
  const order=preview.body.orders.find(o=>o.status==='accepted');assert.equal((await cashier.post(`${base}/orders/${order.id}/pay`,{payment_method:'cash'})).body.error,'session_closed');assert.equal((await cashier.patch(`${base}/orders/${order.id}`,{status:'cancelled'})).body.error,'session_closed');
 }finally{await withTenant(A.id,c=>c.query('UPDATE app.tenant_settings SET tax_bps=0,service_bps=0'));await admin.query("DELETE FROM app.orders WHERE tenant_id=$1 AND note='session-limit-test'",[A.id])}
});
test('٧٥١ طلب بثلاث صفحات مع تساوي الوقت وعزل المطاعم وتحديث الحالة',async()=>{
 const cashier=await staffLogin(A,'queue-cashier','736482'),other=await staffLogin(B,'cashier',B.cashierPin),base=`/api/s/${A.slug}/orders`;
 try{await withTenant(A.id,c=>c.query("INSERT INTO app.orders(tenant_id,channel,guest_key,idempotency_key,status,note,subtotal_piasters,created_at) SELECT $1,'counter','bulk-guest-123456789',lpad(i::text,8,'0'),'accepted','bulk-751-test',100,'1998-01-01 00:00:00.123456+00'::timestamptz FROM generate_series(1,751)i",[A.id]));
 let path=base,all=[],pages=0;do{const r=await cashier.get(path);assert.equal(r.status,200);all.push(...r.body.orders);pages++;path=r.body.next?base+'?after='+encodeURIComponent(r.body.next):null;assert(pages<10)}while(path);
 const bulk=all.filter(o=>o.note==='bulk-751-test');assert.equal(bulk.length,751);assert.equal(new Set(bulk.map(o=>o.id)).size,751);assert(pages>=3);assert.deepEqual(bulk.map(o=>o.id),bulk.map(o=>o.id).sort());assert(!(await other.get(`/api/s/${B.slug}/orders`)).body.orders.some(o=>o.note==='bulk-751-test'));
 const target=bulk[740].id;await admin.query("UPDATE app.orders SET status='served' WHERE tenant_id=$1 AND id=$2",[A.id,target]);let next=base,updated=[];do{const r=await cashier.get(next);updated.push(...r.body.orders);next=r.body.next?base+'?after='+encodeURIComponent(r.body.next):null}while(next);assert(!updated.some(o=>o.id===target));assert.equal(updated.filter(o=>o.note==='bulk-751-test').length,750);
 }finally{await admin.query("DELETE FROM app.orders WHERE tenant_id=$1 AND note='bulk-751-test'",[A.id])}
});
test('أكثر من ٣٠٠٠ طلب يفشل بأمان دون إصدار فاتورة أو إغلاق',async()=>{
 const cashier=await staffLogin(A,'queue-cashier','736482');await seatedCustomer(A,cashier,3);const floor=await cashier.get(`/api/s/${A.slug}/floor`),id=floor.body.tables.find(t=>t.id===A.tables[3].id).session_id,base=`/api/s/${A.slug}/sessions/${id}`;
 try{await withTenant(A.id,c=>c.query("INSERT INTO app.orders(tenant_id,channel,session_id,guest_key,idempotency_key,status,note,subtotal_piasters) SELECT $1,'table',$2,'cap-guest-123456789',lpad(i::text,8,'0'),'served','over-3000-test',100 FROM generate_series(1,3001)i",[A.id,id]));const preview=await cashier.get(base+'/orders');assert.equal(preview.status,409);assert.equal(preview.body.error,'session_order_limit');const close=await cashier.post(base+'/close',{payment_method:'cash'});assert.equal(close.status,409);assert.equal(close.body.error,'session_order_limit');assert.equal((await withTenant(A.id,c=>c.query('SELECT status FROM app.table_sessions WHERE id=$1',[id]))).rows[0].status,'open');assert.equal((await withTenant(A.id,c=>c.query('SELECT count(*) AS n FROM app.receipts WHERE session_id=$1',[id]))).rows[0].n,0)}finally{await admin.query("DELETE FROM app.orders WHERE tenant_id=$1 AND note='over-3000-test'",[A.id])}
});
test('الطلب المتزامن مع غلق الجلسة لا يسجل بعد الغلق ولا يخرج من الحساب بلا تنبيه',async()=>{
 const cashier=await staffLogin(A,'queue-cashier','736482');
 for(let i=0;i<8;i++){
  const {cust,token}=await seatedCustomer(A,cashier,3);const floor=await cashier.get(`/api/s/${A.slug}/floor`),id=floor.body.tables.find(t=>t.id===A.tables[3].id).session_id;
  const [placed,closed]=await Promise.all([cust.post(`/api/t/${token}/orders`,{idempotency_key:idem(),items:[{item_id:A.menu.tea,qty:1}]}),cashier.post(`/api/s/${A.slug}/sessions/${id}/close`,{payment_method:'cash'})]);
  if(placed.status===201){assert.equal(closed.status,409);assert.equal(closed.body.error,'pending_orders');assert.equal((await cashier.patch(`/api/s/${A.slug}/orders/${placed.body.order.id}`,{status:'accepted'})).status,200);assert.equal((await cashier.post(`/api/s/${A.slug}/sessions/${id}/close`,{payment_method:'cash'})).status,200)}else{assert.equal(closed.status,200);assert.equal(placed.status,409);assert.equal(placed.body.error,'table_closed')}
 }
});
test('استعادة إيصال بعد فقد رد الدفع أو القفل لا تعيد التحصيل ومحميّة بالصلاحيات',async()=>{
 const cashier=await staffLogin(A,'queue-cashier','736482'),kitchen=await staffLogin(A,'queue-kitchen','736482'),other=await staffLogin(B,'cashier',B.cashierPin),base=`/api/s/${A.slug}`;
 await withTenant(A.id,c=>c.query('UPDATE app.tenant_settings SET pay_first=true'));
 try{
  const {cust,token}=await seatedCustomer(A,cashier,3);let floor=await cashier.get(base+'/floor'),id=floor.body.tables.find(t=>t.id===A.tables[3].id).session_id;
  const placed=await cust.post(`/api/t/${token}/orders`,{idempotency_key:idem(),items:[{item_id:A.menu.tea,qty:1}]});const order=placed.body.order;const before=await cashier.get(`${base}/orders/${order.id}/receipt`);assert.equal(before.body.state,'unconfirmed');assert.equal(before.body.receipt,null);
  const lost=await cashier.post(`${base}/orders/${order.id}/pay`,{payment_method:'cash'});assert.equal(lost.status,200);const found=await cashier.get(`${base}/orders/${order.id}/receipt`);assert.equal(found.status,200);assert.equal(found.body.receipt.id,lost.body.receipt.id);assert.equal((await cashier.post(`${base}/orders/${order.id}/pay`,{payment_method:'cash'})).body.error,'order_already_paid');assert.equal((await kitchen.get(`${base}/orders/${order.id}/receipt`)).status,403);assert.equal((await other.get(`/api/s/${B.slug}/orders/${order.id}/receipt`)).status,404);
  const close=await cashier.post(`${base}/sessions/${id}/close`,{payment_method:'cash'});assert.equal(close.status,200);const state=await cashier.get(`${base}/sessions/${id}/receipt`);assert.equal(state.body.state,'closed');assert.equal(state.body.receipt,null);
  await withTenant(A.id,c=>c.query('UPDATE app.tenant_settings SET pay_first=false'));const c2=await seatedCustomer(A,cashier,3);floor=await cashier.get(base+'/floor');id=floor.body.tables.find(t=>t.id===A.tables[3].id).session_id;const placed2=await c2.cust.post(`/api/t/${c2.token}/orders`,{idempotency_key:idem(),items:[{item_id:A.menu.tea,qty:1}]});await cashier.patch(`${base}/orders/${placed2.body.order.id}`,{status:'accepted'});const lostClose=await cashier.post(`${base}/sessions/${id}/close`,{payment_method:'cash'});assert.equal(lostClose.status,200);const recovered=await cashier.get(`${base}/sessions/${id}/receipt`);assert.equal(recovered.body.receipt.id,lostClose.body.receipt.id);assert.equal((await cashier.post(`${base}/sessions/${id}/close`,{payment_method:'cash'})).body.error,'session_already_closed');assert.equal((await kitchen.get(`${base}/sessions/${id}/receipt`)).status,403);
 }finally{await withTenant(A.id,c=>c.query('UPDATE app.tenant_settings SET pay_first=false'))}
});

// ───────────────────────── الطلب الذاتي (تيك أواي / استلام من الفرع)

// نقطة استلام جديدة: ترابيزة من نوع pickup، الـ QR بتاعها (مش لها جلسة ولا كود).
async function createPickupPoint(tenant, manager, label = 'نقطة استلام') {
  const r = await manager.post(`/api/s/${tenant.slug}/manager-tables`, { label, kind: 'pickup' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.table.kind, 'pickup');
  return r.body.table;
}

test('الطلب الذاتي مقفول افتراضيًا، ونقطة الاستلام من غير تفعيل مرفوضة', async () => {
  const manager = await staffLogin(A, 'tables-manager', 'Tables-manager-pass-1');
  assert.equal((await manager.get(`/api/s/${A.slug}/settings`)).body.settings.takeaway_enabled, false);
  const blocked = await manager.post(`/api/s/${A.slug}/manager-tables`, { label: 'نقطة', kind: 'pickup' });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.error, 'takeaway_disabled');
  // نوع غير معروف مرفوض
  assert.equal((await manager.post(`/api/s/${A.slug}/manager-tables`, { label: 'نقطة', kind: 'delivery' })).status, 422);
});

test('الطلب الذاتي: منيو نقطة الاستلام، رقم استلام متسلسل، وقناة الفاتورة صح', async () => {
  await withTenant(A.id, (c) => c.query('UPDATE app.tenant_settings SET takeaway_enabled = true'));
  const manager = await staffLogin(A, 'tables-manager', 'Tables-manager-pass-1');
  const cashier = await staffLogin(A, 'queue-cashier', '736482');
  const kitchen = await staffLogin(A, 'queue-kitchen', '736482');
  const point = await createPickupPoint(A, manager, 'كاونتر أمامي');
  // نقطة الاستلام في قائمة الترابيزات بنوعها، ومش في أرضية الكاشير
  const tables = (await manager.get(`/api/s/${A.slug}/manager-tables`)).body.tables;
  assert.ok(tables.some((t) => t.id === point.id && t.kind === 'pickup'));
  assert.ok(!(await cashier.get(`/api/s/${A.slug}/floor`)).body.tables.some((t) => t.id === point.id));
  // ومنعزولة عن المطعم التاني
  const managerB = await staffLogin(B, 'tables-manager', 'Tables-manager-pass-1');
  assert.ok(!(await managerB.get(`/api/s/${B.slug}/manager-tables`)).body.tables.some((t) => t.id === point.id));
  // المنيو بيفتح في وضع الاستلام من غير كود
  const guest = browser();
  const menu = await guest.get(`/api/t/${point.token}`);
  assert.equal(menu.status, 200);
  assert.equal(menu.body.table.kind, 'pickup');
  assert.equal(menu.body.table.joined, false);
  assert.equal(menu.body.restaurant.takeaway_enabled, true);
  assert.ok(menu.setCookies.some((c) => c.startsWith('lz_g=')), 'كوكي الضيف اتبع من أول زيارة');
  // الطلب الذاتي
  const placed = await guest.post(`/api/t/${point.token}/takeaway`, { idempotency_key: idem(), note: 'بدون سكر', items: [{ item_id: A.menu.tea, qty: 2 }] });
  assert.equal(placed.status, 201, JSON.stringify(placed.body));
  assert.equal(placed.body.order.channel, 'takeaway');
  assert.equal(placed.body.order.session_id, null);
  assert.equal(placed.body.order.status, 'submitted');
  assert.equal(placed.body.order.pickup_number, 1);
  assert.equal(placed.body.pickup_number, 1);
  assert.equal(placed.body.order.subtotal_piasters, 5000);
  assert.equal(placed.body.order.table_label, null);
  // العميل يشوف طلبه بالرقم
  const mine = await guest.get(`/api/t/${point.token}/takeaway`);
  assert.equal(mine.status, 200);
  assert.equal(mine.body.orders.length, 1);
  assert.equal(mine.body.orders[0].pickup_number, 1);
  // عميل تاني مايشوفش الطلب
  assert.equal((await browser().get(`/api/t/${point.token}/takeaway`)).body.orders.length, 0);
  // الكاشير يشوفه في الشاشات الحية برقم الاستلام
  const live = (await cashier.get(`/api/s/${A.slug}/orders`)).body.orders;
  const found = live.find((o) => o.id === placed.body.order.id);
  assert.ok(found, 'الطلب الذاتي ظاهر للكاشير');
  assert.equal(found.pickup_number, 1);
  assert.equal(found.table_label, null);
  // مسار التحضير: قبول → تحضير → جاهز
  assert.equal((await cashier.patch(`/api/s/${A.slug}/orders/${found.id}`, { status: 'accepted' })).status, 200);
  assert.equal((await kitchen.patch(`/api/s/${A.slug}/orders/${found.id}`, { status: 'preparing' })).status, 200);
  assert.equal((await kitchen.patch(`/api/s/${A.slug}/orders/${found.id}`, { status: 'ready' })).status, 200);
  // الدفع عند الاستلام
  const paid = await cashier.post(`/api/s/${A.slug}/orders/${found.id}/pay`, { payment_method: 'cash' });
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  assert.equal(paid.body.receipt.snapshot.channel, 'takeaway');
  assert.equal(paid.body.receipt.snapshot.pickup_number, 1);
  assert.equal(paid.body.receipt.snapshot.table, null);
  assert.equal(paid.body.receipt.total_piasters, 5000);
  // مابيتحصّلش مرتين
  assert.equal((await cashier.post(`/api/s/${A.slug}/orders/${found.id}/pay`, { payment_method: 'cash' })).body.error, 'order_already_paid');
  // والعميل يشوف إن الطلب مدفوع
  const after = (await guest.get(`/api/t/${point.token}/takeaway`)).body.orders[0];
  assert.equal(after.paid, true);
});

test('إعادة محاولة الطلب الذاتي بعد ضياع النت = نفس الطلب ونفس رقم الاستلام من غير فجوة', async () => {
  await withTenant(A.id, (c) => c.query('UPDATE app.tenant_settings SET takeaway_enabled = true'));
  const manager = await staffLogin(A, 'tables-manager', 'Tables-manager-pass-1');
  const point = await createPickupPoint(A, manager, 'نقطة تانية');
  const key = idem();
  const body = { idempotency_key: key, items: [{ item_id: A.menu.tea, qty: 1 }] };
  // الرد الأول ضاع قبل ما كوكي الضيف يوصل للمتصفح
  const first = await browser().post(`/api/t/${point.token}/takeaway`, body);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  const retry = await browser().post(`/api/t/${point.token}/takeaway`, body);
  assert.equal(retry.status, 200);
  assert.equal(retry.body.duplicate, true);
  assert.equal(retry.body.order.id, first.body.order.id);
  assert.equal(retry.body.pickup_number, first.body.pickup_number);
  // الطلب اللي بعدهم بياخد الرقم اللي بعده عادي (مفيش فجوة من إعادة المحاولة)
  const next = await browser().post(`/api/t/${point.token}/takeaway`, { idempotency_key: idem(), items: [{ item_id: A.menu.tea, qty: 1 }] });
  assert.equal(next.body.pickup_number, first.body.pickup_number + 1);
  // وفعليًا في طلب واحد بس لكل مفتاح
  const rows = (await withTenant(A.id, (c) => c.query("SELECT count(*)::int AS n FROM app.orders WHERE channel = 'takeaway' AND idempotency_key = $1", [key]))).rows[0].n;
  assert.equal(rows, 1);
});

test('الطلب الذاتي مرفوض لما الميزة مقفولة، والعميل من غير كوكي ضيف مش بيعدّي', async () => {
  await withTenant(A.id, (c) => c.query('UPDATE app.tenant_settings SET takeaway_enabled = false'));
  const manager = await staffLogin(A, 'tables-manager', 'Tables-manager-pass-1');
  const point = await createPickupPoint(A, manager, 'نقطة مقفولة').catch(() => null);
  // النقطة اللي اتعملت قبل الك关上 زي ما هي، بس الطلب مرفوض
  const tables = (await manager.get(`/api/s/${A.slug}/manager-tables`)).body.tables;
  const pick = tables.find((t) => t.kind === 'pickup');
  const guest = browser();
  const res = await guest.post(`/api/t/${pick.token}/takeaway`, { idempotency_key: idem(), items: [{ item_id: A.menu.tea, qty: 1 }] });
  assert.equal(res.status, 403);
  assert.equal(res.body.error, 'takeaway_disabled');
  await withTenant(A.id, (c) => c.query('UPDATE app.tenant_settings SET takeaway_enabled = true'));
});

test('الدفع قبل التحضير مع الطلب الذاتي: مفيش قبول من غير دفع', async () => {
  await withTenant(A.id, (c) => c.query('UPDATE app.tenant_settings SET takeaway_enabled = true, pay_first = true'));
  const manager = await staffLogin(A, 'tables-manager', 'Tables-manager-pass-1');
  const cashier = await staffLogin(A, 'queue-cashier', '736482');
  const point = await createPickupPoint(A, manager, 'نقطة دفع');
  try {
    const guest = browser();
    const placed = await guest.post(`/api/t/${point.token}/takeaway`, { idempotency_key: idem(), items: [{ item_id: A.menu.tea, qty: 1 }] });
    assert.equal(placed.status, 201);
    const id = placed.body.order.id;
    assert.equal((await cashier.patch(`/api/s/${A.slug}/orders/${id}`, { status: 'accepted' })).body.error, 'payment_required');
    // المطبخ مابيشوفش الطلب غير المدفوع
    const kitchen = await staffLogin(A, 'queue-kitchen', '736482');
    assert.equal((await kitchen.get(`/api/s/${A.slug}/orders`)).body.orders.some((o) => o.id === id), false);
    const paid = await cashier.post(`/api/s/${A.slug}/orders/${id}/pay`, { payment_method: 'cash' });
    assert.equal(paid.status, 200);
    assert.equal((await kitchen.get(`/api/s/${A.slug}/orders`)).body.orders.some((o) => o.id === id && o.status === 'accepted'), true);
  } finally {
    await withTenant(A.id, (c) => c.query('UPDATE app.tenant_settings SET pay_first = false'));
  }
});

test('التسجيل (ولاء) شغال في وضع الاستلام، والزيارة بتتحسب مع الفاتورة', async () => {
  await withTenant(A.id, (c) => c.query('UPDATE app.tenant_settings SET takeaway_enabled = true'));
  const manager = await staffLogin(A, 'tables-manager', 'Tables-manager-pass-1');
  const cashier = await staffLogin(A, 'queue-cashier', '736482');
  const point = await createPickupPoint(A, manager, 'نقطة ولاء');
  const guest = browser();
  await guest.get(`/api/t/${point.token}`);
  const reg = await guest.post(`/api/t/${point.token}/customer`, { nickname: 'عميل تيك', phone: '01001234567' });
  assert.equal(reg.status, 200, JSON.stringify(reg.body));
  const placed = await guest.post(`/api/t/${point.token}/takeaway`, { idempotency_key: idem(), items: [{ item_id: A.menu.tea, qty: 1 }] });
  assert.equal(placed.status, 201);
  assert.ok(placed.body.order.customer_id, 'الطلب مرتبط بالعميل المسجّل');
  const paid = await cashier.post(`/api/s/${A.slug}/orders/${placed.body.order.id}/pay`, { payment_method: 'cash' });
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  assert.equal(paid.body.loyalty?.counted, true);
  const receipt = (await withTenant(A.id, (c) => c.query('SELECT customer_id FROM app.receipts WHERE id = $1', [paid.body.receipt.id]))).rows[0];
  assert.equal(receipt.customer_id, placed.body.order.customer_id);
});

test('الطلب الذاتي مايدخلش في فاتورة جلسة ترابيزة، والعميل مالوش صلاحية على كاشير مطعم تاني', async () => {
  await withTenant(A.id, (c) => c.query('UPDATE app.tenant_settings SET takeaway_enabled = true'));
  const manager = await staffLogin(A, 'tables-manager', 'Tables-manager-pass-1');
  const cashier = await staffLogin(A, 'queue-cashier', '736482');
  const point = await createPickupPoint(A, manager, 'نقطة عزل');
  const guest = browser();
  await guest.get(`/api/t/${point.token}`);
  const placed = await guest.post(`/api/t/${point.token}/takeaway`, { idempotency_key: idem(), items: [{ item_id: A.menu.tea, qty: 1 }] });
  // ترابيزة عادية في نفس المطعم: الطلب الذاتي مش جزء من الفاتورة
  const dining = await manager.post(`/api/s/${A.slug}/manager-tables`, { label: 'ترابيزة اختبار' });
  assert.equal(dining.status, 201);
  const opened = await cashier.post(`/api/s/${A.slug}/tables/${dining.body.table.id}/open`);
  assert.equal(opened.status, 201);
  const token = dining.body.table.token;
  const cust = browser();
  assert.equal((await cust.post(`/api/t/${token}/join`, { code: opened.body.session.join_code })).status, 200);
  const tableOrder = await cust.post(`/api/t/${token}/orders`, { idempotency_key: idem(), items: [{ item_id: A.menu.tea, qty: 1 }] });
  assert.equal(tableOrder.status, 201);
  assert.equal((await cashier.patch(`/api/s/${A.slug}/orders/${tableOrder.body.order.id}`, { status: 'accepted' })).status, 200);
  const floor = (await cashier.get(`/api/s/${A.slug}/floor`)).body.tables.find((t) => t.id === dining.body.table.id);
  const close = await cashier.post(`/api/s/${A.slug}/sessions/${floor.session_id}/close`, { payment_method: 'cash' });
  assert.equal(close.status, 200, JSON.stringify(close.body));
  const lines = close.body.receipt.snapshot.lines;
  assert.equal(lines.length, 1, 'الفاتورة فيها طلب الترابيزة بس');
  assert.ok(!JSON.stringify(close.body.receipt.snapshot).includes('takeaway'));
  // ومفيش كاشير في مطعم تاني يقدر يلاقي طلبات المطعم الأول
  const cashierB = await staffLogin(B, 'queue-cashier', '736482').catch(() => null) ?? await staffLogin(B, 'cashier', B.cashierPin);
  assert.ok(!(await cashierB.get(`/api/s/${B.slug}/orders`)).body.orders.some((o) => o.id === placed.body.order.id));
});
