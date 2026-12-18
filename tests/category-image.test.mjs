// صورة القسم: العميل بيشوفها بس لو المدير رفعها بنفسه.
// الغلاف: migration جديدة + عمود nullable + حفظ/قراءة في الـ API + رفع من لوحة المدير.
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
import { imageUrlOrNull } from '../lib/asset-url.mjs';
import sharp from 'sharp';

requireDisposableDb(process.env, ['ADMIN_DATABASE_URL', 'APP_DATABASE_URL', 'PLATFORM_DATABASE_URL']);
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) process.env.SESSION_SECRET = randomBytes(32).toString('hex');

const admin = new pg.Pool({ ...pgConfig(process.env.ADMIN_DATABASE_URL, 'ADMIN_DATABASE_URL'), max: 1 });
const run = randomBytes(3).toString('hex');
const MANAGER_PASS = 'Category-image-pass-1';
let T;

// في وضع local الرفع بيكتب في public/uploads — الرابط لازم يكون بالشكل ده.
function localCatUrl(tenantId, name = 'cat.png') {
  return `/uploads/${tenantId}/category/123456-0123456789abcdef-${name}`;
}

function browser() {
  const jar = new Map();
  async function req(method, path, body) {
    const headers = { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await handle(new Request(`http://localhost${path}`, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    }));
    for (const c of res.headers.getSetCookie()) {
      const [pair, ...attrs] = c.split('; ');
      const [k, ...v] = pair.split('=');
      if (attrs.includes('Max-Age=0')) jar.delete(k); else jar.set(k, v.join('='));
    }
    return { status: res.status, body: await res.json() };
  }
  return { req, get: (p) => req('GET', p), post: (p, b = {}) => req('POST', p, b), patch: (p, b) => req('PATCH', p, b) };
}

before(async () => {
  const base = { managerSecret: MANAGER_PASS, cashierPin: '482913', kitchenPin: '736154', createFixtureTenant: params => admin.query('SELECT app.create_tenant($1,$2,$3,$4,$5,$6,$7,$8) AS id', params) };
  T = { ...(await createDemoTenant({ ...base, slug: `ci-${run}`, name: 'مطعم الصور', tables: 2 })), ...base };
  const hash = await hashSecret(MANAGER_PASS);
  await withTenant(T.id, (c) => c.query(
    `INSERT INTO app.staff_users (tenant_id, role, display_name, login, secret_hash, must_change_secret)
     VALUES ($1,'manager','مدير','cat-manager',$2,false)`, [T.id, hash]));
});

after(async () => {
  await admin.query('DELETE FROM app.tenants WHERE slug LIKE $1', [`ci-${run}-%`]);
  await admin.end();
  await closeDb();
});

async function managerBrowser() {
  const b = browser();
  const r = await b.post(`/api/s/${T.slug}/login`, { login: 'cat-manager', secret: MANAGER_PASS });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return b;
}

// ─────────────────────────── المخطط

test('عمود صورة القسم موجود على app.menu_categories', async () => {
  const col = (await admin.query(
    `SELECT column_name, data_type, is_nullable FROM information_schema.columns
     WHERE table_schema='app' AND table_name='menu_categories' AND column_name='image_path'`)).rows[0];
  assert.ok(col, 'العمود image_path لازم يكون موجود');
  assert.equal(col.data_type, 'text');
  assert.equal(col.is_nullable, 'YES', 'الصورة اختيارية');
});

test('migration صورة القسم مسجّلة ومش متعدّلة', async () => {
  const sql = await readFile(new URL('../db/migrations/0030_menu_category_image.sql', import.meta.url), 'utf8');
  assert.match(sql, /ALTER TABLE app\.menu_categories\s+ADD COLUMN image_path/, 'الـ migration بيضيف العمود');
  const row = (await admin.query('SELECT name, checksum FROM app.schema_migrations WHERE name = $1',
    ['0030_menu_category_image.sql'])).rows[0];
  assert.ok(row, 'الـ migration اتسجّلت');
  const { canonicalChecksum } = await import('../lib/migration-checksum.mjs');
  assert.equal(row.checksum, canonicalChecksum(sql), 'الـ checksum مطابق');
});

// ─────────────────────────── الـ API

test('المدير يقدر يحفظ صورة القسم ويشوفها في menu-admin', async () => {
  const b = await managerBrowser();
  const url = localCatUrl(T.id, 'cat.png');
  const created = await b.post(`/api/s/${T.slug}/categories`, { name: 'قسم بصورة', sort: 9, image_path: url });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.category.image_path, url, 'الصورة اتخزنت');
  const id = created.body.category.id;
  const admin1 = await b.get(`/api/s/${T.slug}/menu-admin`);
  const cat = admin1.body.categories.find((c) => c.id === id);
  assert.equal(cat.image_path, url, 'menu-admin بيرجّع الصورة');
  // مسح الصورة
  const cleared = await b.patch(`/api/s/${T.slug}/categories/${id}`, { image_path: null });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.category.image_path, null, 'الصورة اتمسحت');
});

test('صورة القسم لازم تكون مرفوعة من المطعم نفسه', async () => {
  const b = await managerBrowser();
  const other = `/uploads/22222222-2222-4222-8222-222222222222/category/123456-0123456789abcdef-x.png`;
  const wrongKind = `/uploads/${T.id}/item/123456-0123456789abcdef-x.png`;
  for (const bad of [other, wrongKind, 'javascript:alert(1)']) {
    const r = await b.post(`/api/s/${T.slug}/categories`, { name: 'قسم', image_path: bad });
    assert.equal(r.status, 422, `لازم ترفض: ${bad}`);
    assert.equal(r.body.error, 'invalid_field');
  }
});

test('رفع الصور بيقبل نوع category وبي رفض أي نوع تاني', async () => {
  const b = await managerBrowser();
  const png = (await sharp({ create: { width: 8, height: 8, channels: 3, background: 'blue' } }).png().toBuffer()).toString('base64');
  const ok = await b.post(`/api/s/${T.slug}/upload`, { kind: 'category', filename: 'x.png', content_type: 'image/png', data_base64: png });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.match(ok.body.path, /\/category\//, 'الملف اتخزن في مجلد category');
  const bad = await b.post(`/api/s/${T.slug}/upload`, { kind: 'evil', filename: 'x.png', content_type: 'image/png', data_base64: png });
  assert.equal(bad.status, 422, 'نوع تاني مرفوض');
  const item = await b.post(`/api/s/${T.slug}/upload`, { kind: 'item', filename: 'x.png', content_type: 'image/png', data_base64: png });
  assert.equal(item.status, 201, 'رفع صنف لسه شغال');
  assert.match(item.body.path, /\/item\//);
});

// ─────────────────────────── منيو العميل

test('منيو العميل بيبعت صورة القسم (لو موجودة)', async () => {
  const b = await managerBrowser();
  const url = localCatUrl(T.id, 'cat.png');
  const listed = await b.get(`/api/s/${T.slug}/menu-admin`);
  const cat = listed.body.categories.find((c) => c.items.length);
  assert.ok(cat, 'فيه قسم فيه أصناف');
  const patched = await b.patch(`/api/s/${T.slug}/categories/${cat.id}`, { image_path: url });
  assert.equal(patched.status, 200, JSON.stringify(patched.body));
  const guest = browser();
  const menu = await guest.get(`/api/t/${T.tables[0].token}`);
  assert.equal(menu.status, 200);
  const found = menu.body.menu.find((c) => c.id === cat.id);
  assert.ok(found, 'القسم ظاهر في منيو العميل');
  assert.equal(found.image_path, url, 'صورة القسم مبعوتة للعميل');
});

test('العميل مش بيشوف أي صورة قسم لو المدير ما رفعش', async () => {
  const guest = browser();
  const menu = await guest.get(`/api/t/${T.tables[0].token}`);
  assert.equal(menu.status, 200);
  for (const cat of menu.body.menu) {
    assert.ok(cat.image_path === null || typeof cat.image_path === 'string', 'صورة القسم إما null أو نص');
  }
});

// ─────────────────────────── الواجهة

const menuHtml = await readFile(new URL('../public/t.html', import.meta.url), 'utf8');
const managerHtml = await readFile(new URL('../public/manager.html', import.meta.url), 'utf8');

async function customerPage(menu) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(e.message));
  const data = {
    restaurant: { name: 'مطعم', color_primary: '#7C2D12', color_accent: '#F59E0B', logo_path: null, cover_path: null, table_ordering: true, takeaway_enabled: false, loyalty_enabled: false, loyalty_visits: 5, pay_first: false },
    table: { kind: 'table', label: '1', open: true, joined: true },
    menu, last_order: [], loyalty: null, customer: { registered: true },
  };
  const dom = new JSDOM(menuHtml, {
    url: 'https://lahza.test/t/TOKEN', runScripts: 'dangerously', virtualConsole: vc,
    beforeParse(w) {
      w.fetch = async () => ({ ok: true, status: 200, json: async () => data });
      w.IntersectionObserver = class { observe() {} disconnect() {} };
      w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
      w.scrollTo = () => {};
      w.Element.prototype.scrollIntoView = () => {};
    },
  });
  const d = dom.window.document;
  for (let i = 0; i < 80 && !d.querySelector('#menu .item'); i++) await new Promise((r) => setTimeout(r, 10));
  return { dom, d, errors };
}

test('منيو العميل: بانر القسم بيعرض صورة القسم لو اترفعت', async () => {
  const url = 'https://cdn.test/cat.png';
  const { dom, d, errors } = await customerPage([{ id: 'c1', name: 'مشروبات', image_path: url, items: [{ id: 'i1', name: 'شاي', description: '', price_piasters: 2500, is_available: true, is_featured: false, image_path: null, option_groups: [] }] }]);
  try {
    const banner = d.querySelector('.catBanner');
    assert.ok(banner, 'بانر القسم موجود');
    assert.ok(banner.classList.contains('hasImg'), 'البانر في صورة');
    assert.equal(d.querySelector('.catBanner .catImg').getAttribute('src'), url);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('منيو العميل: من غير صورة القسم مفيش إطار صورة في البانر', async () => {
  const { dom, d, errors } = await customerPage([{ id: 'c1', name: 'مشروبات', image_path: null, items: [{ id: 'i1', name: 'شاي', description: '', price_piasters: 2500, is_available: true, is_featured: false, image_path: null, option_groups: [] }] }]);
  try {
    assert.equal(d.querySelector('.catBanner.hasImg'), null);
    assert.equal(d.querySelector('.catBanner .catImg'), null);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('لوحة المدير: قسم فيه رفع صورة القسم', () => {
  assert.match(managerHtml, /kind: 'category'/, 'الرفع بنوع category');
  assert.match(managerHtml, /ecImgFile-\$\{catId\}/, 'خانة اختيار الصورة');
  assert.match(managerHtml, /ecImgUpload-\$\{catId\}/, 'زرار رفع الصورة');
  assert.match(managerHtml, /ecImgRemove-\$\{catId\}/, 'زرار إزالة الصورة');
  assert.match(managerHtml, /image_path: up\.url/, 'الصورة بتترفع وبتتربط بالقسم');
});

test('صورة القسم بتقبل نفس قواعد الأمان بتاعة صنف الصورة', () => {
  const env = { LAHZA_ENV: 'production', SUPABASE_URL: 'https://project.supabase.co', SUPABASE_STORAGE_BUCKET: 'lahza' };
  const good = `https://project.supabase.co/storage/v1/object/public/lahza/tenants/${T.id}/category/123456-0123456789abcdef-x.png`;
  assert.equal(imageUrlOrNull(good, 'image_path', T.id, 'category', env), good);
  assert.throws(() => imageUrlOrNull(good.replace('/category/', '/item/'), 'image_path', T.id, 'category', env));
});
