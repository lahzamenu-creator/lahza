// الإعلانات (أصناف المدير اللي عليها «إعلان») + الاختيارات بأحجام وأسعار.
// - الإعلانات بتظهر في أول المنيو ككارت كبير.
// - الاختيار ممكن له سعر نهائي (كبير = 45 جنيه) أو فرق سعر عادي.
// - لازم المنيو يفضل شغال حتى لو migration 0031/0032 لسه ما اتطبقتش.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { JSDOM, VirtualConsole } from 'jsdom';
import { pgConfig } from '../lib/pg-config.mjs';
import { requireDisposableDb } from '../lib/disposable-db.mjs';
import { handle } from '../lib/router.mjs';
import { closeDb } from '../lib/db.mjs';
import { resetOptionalColumns } from '../lib/optional-column.mjs';
import { createDemoTenant } from '../scripts/fixtures.mjs';

requireDisposableDb(process.env, ['ADMIN_DATABASE_URL', 'APP_DATABASE_URL', 'PLATFORM_DATABASE_URL']);
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) process.env.SESSION_SECRET = randomBytes(32).toString('hex');

const admin = new pg.Pool({ ...pgConfig(process.env.ADMIN_DATABASE_URL, 'ADMIN_DATABASE_URL'), max: 1 });
const run = randomBytes(3).toString('hex');
let tenant;

before(async () => {
  tenant = await createDemoTenant({
    slug: `t-${run}-sp`,
    name: 'مطعم الإعلانات',
    tables: 2,
    managerSecret: 'Manager-pass-1',
    cashierPin: '482913',
    kitchenPin: '736154',
    createFixtureTenant: (p) => admin.query('SELECT app.create_tenant($1,$2,$3,$4,$5,$6,$7,$8) AS id', p),
  });
  await admin.query("UPDATE app.staff_users SET must_change_secret = false WHERE login = 'manager'");
});

after(async () => {
  try {
    await admin.query('DELETE FROM app.tenants WHERE slug = $1', [tenant.slug]);
  } finally {
    await admin.end();
    await closeDb();
  }
});

const menuHtml = await readFile(new URL('../public/t.html', import.meta.url), 'utf8');
const managerHtml = await readFile(new URL('../public/manager.html', import.meta.url), 'utf8');

const wait = () => new Promise((r) => setTimeout(r, 15));
// الأرقام في الواجهة بتطلع عربية (٤٥) — نحوّلها لأرقام عادية عشان المقارنة
const ascii = (t) => String(t).replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
async function until(fn) { for (let i = 0; i < 80; i++) { if (fn()) return; await wait(); } throw Error('page did not render'); }

const menuItem = (over = {}) => ({
  id: 'i1', name: 'شاي', name_en: '', description: 'شاي أسود', image_path: null,
  price_piasters: 2500, is_available: true, is_featured: false, is_special: false, ...over,
  option_groups: over.option_groups ?? [],
});

async function menuPage(data) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(e.message));
  const dom = new JSDOM(menuHtml, {
    url: 'https://lahza.test/t/TOKEN', runScripts: 'dangerously', virtualConsole: vc,
    beforeParse(w) {
      w.fetch = async () => ({ ok: true, status: 200, json: async () => data });
      w.IntersectionObserver = class { observe() {} disconnect() {} };
      w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
      w.scrollTo = () => {};
      w.Element.prototype.scrollIntoView = () => {};
      if (!w.crypto) w.crypto = {};
      if (!w.crypto.getRandomValues) w.crypto.getRandomValues = (a) => a;
    },
  });
  return { dom, w: dom.window, d: dom.window.document, errors };
}

const MENU_DATA = {
  restaurant: { name: 'مطعم', color_primary: '#7C2D12', color_accent: '#F59E0B', logo_path: null, cover_path: null, table_ordering: true, takeaway_enabled: false, loyalty_enabled: false, loyalty_visits: 5, pay_first: false },
  table: { kind: 'table', label: '1', open: true, joined: true },
  menu: [{ id: 'c1', name: 'مشروبات', items: [menuItem()] }],
  last_order: [], loyalty: null, customer: { registered: true },
};

// ─────────────────────────── منيو العميل: الإعلانات

test('المنيو: صنف المدير المعلّم «إعلان» بيظهر في أول المنيو ككارت كبير', async () => {
  const data = {
    ...MENU_DATA,
    menu: [{
      id: 'c1', name: 'مشروبات', items: [
        menuItem({ id: 'i1', name: 'شاي', is_special: true, description: 'عرض اليوم' }),
        menuItem({ id: 'i2', name: 'عصير' }),
      ],
    }],
  };
  const { dom, d, errors } = await menuPage(data);
  try {
    await until(() => d.querySelector('#menu .item'));
    const special = d.querySelector('#specials .specialCard');
    assert.ok(special, 'لازم فيه كارت إعلان');
    assert.equal(special.dataset.i, 'i1', 'كارت الإعلان هو الصنف المعلّم');
    assert.match(special.textContent, /شاي/, 'كارت الإعلان فيه اسم الصنف');
    assert.match(special.textContent, /عرض اليوم/, 'كارت الإعلان فيه الوصف');
    assert.ok(special.querySelector('.price'), 'كارت الإعلان فيه السعر');
    assert.ok(special.querySelector('.addBtn'), 'كارت الإعلان فيه زر إضافة');
    // الإعلان يبقى قبل قسم المنيو
    const spec = d.querySelector('#specials'), sec = d.querySelector('#menu .catSection');
    assert.ok(spec.compareDocumentPosition(sec) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING, 'الإعلان لازم يبقى قبل القسم');
    // الصنف العادي مش في الإعلانات
    assert.equal(d.querySelectorAll('#specials .specialCard').length, 1, 'صنف واحد بس إعلان');
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('المنيو: مفيش إعلانات = قسم الإعلانات مخفي', async () => {
  const { dom, d } = await menuPage(MENU_DATA);
  try {
    await until(() => d.querySelector('#menu .item'));
    assert.equal(d.querySelectorAll('#specials .specialCard').length, 0, 'مفيش إعلانات');
    assert.equal(d.querySelector('#specials').hidden, true, 'قسم الإعلانات مخفي');
  } finally { dom.window.close(); }
});

test('المنيو: الضغط على كارت الإعلان بيفتح ورقة الصنف (مع الاختيارات)', async () => {
  const data = {
    ...MENU_DATA,
    menu: [{
      id: 'c1', name: 'مشروبات', items: [
        menuItem({
          id: 'i1', name: 'لاتيه', is_special: true,
          option_groups: [{ id: 'g1', name: 'الحجم', min_select: 1, max_select: 1, options: [
            { id: 'o1', name: 'صغير', is_available: true, price_delta_piasters: 0, price_piasters: null },
            { id: 'o2', name: 'كبير', is_available: true, price_delta_piasters: 0, price_piasters: 4500 },
          ] }],
        }),
      ],
    }],
  };
  const { dom, d } = await menuPage(data);
  try {
    await until(() => d.querySelector('#specials .specialCard'));
    d.querySelector('#specials .specialCard').click();
    await until(() => d.querySelector('#sheetBody fieldset'));
    assert.match(d.querySelector('#sheetBody fieldset legend').textContent, /الحجم/, 'ورقة الصنف فيها الاختيارات');
  } finally { dom.window.close(); }
});

// ─────────────────────────── الاختيارات بأحجام وأسعار

test('المنيو: الاختيار اللي له سعر نهائي بيعرض السعر النهائي', async () => {
  const data = {
    ...MENU_DATA,
    menu: [{
      id: 'c1', name: 'مشروبات', items: [
        menuItem({
          id: 'i1', name: 'لاتيه', price_piasters: 2500,
          option_groups: [{ id: 'g1', name: 'الحجم', min_select: 1, max_select: 1, options: [
            { id: 'o1', name: 'صغير', is_available: true, price_delta_piasters: 0, price_piasters: 2500 },
            { id: 'o2', name: 'كبير', is_available: true, price_delta_piasters: 0, price_piasters: 4500 },
          ] }],
        }),
      ],
    }],
  };
  const { dom, d } = await menuPage(data);
  try {
    await until(() => d.querySelector('#menu .item'));
    d.querySelector('#menu .item').click();
    await until(() => d.querySelector('#sheetBody fieldset'));
    const labels = [...d.querySelectorAll('#sheetBody fieldset .opt')];
    assert.equal(labels.length, 2, 'اختيارين');
    assert.match(ascii(labels[1].textContent), /45/, 'السعر النهائي ظهر للاختيار الكبير');
    // اختيار «كبير» → الإجمالي = السعر النهائي
    const big = [...d.querySelectorAll('#sheetBody fieldset input')][1];
    big.checked = true;
    big.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await until(() => ascii(d.querySelector('#itemTotal').textContent).includes('45'));
    assert.match(ascii(d.querySelector('#itemTotal').textContent), /45/, 'الإجمالي = السعر النهائي');
  } finally { dom.window.close(); }
});

test('المنيو: الصنف بأحجام بيعرض «يبدأ من» أقل سعر', async () => {
  const data = {
    ...MENU_DATA,
    menu: [{
      id: 'c1', name: 'مشروبات', items: [
        menuItem({
          id: 'i1', name: 'لاتيه', price_piasters: 4500,
          option_groups: [{ id: 'g1', name: 'الحجم', min_select: 1, max_select: 1, options: [
            { id: 'o1', name: 'صغير', is_available: true, price_delta_piasters: 0, price_piasters: 2500 },
            { id: 'o2', name: 'كبير', is_available: true, price_delta_piasters: 0, price_piasters: 4500 },
          ] }],
        }),
      ],
    }],
  };
  const { dom, d } = await menuPage(data);
  try {
    await until(() => d.querySelector('#menu .item'));
    assert.match(ascii(d.querySelector('#menu .item .from').textContent), /25/, 'أقل سعر ظاهر على الكارت');
  } finally { dom.window.close(); }
});

// ─────────────────────────── لوحة المدير

test('المدير: فيه مفتاح «إعلان» في محرر الصنف', async () => {
  assert.match(managerHtml, /id="ieSpecial-\$\{key\}"/, 'لازم مفتاح إعلان');
  assert.match(managerHtml, /is_special: document\.getElementById\('ieSpecial-' \+ key\)\.checked/, 'لازم الإرسال مع الحفظ');
  assert.match(managerHtml, /إعلان \(يظهر في أول المنيو بشكل كبير\)/, 'لازم وسم واضح للمدير');
});

test('المدير: فيه قوالب سريعة للأحجام (S/M/L، كوب/علبة…)', async () => {
  assert.match(managerHtml, /SIZE_TEMPLATES/, 'لازم قوالب');
  assert.match(managerHtml, /\['S', 0\], \['M', 0\], \['L', 0\]/, 'قالب S/M/L');
  assert.match(managerHtml, /\['كوب', 0\], \['علبة', 0\]/, 'قالب كوب/علبة');
  assert.match(managerHtml, /showTemplates/, 'لازم دالة القوالب');
});

test('المدير: فيه خانة «سعر نهائي» للاختيار', async () => {
  // المحرر الموحّد: خانة السعر النهائي والزيادة جوّه صف الاختيار نفسه.
  assert.match(managerHtml, /class="oPrice"[^>]*placeholder="السعر"/, 'لازم خانة السعر النهائي');
  assert.match(managerHtml, /class="oDelta"[^>]*placeholder="زيادة"/, 'لازم خانة الزيادة');
  assert.match(managerHtml, /price_piasters: price,/, 'لازم إرسال السعر النهائي');
  assert.match(managerHtml, /price_delta_piasters: delta === null \? 0 : delta/, 'لازم إرسال الزيادة');
});

// ─────────────────────────── الـ API والداتابيز

// بنفتح ترابيزة ون joining عميل عشان يقدر يطلب.
async function seatedGuest(table) {
  const cashier = await handle(new Request(`http://localhost/api/s/${tenant.slug}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ login: 'cashier', secret: '482913' }),
  }));
  assert.equal(cashier.status, 200, 'دخول الكاشير لازم يشتغل');
  const cc = cashier.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const open = await handle(new Request(`http://localhost/api/s/${tenant.slug}/tables/${table.id}/open`, {
    method: 'POST', headers: { cookie: cc },
  }));
  assert.equal(open.status, 201, 'فتح الترابيزة لازم ينجح');
  const { session } = await open.json();
  const join = await handle(new Request(`http://localhost/api/t/${table.token}/join`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: session.join_code }),
  }));
  assert.equal(join.status, 200, 'دخول العميل للترابيزة لازم ينجح');
  const gc = join.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  return { cookie: gc, token: table.token };
}

async function managerLogin() {
  const res = await handle(new Request(`http://localhost/api/s/${tenant.slug}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ login: 'manager', secret: 'Manager-pass-1' }),
  }));
  assert.equal(res.status, 200, 'دخول المدير لازم يشتغل');
  return res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
}

test('API: المدير يقدر يعلّم صنف «إعلان» ويشيل العلامة', async () => {
  const cookie = await managerLogin();
  const menuAdmin = await handle(new Request(`http://localhost/api/s/${tenant.slug}/menu-admin`, { headers: { cookie } }));
  assert.equal(menuAdmin.status, 200);
  const adminBody = await menuAdmin.json();
  const item = adminBody.categories.flatMap((c) => c.items)[0];
  assert.ok(item, 'لازم يكون فيه صنف');

  const on = await handle(new Request(`http://localhost/api/s/${tenant.slug}/items/${item.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ is_special: true }),
  }));
  assert.equal(on.status, 200, 'تعليم الصنف كإعلان لازم ينجح');
  assert.equal((await on.json()).item.is_special, true);

  const token = tenant.tables[0].token;
  const menu = await handle(new Request(`http://localhost/api/t/${token}`));
  const body = await menu.json();
  const flat = body.menu.flatMap((c) => c.items);
  assert.equal(flat.find((i) => i.id === item.id).is_special, true, 'العميل لازم يشوف الصنف إعلان');

  const off = await handle(new Request(`http://localhost/api/s/${tenant.slug}/items/${item.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ is_special: false }),
  }));
  assert.equal(off.status, 200);
  assert.equal((await off.json()).item.is_special, false);
});

test('API: الاختيار يقدر له سعر نهائي (كبير = 45 جنيه) والطلب يتحسب بيه', async () => {
  const cookie = await managerLogin();
  const menuAdmin = await handle(new Request(`http://localhost/api/s/${tenant.slug}/menu-admin`, { headers: { cookie } }));
  const adminBody = await menuAdmin.json();
  const item = adminBody.categories.flatMap((c) => c.items)[0];
  assert.ok(item, 'لازم يكون فيه صنف');

  const grp = await handle(new Request(`http://localhost/api/s/${tenant.slug}/items/${item.id}/groups`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: 'الحجم', min_select: 1, max_select: 1 }),
  }));
  assert.equal(grp.status, 201);
  const group = (await grp.json()).group;

  const opt = await handle(new Request(`http://localhost/api/s/${tenant.slug}/groups/${group.id}/options`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: 'كبير', price_delta_piasters: 0, price_piasters: 4500 }),
  }));
  assert.equal(opt.status, 201, 'لازم الاختيار يتعمل بسعر نهائي');
  const option = (await opt.json()).option;
  assert.equal(Number(option.price_piasters), 4500, 'السعر النهائي اتحفظ');

  // العميل يشوف الاختيار بسعره النهائي
  const guest = await seatedGuest(tenant.tables[0]);
  const token = guest.token;
  const menu = await handle(new Request(`http://localhost/api/t/${token}`));
  const body = await menu.json();
  const flat = body.menu.flatMap((c) => c.items);
  const found = flat.find((i) => i.id === item.id);
  const g = found.option_groups.find((x) => x.id === group.id);
  assert.ok(g, 'المجموعة ظاهرة للعميل');
  assert.equal(Number(g.options[0].price_piasters), 4500, 'السعر النهائي وصل للعميل');

  // الطلب بيتحسب بالسعر النهائي (45 جنيه = 4500 بيسترس)
  const order = await handle(new Request(`http://localhost/api/t/${token}/orders`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: guest.cookie },
    body: JSON.stringify({
      items: [{ item_id: item.id, qty: 2, option_ids: [option.id] }],
      idempotency_key: randomBytes(8).toString('hex'),
    }),
  }));
  assert.equal(order.status, 201, `لازم الطلب ينجح: ${await order.clone().text()}`);
  const orderBody = await order.json();
  const line = orderBody.order.items[0];
  assert.equal(Number(line.unit_price_piasters), 4500, 'سعر الوحدة = السعر النهائي');
  assert.equal(Number(line.line_total_piasters), 9000, 'الإجمالي = السعر النهائي × الكمية');

  // تنظيف
  await handle(new Request(`http://localhost/api/s/${tenant.slug}/groups/${group.id}`, { method: 'DELETE', headers: { cookie } }));
});

test('API: المنيو بيفتح حتى لو migration 0031/0032/0033 لسه ما اتطبقتش', async () => {
  resetOptionalColumns();
  await admin.query('ALTER TABLE app.menu_items DROP COLUMN IF EXISTS is_special');
  await admin.query('ALTER TABLE app.menu_items DROP COLUMN IF EXISTS original_price_piasters');
  await admin.query('ALTER TABLE app.menu_items DROP COLUMN IF EXISTS announcement_text');
  await admin.query('ALTER TABLE app.options DROP COLUMN IF EXISTS price_piasters');
  try {
    const token = tenant.tables[0].token;
    const res = await handle(new Request(`http://localhost/api/t/${token}`));
    assert.equal(res.status, 200, `لازم المنيو يرجع 200 حتى من غير migration 0031/0032: ${await res.clone().text()}`);
    const body = await res.json();
    for (const cat of body.menu) for (const it of cat.items) {
      assert.equal(it.is_special, false, 'مفيش إعلانات من غير العمود');
      assert.equal(it.original_price_piasters, null, 'مفيش سعر قبل الخصم من غير العمود');
      assert.equal(it.announcement_text, null, 'مفيش نص إعلان من غير العمود');
    }

    // ولوحة المدير كمان
    const cookie = await managerLogin();
    const menuAdmin = await handle(new Request(`http://localhost/api/s/${tenant.slug}/menu-admin`, { headers: { cookie } }));
    assert.equal(menuAdmin.status, 200, 'لوحة المنيو لازم تفتح');
    // Creating an item should still work without the column
    const created = await handle(new Request(`http://localhost/api/s/${tenant.slug}/items`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ category_id: body.menu[0].id, name: 'صنف من غير عمود الإعلان', price_piasters: 1000 }),
    }));
    assert.equal(created.status, 201, 'إضافة صنف لازم تنجح من غير عمود is_special');
    const createdId = (await created.json()).item.id;
    await handle(new Request(`http://localhost/api/s/${tenant.slug}/items/${createdId}`, { method: 'DELETE', headers: { cookie } }));
  } finally {
    await admin.query('ALTER TABLE app.menu_items ADD COLUMN IF NOT EXISTS is_special boolean NOT NULL DEFAULT false');
    await admin.query('ALTER TABLE app.menu_items ADD COLUMN IF NOT EXISTS original_price_piasters bigint');
    await admin.query('ALTER TABLE app.menu_items ADD COLUMN IF NOT EXISTS announcement_text text');
    await admin.query('ALTER TABLE app.menu_items DROP CONSTRAINT IF EXISTS menu_items_original_price_check');
    await admin.query('ALTER TABLE app.menu_items ADD CONSTRAINT menu_items_original_price_check CHECK (original_price_piasters IS NULL OR original_price_piasters >= 0)');
    await admin.query('ALTER TABLE app.menu_items DROP CONSTRAINT IF EXISTS menu_items_announcement_text_check');
    await admin.query('ALTER TABLE app.menu_items ADD CONSTRAINT menu_items_announcement_text_check CHECK (announcement_text IS NULL OR length(announcement_text) <= 300)');
    await admin.query('ALTER TABLE app.options ADD COLUMN IF NOT EXISTS price_piasters bigint');
    resetOptionalColumns();
  }
});
