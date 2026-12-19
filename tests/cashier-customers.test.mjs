// الكاشير والعميل المسجّل: تيك اواي + طباعة الفاتورة + رنين النداءات + قسم العملاء في لوحة المدير.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { JSDOM, VirtualConsole } from 'jsdom';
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
  return { req, get: (p) => req('GET', p), post: (p, b = {}) => req('POST', p, b) };
}
const idem = () => randomBytes(8).toString('hex');
async function staffLogin(t, login, secret) {
  const b = browser();
  const r = await b.post(`/api/s/${t.slug}/login`, { login, secret });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return b;
}
async function createPickupPoint(tenant, manager, label = 'نقطة استلام') {
  const r = await manager.post(`/api/s/${tenant.slug}/manager-tables`, { label, kind: 'pickup' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.table;
}

before(async () => {
  const base = {
    managerSecret: 'Manager-pass-1', cashierPin: '482913', kitchenPin: '736154',
    createFixtureTenant: (params) => admin.query('SELECT app.create_tenant($1,$2,$3,$4,$5,$6,$7,$8) AS id', params),
  };
  A = { ...(await createDemoTenant({ ...base, slug: `t-${run}-a`, name: 'مطعم A', tables: 3 })), ...base };
  B = { ...(await createDemoTenant({ ...base, slug: `t-${run}-b`, name: 'مطعم B', tables: 3 })), ...base };
  await withTenant(A.id, (c) => c.query('UPDATE app.tenant_settings SET takeaway_enabled = true, pay_cash = true'));
  await withTenant(B.id, (c) => c.query('UPDATE app.tenant_settings SET takeaway_enabled = true, pay_cash = true'));
  // `app.create_tenant` بيعمل المدير بممرور مؤقت — نلغيه عشان نقدر نستخدم واجهات المدير
  for (const tenant of [A, B]) await withTenant(tenant.id, (c) => c.query("UPDATE app.staff_users SET must_change_secret = false WHERE role = 'manager'"));
});
after(async () => {
  await admin.query('DELETE FROM app.tenants WHERE slug LIKE $1', [`t-${run}-%`]);
  await admin.end();
  await closeDb();
});

// ───────────────────────────── قسم العملاء في لوحة المدير (API)

test('قائمة العملاء: المدير بس يشوفها، والكاشير مرفوض', async () => {
  const manager = await staffLogin(A, 'manager', 'Manager-pass-1');
  const cashier = await staffLogin(A, 'cashier', '482913');
  const path = `/api/s/${A.slug}/manager-customers`;
  assert.equal((await cashier.get(path)).status, 403);
  assert.equal((await manager.get(path)).status, 200);
  // الطلب من غير كوكي = مرفوض
  assert.equal((await browser().get(path)).status, 401);
});

test('قائمة العملاء: الاسم والموبايل ورابط واتساب + البحث بالاسم وبالرقم', async () => {
  const manager = await staffLogin(A, 'manager', 'Manager-pass-1');
  const point = await createPickupPoint(A, manager, 'نقطة القائمة');
  const guest = browser();
  await guest.get(`/api/t/${point.token}`);
  const reg = await guest.post(`/api/t/${point.token}/customer`, { nickname: 'عميل التيك', phone: '01001234567' });
  assert.equal(reg.status, 200, JSON.stringify(reg.body));

  const all = (await manager.get(`/api/s/${A.slug}/manager-customers`)).body.customers;
  const row = all.find((c) => c.phone === '01001234567');
  assert.ok(row, 'العميل المسجّل ظاهر في القائمة');
  assert.equal(row.name, 'عميل التيك');
  assert.equal(row.whatsapp, '201001234567', 'رقم واتساب بالصيغة الدولية');
  assert.equal(row.orders_count, 0);
  assert.equal(row.paid_piasters, 0);

  // بحث بالاسم
  const byName = (await manager.get(`/api/s/${A.slug}/manager-customers?q=${encodeURIComponent('عميل التيك')}`)).body.customers;
  assert.ok(byName.some((c) => c.phone === '01001234567'));
  // بحث بجزء من الرقم
  const byPhone = (await manager.get(`/api/s/${A.slug}/manager-customers?q=4567`)).body.customers;
  assert.ok(byPhone.some((c) => c.phone === '01001234567'));
  // بحث برقم دولي
  const byIntl = (await manager.get(`/api/s/${A.slug}/manager-customers?q=201001234567`)).body.customers;
  assert.ok(byIntl.some((c) => c.phone === '01001234567'));
  // حدّ الحد الأقصى للصفحة
  assert.equal((await manager.get(`/api/s/${A.slug}/manager-customers?limit=9999`)).status, 422);
});

test('تفاصيل العميل: الطلبات والمدفوع وعدد الزيارات وملخص الطلبات', async () => {
  const manager = await staffLogin(A, 'manager', 'Manager-pass-1');
  const cashier = await staffLogin(A, 'cashier', '482913');
  const point = await createPickupPoint(A, manager, 'نقطة التفاصيل');
  const guest = browser();
  await guest.get(`/api/t/${point.token}`);
  await guest.post(`/api/t/${point.token}/customer`, { nickname: 'عميل التفاصيل', phone: '01009998888' });
  const placed = await guest.post(`/api/t/${point.token}/takeaway`, { idempotency_key: idem(), items: [{ item_id: A.menu.tea, qty: 2 }] });
  assert.equal(placed.status, 201, JSON.stringify(placed.body));
  const orderId = placed.body.order.id;
  const paid = await cashier.post(`/api/s/${A.slug}/orders/${orderId}/pay`, { payment_method: 'cash' });
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  assert.equal(paid.body.loyalty?.counted, true, 'الزيارة اتسجلت مع الفاتورة');

  const list = (await manager.get(`/api/s/${A.slug}/manager-customers?q=${encodeURIComponent('01009998888')}`)).body.customers;
  const row = list.find((c) => c.phone === '01009998888');
  assert.equal(row.orders_count, 1);
  assert.equal(row.paid_piasters, 5000);
  assert.equal(row.visits_count, 1);
  assert.ok(row.last_visit_day);

  const d = (await manager.get(`/api/s/${A.slug}/manager-customers/${row.id}`)).body;
  assert.equal(d.customer.name, 'عميل التفاصيل');
  assert.equal(d.customer.whatsapp, '201009998888');
  assert.equal(d.orders.length, 1);
  assert.equal(d.orders[0].channel, 'takeaway');
  assert.ok(d.orders[0].pickup_number);
  assert.equal(d.orders[0].paid_piasters, 5000);
  assert.equal(d.orders[0].items[0].name, 'شاي');
  assert.equal(d.orders[0].items[0].qty, 2);
  assert.equal(d.visits.length, 1);
  assert.equal(d.visits[0].total_piasters, 5000);
  assert.equal(d.summary.orders_count, 1);
  assert.equal(d.summary.takeaway_count, 1);
  assert.equal(d.summary.paid_piasters, 5000);
  assert.equal(d.summary.visits_count, 1);
  assert.equal(d.top_items[0].name, 'شاي');
  assert.equal(d.top_items[0].qty, 2);
});

test('عملاء المطعم معزولين: مدير مطعم تاني مش بيشوف عميلك ولا تفاصيله', async () => {
  const managerA = await staffLogin(A, 'manager', 'Manager-pass-1');
  const managerB = await staffLogin(B, 'manager', 'Manager-pass-1');
  const mine = (await managerA.get(`/api/s/${A.slug}/manager-customers`)).body.customers;
  const theirs = (await managerB.get(`/api/s/${B.slug}/manager-customers`)).body.customers;
  assert.ok(mine.length > 0 && theirs.length === 0);
  const row = mine[0];
  assert.equal((await managerB.get(`/api/s/${B.slug}/manager-customers/${row.id}`)).status, 404);
});

test('عميل مش موجود: 404، ومعرّف غلط: 422', async () => {
  const manager = await staffLogin(A, 'manager', 'Manager-pass-1');
  assert.equal((await manager.get(`/api/s/${A.slug}/manager-customers/${'00000000-0000-0000-0000-000000000000'}`)).status, 404);
  assert.equal((await manager.get(`/api/s/${A.slug}/manager-customers/${'111111111111111111111111111111111111'}`)).status, 422);
});

// ───────────────────────────── الكاشير: تيك اواي + طباعة الفاتورة + رنين النداءات (UI)

const wait = () => new Promise((r) => setTimeout(r, 15));
async function until(fn) { for (let i = 0; i < 60; i++) { if (fn()) return; await wait(); } throw Error('page did not render'); }
async function page(file, url, respond, beforeParse) {
  const html = await readFile(new URL('../public/' + file, import.meta.url), 'utf8');
  const errors = []; const vc = new VirtualConsole(); vc.on('jsdomError', (e) => errors.push(e.message));
  const dom = new JSDOM(html, {
    url, runScripts: 'dangerously', virtualConsole: vc,
    beforeParse(w) {
      w.fetch = async (u, opt) => { const data = await respond(String(u), opt || {}); return { ok: true, status: 200, json: async () => data }; };
      w.alert = () => {}; w.print = () => { w.__printed = (w.__printed || 0) + 1; };
      w.IntersectionObserver = class { observe() {} disconnect() {} };
      w.localStorage.setItem('lz_nick', 'عميل');
      if (beforeParse) beforeParse(w);
    },
  });
  return { dom, w: dom.window, d: dom.window.document, errors };
}

test('الكاشير: طلب تيك اواي معروض بالاسم الجديد وفيه زرار طباعة الفاتورة', async () => {
  const order = {
    id: 'o1', channel: 'takeaway', status: 'preparing', pickup_number: 7,
    subtotal_piasters: 5000, due_piasters: 5000, paid: false, customer_name: 'أحمد',
    created_at: '2026-12-14T10:00:00.000Z', note: '',
    items: [{ qty: 2, name: 'شاي', line_total_piasters: 5000, options: [] }],
  };
  const { dom, w, d, errors } = await page('staff.html', 'https://lahza.test/s/demo', async (url) => {
    if (url.endsWith('/me')) return { staff: { role: 'cashier', display_name: 'كاشير' }, restaurant: { name: 'مطعم', color_primary: '#112233', color_accent: '#334455', tax_bps: 0, service_bps: 0 } };
    if (url.endsWith('/floor')) return { tables: [], calls: [] };
    if (url.endsWith('/orders')) return { orders: [order], next: null };
    throw Error('unexpected ' + url);
  });
  try {
    await until(() => d.querySelector('#orderSyncWarning').hidden);
    d.querySelector('#tabs [data-t="orders"]').click();
    await until(() => d.querySelector('#orders .ord'));
    const card = d.querySelector('#orders .ord');
    assert.ok(card.textContent.includes('تيك اواي'), 'الطلب مكتوب «تيك اواي»');
    assert.ok(!card.textContent.includes('استلام من الفرع'), 'الاسم القديم مش موجود');
    assert.ok(card.textContent.includes('رقم'), 'رقم الاستلام ظاهر');
    const bill = [...card.querySelectorAll('button')].find((b) => b.textContent.includes('طباعة الفاتورة'));
    assert.ok(bill, 'فيه زرار «طباعة الفاتورة»');
    bill.click();
    await until(() => w.__printed === 1);
    const printed = d.querySelector('#print').textContent;
    assert.ok(printed.includes('تيك اواي'), 'الفاتورة المطبوعة فيها «تيك اواي»');
    assert.ok(printed.includes('المطلوب'), 'الفاتورة المطبوعة فيها المطلوب');
    assert.ok(printed.includes('الدفع عند الاستلام'), 'الفاتورة المطبوعة بتقول الدفع عند الاستلام');
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('الكاشير: فاتورة تيك اواي المدفوعة بتتطبع من الفاتورة المسجلة', async () => {
  const order = {
    id: 'o2', channel: 'takeaway', status: 'ready', pickup_number: 9,
    subtotal_piasters: 5000, due_piasters: 5000, paid: true, created_at: '2026-12-14T10:00:00.000Z',
    items: [{ qty: 2, name: 'شاي', line_total_piasters: 5000, options: [] }],
  };
  const receipt = {
    id: 'r1', number: 3, issued_at: '2026-12-14T10:05:00.000Z', subtotal_piasters: 5000,
    discount_piasters: 0, service_piasters: 0, tax_piasters: 0, total_piasters: 5000,
    snapshot: { restaurant: 'مطعم', channel: 'takeaway', pickup_number: 9, cashier: 'كاشير', lines: [{ name: 'شاي', qty: 2, total_piasters: 5000 }] },
  };
  const { dom, w, d, errors } = await page('staff.html', 'https://lahza.test/s/demo', async (url) => {
    if (url.endsWith('/me')) return { staff: { role: 'cashier', display_name: 'كاشير' }, restaurant: { name: 'مطعم', color_primary: '#112233', color_accent: '#334455', tax_bps: 0, service_bps: 0 } };
    if (url.endsWith('/floor')) return { tables: [], calls: [] };
    if (url.endsWith('/orders')) return { orders: [order], next: null };
    if (url.endsWith('/orders/o2/receipt')) return { state: 'paid', receipt };
    throw Error('unexpected ' + url);
  });
  try {
    await until(() => d.querySelector('#orderSyncWarning').hidden);
    d.querySelector('#tabs [data-t="orders"]').click();
    await until(() => d.querySelector('#orders .ord'));
    const bill = [...d.querySelectorAll('#orders .ord button')].find((b) => b.textContent.includes('طباعة الفاتورة'));
    assert.ok(bill);
    bill.click();
    await until(() => w.__printed === 1);
    const printed = d.querySelector('#print').textContent;
    assert.ok(printed.includes('فاتورة رقم'), 'فاتورة المسجلة اتطبعت');
    assert.ok(!printed.includes('الدفع عند الاستلام'), 'الفاتورة المدفوعة مفيش فيها «الدفع عند الاستلام»');
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('الكاشير: نداء الجرسون وطلب الحساب يعملون رنين مرة واحدة لكل نداء', async () => {
  let calls = [];
  const { dom, w, d, errors } = await page('staff.html', 'https://lahza.test/s/demo', async (url) => {
    if (url.endsWith('/me')) return { staff: { role: 'cashier', display_name: 'كاشير' }, restaurant: { name: 'مطعم', color_primary: '#112233', color_accent: '#334455' } };
    if (url.endsWith('/floor')) return { tables: [], calls };
    if (url.endsWith('/orders')) return { orders: [], next: null };
    throw Error('unexpected ' + url);
  });
  try {
    await until(() => d.querySelector('#orderSyncWarning').hidden);
    w.eval('window.beepCount=0; beepCall=()=>window.beepCount++');
    w.eval('seenCalls.clear(); callsReady=false;');
    // أول مرة نشوف النداء: منفعش يعمل صوت (الزبون نادى وهو الشاشة مقفولة)
    w.eval('trackCalls([{id:"c1",kind:"call_waiter",table_label:"١"}])');
    assert.equal(w.beepCount, 0, 'النداء الأول مايعملش صوت');
    assert.equal(d.querySelector('#callAlert').hidden, true, 'مفيش تنبيه لسه');
    // نفس النداء تاني: مفيش صوت زيادة
    w.eval('trackCalls([{id:"c1",kind:"call_waiter",table_label:"١"}])');
    assert.equal(w.beepCount, 0, 'نفس النداء ماتعملش صوت تاني');
    // نداء جديد: صوت + تنبيه على الشاشة
    w.eval('trackCalls([{id:"c1",kind:"call_waiter",table_label:"١"},{id:"c2",kind:"request_bill",table_label:"٢"}])');
    assert.equal(w.beepCount, 1, 'النداء الجديد عمل صوت مرة واحدة');
    await until(() => d.querySelector('#callAlert').hidden === false);
    const alert = d.querySelector('#callAlert').textContent;
    assert.ok(alert.includes('عايز الحساب'), 'التنبيه بيقول إن العميل عايز الحساب');
    assert.ok(alert.includes('بينادي الجرسون'), 'التنبيه بيقول إن العميل بينادي الجرسون');
    assert.ok(alert.includes('٢'), 'التنبيه بيقول رقم الترابيزة');
    // نداء تالت: صوت تاني بس
    w.eval('trackCalls([{id:"c1",kind:"call_waiter",table_label:"١"},{id:"c2",kind:"request_bill",table_label:"٢"},{id:"c3",kind:"call_waiter",table_label:"٣"}])');
    assert.equal(w.beepCount, 2, 'النداء الثالث عمل صوت تاني');
    // بعد ما كل النداءات تتفلغ، التنبيه بيختفي
    w.eval('trackCalls([])');
    assert.equal(d.querySelector('#callAlert').hidden, true, 'التنبيه بيختفي لما مفيش نداءات');
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('الكاشير: نداء جديد أثناء التشغيل بيعمل صوت ويبان تنبيه', async () => {
  let calls = [];
  const { dom, w, d, errors } = await page('staff.html', 'https://lahza.test/s/demo', async (url) => {
    if (url.endsWith('/me')) return { staff: { role: 'cashier', display_name: 'كاشير' }, restaurant: { name: 'مطعم', color_primary: '#112233', color_accent: '#334455' } };
    if (url.endsWith('/floor')) return { tables: [], calls };
    if (url.endsWith('/orders')) return { orders: [], next: null };
    throw Error('unexpected ' + url);
  });
  try {
    await until(() => d.querySelector('#orderSyncWarning').hidden);
    w.eval('window.beepCount=0; beepCall=()=>window.beepCount++');
    calls = [{ id: 'live-1', kind: 'call_waiter', table_label: '٥', created_at: '2026-12-14T10:00:00.000Z' }];
    await w.eval('poll()');
    await until(() => w.beepCount === 1);
    await until(() => d.querySelector('#callAlert').hidden === false);
    assert.ok(d.querySelector('#callAlert').textContent.includes('بينادي الجرسون'));
    // نفس النداء في التحديث اللي بعده: مفيش صوت increase
    await w.eval('poll()');
    await wait();
    assert.equal(w.beepCount, 1, 'نفس النداء ماتعملش صوت تاني');
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

// ───────────────────────────── لوحة المدير: تبويب العملاء (UI)

test('المدير: تبويب العملاء بيعرض جدول بالاسم والموبايل وزرار واتساب أخضر', async () => {
  const customer = { id: '11111111-1111-1111-1111-111111111111', name: 'عميل التيك', phone: '01001234567', whatsapp: '201001234567', orders_count: 3, paid_piasters: 12500, visits_count: 2 };
  const { dom, w, d, errors } = await page('manager.html', 'https://lahza.test/m/demo', async (url) => {
    if (url.endsWith('/me')) return { staff: { role: 'manager', display_name: 'مدير' }, restaurant: { name: 'مطعم', color_primary: '#112233', color_accent: '#334455' } };
    if (url.endsWith('/settings')) return { settings: { name: 'مطعم', business_type: 'cafe', color_primary: '#112233', color_accent: '#334455', table_ordering: true, counter_ordering: true, pay_cash: true, tax_bps: 0, service_bps: 0, loyalty_visits: 5, loyalty_day_starts_hour: 0, instagram_url: '' } };
    if (url.endsWith('/subscription-notice')) return { notice: null };
    if (url.endsWith('/manager-customers')) return { customers: [customer] };
    throw Error('unexpected ' + url);
  });
  try {
    await until(() => d.querySelector('#st_name'));
    d.querySelector('#tabs [data-t="customers"]').click();
    await until(() => d.querySelector('#custList, .custTable .custRow'));
    const table = d.querySelector('.custTable');
    assert.ok(table, 'فيه جدول عملاء');
    assert.ok(table.textContent.includes('عميل التيك'), 'الاسم ظاهر');
    assert.ok(table.textContent.includes('01001234567'), 'الموبايل ظاهر');
    const wa = table.querySelector('a.waBtn');
    assert.ok(wa, 'فيه زرار واتساب');
    assert.equal(wa.getAttribute('href'), 'https://wa.me/201001234567');
    assert.equal(wa.getAttribute('rel'), 'noopener noreferrer');
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('المدير: نافذة تفاصيل العميل فيها الطلبات والمدفوع وعدد الزيارات', async () => {
  const id = '11111111-1111-1111-1111-111111111111';
  const detail = {
    customer: { id, name: 'عميل التيك', phone: '01001234567', whatsapp: '201001234567', created_at: '2026-11-01T10:00:00.000Z' },
    orders: [{ id: 'o1', channel: 'takeaway', status: 'served', created_at: '2026-12-14T10:00:00.000Z', subtotal_piasters: 5000, paid_piasters: 5000, pickup_number: 4, table_label: null, note: '', items: [{ name: 'شاي', qty: 2 }] }],
    visits: [{ business_day: '2026-12-14', created_at: '2026-12-14T10:00:00.000Z', receipt_id: 'r1', number: 3, total_piasters: 5000, payment_method: 'cash' }],
    rewards: [],
    summary: { orders_count: 1, takeaway_count: 1, table_count: 0, counter_count: 0, paid_piasters: 5000, visits_count: 1, rewards_available: 0, rewards_redeemed: 0, first_order_at: '2026-12-14T10:00:00.000Z', last_order_at: '2026-12-14T10:00:00.000Z' },
    top_items: [{ name: 'شاي', qty: 2 }],
  };
  const { dom, w, d, errors } = await page('manager.html', 'https://lahza.test/m/demo', async (url) => {
    if (url.endsWith('/me')) return { staff: { role: 'manager', display_name: 'مدير' }, restaurant: { name: 'مطعم', color_primary: '#112233', color_accent: '#334455' } };
    if (url.endsWith('/settings')) return { settings: { name: 'مطعم', business_type: 'cafe', color_primary: '#112233', color_accent: '#334455', table_ordering: true, counter_ordering: true, pay_cash: true, tax_bps: 0, service_bps: 0, loyalty_visits: 5, loyalty_day_starts_hour: 0, instagram_url: '' } };
    if (url.endsWith('/subscription-notice')) return { notice: null };
    if (url.endsWith('/manager-customers')) return { customers: [{ id, name: 'عميل التيك', phone: '01001234567', whatsapp: '201001234567', orders_count: 1, paid_piasters: 5000, visits_count: 1 }] };
    if (url.endsWith('/manager-customers/' + id)) return detail;
    throw Error('unexpected ' + url);
  });
  try {
    await until(() => d.querySelector('#st_name'));
    d.querySelector('#tabs [data-t="customers"]').click();
    await until(() => d.querySelector('.custTable [data-cust]'));
    d.querySelector('.custTable [data-cust]').click();
    await until(() => d.querySelector('#custModal').hidden === false);
    await until(() => d.querySelector('#custModalBody').textContent.includes('إجمالي المدفوع'));
    assert.equal(d.querySelector('#custModalTitle').textContent, 'عميل التيك', 'اسم العميل');
    const body = d.querySelector('#custModalBody').textContent;
    assert.ok(body.includes('إجمالي المدفوع'), 'فيه إجمالي المدفوع');
    assert.ok(body.includes('عدد الزيارات'), 'فيه عدد الزيارات');
    assert.ok(body.includes('تيك اواي'), 'الطلب معروف إنه تيك اواي');
    assert.ok(body.includes('شاي'), 'أصناف الطلب');
    assert.ok(body.includes('الأصناف المفضّلة'), 'فيه ملخص الأصناف');
    assert.ok(body.includes('الزيارات'), 'فيه قائمة الزيارات');
    assert.ok(d.querySelector('#custModalBody a.waBtn'), 'فيه زرار واتساب في التفاصيل');
    d.querySelector('#custClose').click();
    assert.equal(d.querySelector('#custModal').hidden, true, 'زرار الإغلاق بيقفل النافذة');
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('اسم القناة «تيك اواي» ظاهر في كل الشاشات وفي تقارير التصدير', async () => {  const staffHtml = await readFile(new URL('../public/staff.html', import.meta.url), 'utf8');
  const managerHtml = await readFile(new URL('../public/manager.html', import.meta.url), 'utf8');
  const customerHtml = await readFile(new URL('../public/t.html', import.meta.url), 'utf8');
  for (const [name, src] of [['staff', staffHtml], ['manager', managerHtml], ['customer', customerHtml]]) {
    assert.ok(!src.includes('استلام من الفرع'), `${name}: الاسم القديم مش موجود`);
  }
  assert.ok(staffHtml.includes('تيك اواي'), 'staff: الاسم الجديد موجود');
  assert.ok(managerHtml.includes('تيك اواي'), 'manager: الاسم الجديد موجود');
  assert.ok(customerHtml.includes('تيك اواي'), 'customer: الاسم الجديد موجود');
  const csv = await readFile(new URL('../lib/report-csv.mjs', import.meta.url), 'utf8');
  const formatted = await readFile(new URL('../lib/report-formatted.mjs', import.meta.url), 'utf8');
  assert.ok(csv.includes("takeaway:'تيك اواي'"), 'تقرير CSV');
  assert.ok(formatted.includes("takeaway:'تيك اواي'"), 'تقرير XLSX/الطباعة');
});

test('فهارس lookup للعملاء موجودة (migration 0034)', async () => {
  const sql = await readFile(new URL('../db/migrations/0034_customer_lookup_indexes.sql', import.meta.url), 'utf8');
  assert.match(sql, /CREATE INDEX IF NOT EXISTS orders_customer[\s\S]*tenant_id, customer_id/, 'فهرس طلبات العميل');
  assert.match(sql, /CREATE INDEX IF NOT EXISTS receipts_customer[\s\S]*tenant_id, customer_id/, 'فهرس مدفوعات العميل');
});
