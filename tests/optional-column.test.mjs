// اختبارات العمود الاختياري (migration 0030 — صورة القسم).
// السبب: لو الكود اتنشر قبل ما الـ migration يتطبّق على الداتابيز،
// المنيو كله كان بيرجع 500 (42703 column "image_path" does not exist).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { pgConfig } from '../lib/pg-config.mjs';
import { requireDisposableDb } from '../lib/disposable-db.mjs';
import { handle } from '../lib/router.mjs';
import { closeDb, withTenant } from '../lib/db.mjs';
import { hasColumn, selectOptional, resetOptionalColumns } from '../lib/optional-column.mjs';
import { createDemoTenant } from '../scripts/fixtures.mjs';

requireDisposableDb(process.env, ['ADMIN_DATABASE_URL', 'APP_DATABASE_URL', 'PLATFORM_DATABASE_URL']);
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) process.env.SESSION_SECRET = randomBytes(32).toString('hex');

const admin = new pg.Pool({ ...pgConfig(process.env.ADMIN_DATABASE_URL, 'ADMIN_DATABASE_URL'), max: 1 });
const run = randomBytes(3).toString('hex');
let tenant;

before(async () => {
  tenant = await createDemoTenant({
    slug: `t-${run}-opt`,
    name: 'مطعم العمود الاختياري',
    tables: 2,
    managerSecret: 'Manager-pass-1',
    cashierPin: '482913',
    kitchenPin: '736154',
    createFixtureTenant: (p) => admin.query('SELECT app.create_tenant($1,$2,$3,$4,$5,$6,$7,$8) AS id', p),
  });
  // المدير الجديد لازم يغيّر باسورده أول مرة — بنلغي ده عشان نقدر نستخدم اللوحة في الاختبار.
  await admin.query("UPDATE app.staff_users SET must_change_secret = false WHERE login = 'manager'");
});

after(async () => {
  try {
    await admin.query('ALTER TABLE app.menu_categories ADD COLUMN IF NOT EXISTS image_path text');
    await admin.query('DELETE FROM app.tenants WHERE slug = $1', [tenant.slug]);
  } finally {
    await admin.end();
    await closeDb();
  }
});

// ── unit: الفحص بيتخزّن وبينتقي الاستعلام الصح

test('optional-column: الفحص بيتك مرة واحدة وبينتقي الاستعلام حسب وجود العمود', async () => {
  resetOptionalColumns();
  let probes = 0;
  const missing = {
    query: async (sql) => {
      if (sql.includes('information_schema')) { probes++; return { rowCount: 0, rows: [] }; }
      if (sql.includes('image_path')) throw Object.assign(new Error('column does not exist'), { code: '42703' });
      return { rowCount: 1, rows: [{ id: 'c1', name: 'مشروبات' }] };
    },
  };
  const found = {
    query: async (sql) => {
      if (sql.includes('information_schema')) { probes++; return { rowCount: 1, rows: [{ '?column?': 1 }] }; }
      return { rowCount: 1, rows: [{ id: 'c1', name: 'مشروبات', image_path: '/uploads/x.jpg' }] };
    },
  };

  assert.equal(await hasColumn(missing, 'menu_categories', 'image_path'), false, 'العمود الناقص لازم يت|report مش موجود');
  const rows = await selectOptional(missing, 'menu_categories', 'image_path', {
    with: 'SELECT id, name, image_path FROM x',
    without: 'SELECT id, name FROM x',
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].image_path, undefined, 'لازم يتقرأ من غير العمود');
  await selectOptional(missing, 'menu_categories', 'image_path', { with: 'a', without: 'b' });
  assert.equal(probes, 1, 'الفحص لازم يتعمل مرة واحدة بس (كاش)');

  resetOptionalColumns();
  probes = 0;
  const rows2 = await selectOptional(found, 'menu_categories', 'image_path', {
    with: 'SELECT id, name, image_path FROM x',
    without: 'SELECT id, name FROM x',
  });
  assert.equal(rows2[0].image_path, '/uploads/x.jpg', 'لازم يقرأ العمود لما يكون موجود');
  assert.equal(probes, 1);
  resetOptionalColumns();
});

// ── integration: المنيو بيفتح حتى لو migration 0030 مش متطبّق

test('optional-column: منيو العميل بيفتح حتى لو migration 0030 مش متطبّق', async () => {
  resetOptionalColumns();
  await admin.query('ALTER TABLE app.menu_categories DROP COLUMN IF EXISTS image_path');
  try {
    const token = tenant.tables[0].token;
    const res = await handle(new Request(`http://localhost/api/t/${token}`));
    assert.equal(res.status, 200, 'لازم المنيو يرجع 200 حتى من غير migration 0030');
    const body = await res.json();
    assert.ok(Array.isArray(body.menu) && body.menu.length, 'لازم المنيو يبقى فيه أصناف');
    for (const cat of body.menu) assert.equal(cat.image_path, undefined, 'لازم القسم يبقى من غير عمود الصورة');

    // ولوحة المدير كمان لازم تفتح
    const staff = await handle(new Request(`http://localhost/api/s/${tenant.slug}/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ login: 'manager', secret: 'Manager-pass-1' }),
    }));
    assert.equal(staff.status, 200, 'دخول المدير لازم يشتغل');
    const cookie = staff.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const menuAdmin = await handle(new Request(`http://localhost/api/s/${tenant.slug}/menu-admin`, { headers: { cookie } }));
    assert.equal(menuAdmin.status, 200, 'لوحة المنيو في لوحة المدير لازم تفتح');
    const adminBody = await menuAdmin.json();
    assert.ok(adminBody.categories.length, 'لازم الأقسام تظهر');
    for (const cat of adminBody.categories) assert.equal(cat.image_path, undefined, 'لازم القسم من غير عمود الصورة');

    // وتعديل القسم من غير صورة لازم ينجح (ومن غير صورة ماينفعش)
    const firstCat = adminBody.categories[0];
    const patch = await handle(new Request(`http://localhost/api/s/${tenant.slug}/categories/${firstCat.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name: 'قسم معدّل' }),
    }));
    assert.equal(patch.status, 200, 'تعديل القسم من غير صورة لازم ينجح');
  } finally {
    await admin.query('ALTER TABLE app.menu_categories ADD COLUMN IF NOT EXISTS image_path text CHECK (image_path IS NULL OR length(image_path) <= 300)');
    resetOptionalColumns();
  }
});

// ── integration: بعد ما الـ migration يتطبّق، الصورة بتبان تاني

test('optional-column: بعد تطبيق migration 0030 صورة القسم بترجع', async () => {
  resetOptionalColumns();
  const token = tenant.tables[0].token;
  const res = await handle(new Request(`http://localhost/api/t/${token}`));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(body.menu.length, 'لازم المنيو يبقى فيه أصناف');
  assert.ok('image_path' in body.menu[0], 'لازم عمود الصورة يرجع بعد الـ migration');
});
