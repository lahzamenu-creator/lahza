// المحرر الموحّد للمدير: الصنف + الإضافات + الاختيارات في شاشة واحدة وحفظ واحد.
// + السعر قبل الخصم ونص الإعلان الحر.
//
// التغطية:
// - API: حفظ واحد بيعدّل الصنف والمجموعات والاختيارات مع بعض (وإلا مفيش حاجة بتتحفظ).
// - API: السعر قبل الخصم لازم يكون أكبر من الحالي، ونص الإعلان بيتحفظ.
// - API: كاشير/مطبخ مش مسموحلهم، وid من صنف تاني بيترفض.
// - المنيو: كارت الإعلان بيعرض السعر القديم مشطوب + نسبة الخصم + نص المدير.
// - المنيو: زرار (+) متمركز جوّه المربع (مش واقف على خط الأساس).
// - لوحة المدير: الحقول الجديدة موجودة، ومفيش غير زرار حفظ واحد.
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
    for (const c of res.headers.getSetCookie()) {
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
  A = { ...(await createDemoTenant({ ...base, slug: `t-${run}-ed`, name: 'مطعم المحرر', tables: 2 })), ...base };
  // المدير لازم يغيّر سره الأول — من غير كده كل طلبات الأدمن ترجع 403.
  await admin.query("UPDATE app.staff_users SET must_change_secret = false WHERE login = 'manager'");
});

after(async () => {
  await admin.query('DELETE FROM app.tenants WHERE slug LIKE $1', [`t-${run}-%`]);
  await admin.end();
  await closeDb();
});

const menuHtml = await readFile(new URL('../public/t.html', import.meta.url), 'utf8');
const managerHtml = await readFile(new URL('../public/manager.html', import.meta.url), 'utf8');

const wait = () => new Promise((r) => setTimeout(r, 15));
const ascii = (t) => String(t).replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
async function until(fn) { for (let i = 0; i < 80; i++) { if (fn()) return; await wait(); } throw Error('page did not render'); }

// أصناف المنيو في قاعدة البيانات (للاختبارات اللي بتحتاج id حقيقي).
const itemRow = async (name) => (await withTenant(A.id, (c) => c.query('SELECT id FROM app.menu_items WHERE name = $1', [name]))).rows[0];

// ─────────────────────────────────────── API: الحفظ الموحّد

test('حفظ واحد بيعدّل الصنف والمجموعات والاختيارات مع بعض', async () => {
  const mgr = await staffLogin(A, 'manager', A.managerSecret);
  const cats = await mgr.get(`/api/s/${A.slug}/menu-admin`);
  assert.equal(cats.status, 200);
  const catId = cats.body.categories[0].id;

  // صنف جديد + مجموعتين + اختيارات — كل ده في طلب واحد.
  const created = await mgr.post(`/api/s/${A.slug}/items`, {
    category_id: catId,
    name: 'صنف المحرر الموحّد',
    price_piasters: 5000,
    original_price_piasters: 8000,
    announcement_text: 'عرض اليوم — كل الأسعار نص السعر',
    is_special: true,
    option_groups: [
      { name: 'الحجم', min_select: 1, max_select: 1, options: [
        { name: 'صغير', price_delta_piasters: 0 },
        { name: 'كبير', price_delta_piasters: 1500 },
      ] },
      { name: 'ال치지', min_select: 0, max_select: 1, options: [
        { name: 'حليب', price_delta_piasters: 0 },
      ] },
    ],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.item.id;
  assert.equal(created.body.item.option_groups.length, 2, 'المجموعات اتعملت مع الصنف');
  assert.equal(created.body.item.option_groups[0].options.length, 2, 'الاختيارات اتعملت');
  assert.equal(created.body.item.original_price_piasters, 8000, 'السعر قبل الخصم اتخزن');
  assert.equal(created.body.item.announcement_text, 'عرض اليوم — كل الأسعار نص السعر', 'نص الإعلان اتخزن');

  // دلوقتي حفظ واحد: نعدّل الصنف ونضيف مجموعة ونمسح اختيار من مجموعة تانية.
  const g1 = created.body.item.option_groups[0].id;
  const g2 = created.body.item.option_groups[1].id;
  const o1 = created.body.item.option_groups[0].options[0].id;
  const o2 = created.body.item.option_groups[0].options[1].id;

  const saved = await mgr.post(`/api/s/${A.slug}/items/${id}/save`, {
    name: 'صنف المحرر الموحّد (معدّل)',
    price_piasters: 4500,
    original_price_piasters: 8000,
    announcement_text: 'عرض محدود اليوم',
    is_special: true,
    option_groups: [
      // المجموعة الأولى: عدّلناها وحذفنا اختيار منها
      { id: g1, name: 'الحجم', min_select: 1, max_select: 2, sort: 0, options: [
        { id: o1, name: 'صغير', price_delta_piasters: 0, is_available: true },
      ] },
      // مجموعة جديدة من غير id
      { name: 'مكونات', min_select: 0, max_select: 3, sort: 1, options: [
        { name: 'فانيلا', price_delta_piasters: 300 },
      ] },
      // المجموعة التانية اتمسحت (مفيش منها في الطلب)
    ],
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const item = saved.body.item;
  assert.equal(item.name, 'صنف المحرر الموحّد (معدّل)', 'اسم الصنف اتعدّل');
  assert.equal(item.price_piasters, 4500, 'السعر اتعدّل');
  assert.equal(item.original_price_piasters, 8000, 'السعر قبل الخصم لسه موجود');
  assert.equal(item.announcement_text, 'عرض محدود اليوم', 'نص الإعلان اتعدّل');
  assert.equal(item.option_groups.length, 2, 'المجموعة التانية اتمسحت والتانية الجديدة دخلت');
  assert.equal(item.option_groups[0].id, g1, 'المجموعة الأولى اتسجلت');
  assert.equal(item.option_groups[0].max_select, 2, 'حد الاختيار اتعدّل');
  assert.equal(item.option_groups[0].options.length, 1, 'الاختيار التاني اتمسح');
  assert.equal(item.option_groups[1].name, 'مكونات', 'المجموعة الجديدة اتعملت');

  // التأكد من الداتابيز مباشرة
  const rows = await withTenant(A.id, (c) => c.query(
    `SELECT m.name, m.price_piasters, m.original_price_piasters, m.announcement_text,
            (SELECT count(*)::int FROM app.option_groups g WHERE g.item_id = m.id) AS groups,
            (SELECT count(*)::int FROM app.options o JOIN app.option_groups g ON g.id = o.group_id WHERE g.item_id = m.id) AS options
     FROM app.menu_items m WHERE m.id = $1`, [id]));
  assert.equal(rows.rows[0].groups, 2, 'في الداتابيز مجموعتين');
  assert.equal(rows.rows[0].options, 2, 'في الداتابيز اختياراتين');
  assert.equal(rows.rows[0].announcement_text, 'عرض محدود اليوم');

  // الاختيار المتشال اتمسح فعلًا
  const gone = await withTenant(A.id, (c) => c.query('SELECT id FROM app.options WHERE id = $1', [o2]));
  assert.equal(gone.rowCount, 0, 'الاختيار المحذوف مش في الداتابيز');

  // المجموعة التانية اتمسحت فعلًا
  const goneGroup = await withTenant(A.id, (c) => c.query('SELECT id FROM app.option_groups WHERE id = $1', [g2]));
  assert.equal(goneGroup.rowCount, 0, 'المجموعة المحذوفة مش في الداتابيز');
});

test('الحفظ الموحّد: الصورة الأصلية ماتمسحش لو المدير مابعتهاش', async () => {
  const mgr = await staffLogin(A, 'manager', A.managerSecret);
  const cats = await mgr.get(`/api/s/${A.slug}/menu-admin`);
  const catId = cats.body.categories[0].id;
  const created = await mgr.post(`/api/s/${A.slug}/items`, {
    category_id: catId, name: 'صنف بصورة', price_piasters: 1000,
  });
  const id = created.body.item.id;
  // نحط صورة على الصنف مباشرة (المسار لازم يكون بتاع نفس المطعم)
  const imgPath = `/uploads/${encodeURIComponent(A.id)}/item/1700000000000-abcdef0123456789.png`;
  await withTenant(A.id, (c) => c.query('UPDATE app.menu_items SET image_path = $1 WHERE id = $2', [imgPath, id]));

  // الحفظ الموحّد من غير image_path — الصورة لازم تفضل زي ما هي
  const saved = await mgr.post(`/api/s/${A.slug}/items/${id}/save`, { name: 'صنف بصورة بعد الحفظ', price_piasters: 1200 });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const row = await withTenant(A.id, (c) => c.query('SELECT name, image_path FROM app.menu_items WHERE id = $1', [id]));
  assert.equal(row.rows[0].name, 'صنف بصورة بعد الحفظ', 'الاسم اتحدّث');
  assert.equal(row.rows[0].image_path, imgPath, 'الصورة ماتمسحتش');
});

test('الحفظ الموحّد بيتحقق: السعر قبل الخصم لازم يكون أكبر من السعر الحالي', async () => {
  const mgr = await staffLogin(A, 'manager', A.managerSecret);
  const cats = await mgr.get(`/api/s/${A.slug}/menu-admin`);
  const catId = cats.body.categories[0].id;
  const created = await mgr.post(`/api/s/${A.slug}/items`, {
    category_id: catId, name: 'صنف الخصم', price_piasters: 5000, original_price_piasters: 8000,
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.item.id;

  const bad = await mgr.post(`/api/s/${A.slug}/items/${id}/save`, { price_piasters: 9000 });
  assert.equal(bad.status, 422, 'سعر أكبر من السعر القديم مرفوض');
  assert.equal(bad.body.error, 'invalid_field');
  assert.equal(bad.body.details.field, 'original_price_piasters');

  // السعر القديم أقل من الحالي → مرفوض كمان
  const worse = await mgr.post(`/api/s/${A.slug}/items/${id}/save`, { original_price_piasters: 4000 });
  assert.equal(worse.status, 422, 'سعر قديم أقل من الحالي مرفوض');

  // السعر القديم = الحالي → مرفوض (مفيش خصم)
  const same = await mgr.post(`/api/s/${A.slug}/items/${id}/save`, { original_price_piasters: 5000 });
  assert.equal(same.status, 422, 'سعر قديم مساوي للحالي مرفوض');

  // القيمة الصح بتمشي
  const good = await mgr.post(`/api/s/${A.slug}/items/${id}/save`, { price_piasters: 6000, original_price_piasters: 8000 });
  assert.equal(good.status, 200, JSON.stringify(good.body));
  assert.equal(good.body.item.original_price_piasters, 8000);

  // مسح الخصم (null) → تمام
  const cleared = await mgr.post(`/api/s/${A.slug}/items/${id}/save`, { original_price_piasters: null });
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
  assert.equal(cleared.body.item.original_price_piasters, null, 'الخصم اتشال');
});

test('الحفظ الموحّد بيتحقق: نص الإعلان طويل أوي مرفوض', async () => {
  const mgr = await staffLogin(A, 'manager', A.managerSecret);
  const cats = await mgr.get(`/api/s/${A.slug}/menu-admin`);
  const catId = cats.body.categories[0].id;
  const created = await mgr.post(`/api/s/${A.slug}/items`, {
    category_id: catId, name: 'صنف النص', price_piasters: 1000,
  });
  const r = await mgr.post(`/api/s/${A.slug}/items/${created.body.item.id}/save`, {
    announcement_text: 'ا'.repeat(301),
  });
  assert.equal(r.status, 422, 'نص طويل مرفوض');
  assert.equal(r.body.details.field, 'announcement_text');
});

test('الحفظ الموحّد: id مجموعة من صنف تاني مرفوض (عبث ببيانات غيرك)', async () => {
  const mgr = await staffLogin(A, 'manager', A.managerSecret);
  const cats = await mgr.get(`/api/s/${A.slug}/menu-admin`);
  const catId = cats.body.categories[0].id;
  const other = await mgr.post(`/api/s/${A.slug}/items`, { category_id: catId, name: 'صنف تاني', price_piasters: 1000 });
  const mine = await mgr.post(`/api/s/${A.slug}/items`, { category_id: catId, name: 'صنف أصلي', price_piasters: 1000 });

  const otherGroups = await withTenant(A.id, (c) => c.query('SELECT id FROM app.option_groups WHERE item_id = $1', [other.body.item.id]));
  const foreignGroup = otherGroups.rows[0]?.id
    || (await mgr.post(`/api/s/${A.slug}/items/${other.body.item.id}/groups`, { name: 'مجموعة' })).body.group.id;

  const r = await mgr.post(`/api/s/${A.slug}/items/${mine.body.item.id}/save`, {
    option_groups: [{ id: foreignGroup, name: 'محاولة عبث' }],
  });
  assert.equal(r.status, 422, 'مجموعة من صنف تاني مرفوضة');
  assert.equal(r.body.details.field, 'group_id');

  // ومفيش حاجة اتغيرت من المحاولة المرفوضة
  const after = await withTenant(A.id, (c) => c.query('SELECT name FROM app.menu_items WHERE id = $1', [mine.body.item.id]));
  assert.equal(after.rows[0].name, 'صنف أصلي', 'الصنف ما اتغيرش');
});

test('الحفظ الموحّد: الكاشير مش مسموحلله، والمطبخ بيرجّع 403', async () => {
  const cashier = await staffLogin(A, 'cashier', A.cashierPin);
  const kitchen = await staffLogin(A, 'kitchen', A.kitchenPin);
  const cats = await cashier.get(`/api/s/${A.slug}/menu-admin`);
  assert.equal(cats.status, 403, 'الكاشير مش مسموحلله يقرا المنيو الإداري');

  const mgr = await staffLogin(A, 'manager', A.managerSecret);
  const created = await mgr.post(`/api/s/${A.slug}/items`, { category_id: cats.body.categories?.[0]?.id, name: 'صنف الصلاحيات', price_piasters: 1000 });
  const id = created.body.item?.id;
  if (id) {
    const r = await kitchen.post(`/api/s/${A.slug}/items/${id}/save`, { name: '.Should not work' });
    assert.equal(r.status, 403, 'المطبخ مش مسموح');
    assert.equal(r.body.error, 'not_allowed');
  }
});

test('الخصم ونص الإعلان بيوصلوا لمنيو العميل', async () => {
  const mgr = await staffLogin(A, 'manager', A.managerSecret);
  const cats = await mgr.get(`/api/s/${A.slug}/menu-admin`);
  const catId = cats.body.categories[0].id;
  const created = await mgr.post(`/api/s/${A.slug}/items`, {
    category_id: catId, name: 'عرضEspecial', price_piasters: 7000, original_price_piasters: 10000,
    announcement_text: 'خصم ٣٠٪ على الطلب كله', is_special: true, is_visible: true,
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));

  const cust = browser();
  const menu = await cust.get(`/api/t/${A.tables[0].token}`);
  assert.equal(menu.status, 200);
  const it = menu.body.menu.flatMap((c) => c.items).find((i) => i.name === 'عرضEspecial');
  assert.ok(it, 'الصنف باين للعميل');
  assert.equal(it.original_price_piasters, 10000, 'السعر قبل الخصم وصل للعميل');
  assert.equal(it.announcement_text, 'خصم ٣٠٪ على الطلب كله', 'نص الإعلان وصل للعميل');
});

// ─────────────────────────────────────── المنيو (واجهة العميل)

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
  menu: [{ id: 'c1', name: 'مشروبات', items: [] }],
  last_order: [], loyalty: null, customer: { registered: true },
};
const menuItem = (over = {}) => ({
  id: 'i1', name: 'شاي', name_en: '', description: 'شاي أسود', image_path: null,
  price_piasters: 2500, is_available: true, is_featured: false, is_special: false,
  original_price_piasters: null, announcement_text: null, ...over,
  option_groups: over.option_groups ?? [],
});

test('المنيو: كارت الإعلان بيعرض السعر القديم مشطوب + نسبة الخصم', async () => {
  const data = {
    ...MENU_DATA,
    menu: [{ id: 'c1', name: 'مشروبات', items: [
      menuItem({ id: 'i1', name: 'شاي', is_special: true, price_piasters: 7000, original_price_piasters: 10000, description: 'شاي أسود' }),
    ] }],
  };
  const { dom, d, errors } = await menuPage(data);
  try {
    await until(() => d.querySelector('#specials .specialCard'));
    const card = d.querySelector('#specials .specialCard');
    const old = card.querySelector('.specialOld');
    assert.ok(old, 'لازم السعر القديم يبقى مشطوب');
    assert.match(ascii(old.textContent), /100/, `السعر القديم هو 100 — ${old.textContent}`);
    const price = card.querySelector('.price');
    assert.match(ascii(price.textContent), /70/, `السعر الحالي هو 70 — ${price.textContent}`);
    const off = card.querySelector('.specialOff');
    assert.ok(off, 'لازم نسبة الخصم تظهر');
    assert.match(ascii(off.textContent), /30/, `نسبة الخصم 30% — ${off.textContent}`);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('المنيو: نص المدير بيظهر في كارت الإعلان، والوصف لو نص فاضي', async () => {
  const data = {
    ...MENU_DATA,
    menu: [{ id: 'c1', name: 'مشروبات', items: [
      menuItem({ id: 'i1', name: 'شاي', is_special: true, description: 'الوصف العادي', announcement_text: 'كلام المدير للإعلان' }),
      menuItem({ id: 'i2', name: 'عصير', is_special: true, description: 'وصف العصير' }),
    ] }],
  };
  const { dom, d } = await menuPage(data);
  try {
    await until(() => d.querySelector('#specials .specialCard'));
    const cards = [...d.querySelectorAll('#specials .specialCard')];
    assert.match(cards[0].textContent, /كلام المدير للإعلان/, 'نص المدير ظهر');
    assert.doesNotMatch(cards[0].textContent, /الوصف العادي/, 'الوصف ما ظهرش مكانه');
    assert.match(cards[1].textContent, /وصف العصير/, 'من غير نص المدير بنستخدم الوصف');
  } finally { dom.window.close(); }
});

test('المنيو: مفيش خصم = مفيش سعر قديم ولا نسبة خصم', async () => {
  const data = {
    ...MENU_DATA,
    menu: [{ id: 'c1', name: 'مشروبات', items: [
      menuItem({ id: 'i1', name: 'شاي', is_special: true, price_piasters: 2500, original_price_piasters: null }),
      menuItem({ id: 'i2', name: 'عصير', is_special: true, price_piasters: 2500, original_price_piasters: 2500 }),
    ] }],
  };
  const { dom, d } = await menuPage(data);
  try {
    await until(() => d.querySelector('#specials .specialCard'));
    const cards = [...d.querySelectorAll('#specials .specialCard')];
    assert.equal(cards[0].querySelector('.specialOld'), null, 'مفيش سعر قديم من غير خصم');
    assert.equal(cards[0].querySelector('.specialOff'), null, 'مفيش نسبة خصم');
    assert.equal(cards[1].querySelector('.specialOld'), null, 'سعر قديم مساوي للحالي = مفيش خصم');
    assert.ok(cards[0].querySelector('.price'), 'السعر الحالي موجود على أي حال');
  } finally { dom.window.close(); }
});

test('المنيو: زرار (+) في كارت الإعلان متمركز جوّه المربع (مش على خط الأساس)', async () => {
  // الـ + كان span جوّه .specialFoot — وCSS .specialFoot .addBtn مافيهوش display:grid،
  // فكان بيقف على خط الأساس بدل ما يتظبط في نص المربع (زي .item .addBtn).
  const css = menuHtml.match(/\.specialFoot \.addBtn\{[^}]*\}/)?.[0] || '';
  assert.ok(css, 'لازم يكون فيه CSS لزرار (+) في كارت الإعلان');
  assert.match(css, /display\s*:\s*grid/, `زرار (+) لازم يبقى grid — ${css}`);
  assert.match(css, /place-items\s*:\s*center/, `زرار (+) لازم يتظبط في النص — ${css}`);
  assert.match(css, /flex\s*:\s*none/, `زرار (+) مينفعش يتمدد — ${css}`);
  assert.match(css, /line-height\s*:\s*1/, `زرار (+) محتاج line-height ثابت — ${css}`);

  // عرض/ارتفاع ثابتين + على الموبايل مساحة لمس أكبر
  const block = menuHtml.match(/\.specialFoot \.addBtn\{[\s\S]*?\}/g).join('\n');
  assert.match(block, /width\s*:\s*38px/, 'عرض ثابت');
  assert.match(block, /height\s*:\s*38px/, 'ارتفاع ثابت');
  assert.match(menuHtml, /@media \(max-width:430px\)\{[^}]*\.specialFoot \.addBtn\{[^}]*width:44px/, 'على الموبايل مساحة لمس أكبر');
});

test('المنيو: كارت الإعلان فيه زرار (+) وزر إضاف', async () => {
  const data = {
    ...MENU_DATA,
    menu: [{ id: 'c1', name: 'مشروبات', items: [
      menuItem({ id: 'i1', name: 'شاي', is_special: true }),
    ] }],
  };
  const { dom, d } = await menuPage(data);
  try {
    await until(() => d.querySelector('#specials .specialCard'));
    const btn = d.querySelector('#specials .specialCard .addBtn');
    assert.ok(btn, 'كارت الإعلان فيه زرار (+)');
    assert.equal(btn.textContent.trim(), '+', 'زرار (+)');
    assert.equal(btn.dataset.add, 'i1', 'مربوط بالصنف');
  } finally { dom.window.close(); }
});

// ─────────────────────────────────────── لوحة المدير

const CAT_ID = '11111111-1111-4111-8111-111111111111';
const MENU_ADMIN = {
  categories: [{ id: CAT_ID, name: 'مشروبات', sort: 0, is_visible: true, image_path: null, items: [] }],
  uncategorized_items: [],
};

async function managerPage() {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(e.message));
  const dom = new JSDOM(managerHtml, {
    url: 'https://lahza.test/m/demo', runScripts: 'dangerously', virtualConsole: vc,
    beforeParse(w) {
      const reply = (url) => {
        if (url.endsWith('/me')) return { staff: { role: 'manager', display_name: 'مدير' }, restaurant: { name: 'مطعم', color_primary: '#112233', color_accent: '#334455' } };
        if (url.endsWith('/menu-admin')) return MENU_ADMIN;
        if (url.endsWith('/settings')) return { settings: { name: 'مطعم', business_type: 'cafe', color_primary: '#112233', color_accent: '#334455', table_ordering: true, counter_ordering: true, pay_cash: true, tax_bps: 0, service_bps: 0, loyalty_visits: 5, loyalty_day_starts_hour: 0, instagram_url: '' } };
        if (url.endsWith('/subscription-notice')) return { notice: null };
        return {};
      };
      const baseFetch = async (url, opts) => ({ ok: true, status: 200, json: async () => reply(String(url)) });
      w.__baseFetch = baseFetch;
      w.fetch = baseFetch;
      w.IntersectionObserver = class { observe() {} disconnect() {} };
      w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    },
  });
  return { dom, w: dom.window, d: dom.window.document, errors };
}

// يفتح محرر «صنف جديد» في القسم الوحيد.
// (لازم نرسم شاشة المنيو الأول — هي اللي فيها #cats و#newItem-)
// ولازم الـ boot يخلص الأول، وإلا هيكتب فوق الشاشة اللي رسمناها.
async function openNewItemEditor(w, d) {
  await until(() => d.querySelector('#st_name') && d.querySelector('#st_name').value);
  w.eval('renderMenu();');
  await until(() => d.querySelector('#newItem-' + CAT_ID));
  w.eval(`showItemEditor(${JSON.stringify(CAT_ID)}, null, true);`);
  await until(() => d.querySelector('#ieName-new'));
}

test('لوحة المدير: فيه حقلي السعر قبل الخصم ونص الإعلان في محرر الصنف', async () => {
  const { dom, w, d, errors } = await managerPage();
  try {
    await until(() => d.querySelector('#main'));
    await openNewItemEditor(w, d);
    assert.ok(d.querySelector('#ieOrigPrice-new'), 'حقل السعر قبل الخصم موجود');
    assert.ok(d.querySelector('#ieAnnounce-new'), 'حقل نص الإعلان موجود');
    assert.match(d.querySelector('#ieOrigPrice-new').closest('.field').textContent, /قبل الخصم/, 'الاسم واضح');
    assert.match(d.querySelector('#ieAnnounce-new').closest('.field').textContent, /نص الإعلان/, 'الاسم واضح');
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('لوحة المدير: المجموعات والاختيارات جوه نفس المحرر ومفيش زرار حفظ تاني', async () => {
  const { dom, w, d, errors } = await managerPage();
  try {
    await until(() => d.querySelector('#main'));
    await openNewItemEditor(w, d);
    await until(() => d.querySelector('#grpList-new'));
    const editor = d.querySelector('#ieGroups-new').closest('.editor');
    // كل أزرار الحفظ في الشاشة لازم يكون واحد بس: زرار «حفظ» بتاع المحرر.
    const saveButtons = [...editor.querySelectorAll('button')].filter((b) => /حفظ|إضافة الصنف/.test(b.textContent));
    assert.equal(saveButtons.length, 1, `لازم زرار حفظ واحد بس، لقينا ${saveButtons.length}`);

    // إضافة مجموعة واختيار من غير ما نطلب حفظ
    d.querySelector('#btnAddGroup-new').click();
    await until(() => d.querySelector('#grpList-new .groupBox'));
    assert.equal(d.querySelectorAll('#grpList-new .groupBox').length, 1, 'المجموعة اتضافت');
    d.querySelector('#grpList-new .groupBox [data-gAdd]').click();
    await until(() => d.querySelector('#grpList-new .optRow'));
    assert.equal(d.querySelectorAll('#grpList-new .optRow').length, 1, 'الاختيار اتضاف');
    // مفيش زرار حفظ جوه المجموعة/الاختيار
    assert.equal(d.querySelector('#grpList-new button[id*="Save"]'), null, 'مفيش زرار حفظ جوه المجموعة');
    assert.equal(d.querySelectorAll('#grpList-new [data-gact]').length, 0, 'مفيش أزرار حفظ/تعديل قديمة');
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('لوحة المدير: زرار الحفظ بيبعت الصنف والمجموعات والاختيارات في طلب واحد', async () => {
  const { dom, w, d, errors } = await managerPage();
  try {
    await until(() => d.querySelector('#main'));
    const calls = [];
    const baseFetch = w.__baseFetch;
    w.fetch = async (url, opts) => {
      calls.push({ url: String(url), method: opts?.method || 'GET', body: opts?.body ? JSON.parse(opts.body) : null });
      if (/\/items/.test(String(url))) {
        return { ok: true, status: 200, json: async () => ({ item: { id: '22222222-2222-4222-8222-222222222222', name: 'x' } }) };
      }
      return baseFetch(url, opts);
    };
    await openNewItemEditor(w, d);
    d.querySelector('#ieName-new').value = 'صنف الاختبار';
    d.querySelector('#iePrice-new').value = '65';
    d.querySelector('#ieOrigPrice-new').value = '80';
    d.querySelector('#ieAnnounce-new').value = 'عرض اليوم';
    d.querySelector('#btnAddGroup-new').click();
    await until(() => d.querySelector('#grpList-new .groupBox'));
    d.querySelector('#grpList-new .gName').value = 'الحجم';
    d.querySelector('#grpList-new .groupBox [data-gAdd]').click();
    await until(() => d.querySelector('#grpList-new .optRow'));
    d.querySelector('#grpList-new .oName').value = 'كبير';
    d.querySelector('#grpList-new .oDelta').value = '10';

    d.querySelector('#ieSave-new').click();
    await until(() => calls.some((c) => c.method === 'POST' && /\/items/.test(c.url)));
    const post = calls.filter((c) => c.method === 'POST' && /\/items/.test(c.url));
    assert.equal(post.length, 1, `لازم طلب واحد بس، لقينا ${post.length}`);
    const body = post[0].body;
    assert.equal(body.name, 'صنف الاختبار');
    assert.equal(body.price_piasters, 6500);
    assert.equal(body.original_price_piasters, 8000);
    assert.equal(body.announcement_text, 'عرض اليوم');
    assert.equal(body.option_groups.length, 1, 'المجموعة اتبعتت مع الصنف');
    assert.equal(body.option_groups[0].name, 'الحجم');
    assert.equal(body.option_groups[0].options.length, 1, 'الاختيار اتبعت مع المجموعة');
    assert.equal(body.option_groups[0].options[0].name, 'كبير');
    assert.equal(body.option_groups[0].options[0].price_delta_piasters, 1000);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});
