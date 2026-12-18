// استيراد المنيو بالذكاء الاصطناعي: المسودة ما بينزلش من غير مراجعة واعتماد.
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
import { parseMenuText, parseJsonLoose, normalizeMenu, toPiasters, normalizeDigits, providerChain, PROVIDERS } from '../lib/ai-menu.mjs';

requireDisposableDb(process.env, ['ADMIN_DATABASE_URL', 'APP_DATABASE_URL', 'PLATFORM_DATABASE_URL']);
// لو القيمة جاية من CI (أو YAML مسيء) قصيرة، نولّد واحدة سليمة بدل ما
// كل تسجيل دخول للموظف يرجع 500 بسبب «SESSION_SECRET لازم يكون ٣٢ حرف».
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) process.env.SESSION_SECRET = randomBytes(32).toString('hex');

const admin = new pg.Pool({ ...pgConfig(process.env.ADMIN_DATABASE_URL, 'ADMIN_DATABASE_URL'), max: 1 });
const run = randomBytes(3).toString('hex');
let A, B;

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
  return { req, get: (p) => req('GET', p), post: (p, b = {}) => req('POST', p, b), patch: (p, b) => req('PATCH', p, b), del: (p) => req('DELETE', p) };
}

async function staffLogin(t, login, secret) {
  const b = browser();
  const r = await b.post(`/api/s/${t.slug}/login`, { login, secret });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return b;
}

const MENU_TEXT = [
  'مقبلات',
  'سلطة فواكه — 45 جنيه',
  'حمص بالطحينة 38',
  '',
  'مشروبات ساخنة',
  'شاي 25',
  'قهوة لاتيه ٦٥',
].join('\n');

const MANAGER_PASS = 'Menu-import-pass-1';

before(async () => {
  const base = { managerSecret: 'Menu-import-pass-1', cashierPin: '482913', kitchenPin: '736154', createFixtureTenant: params => admin.query('SELECT app.create_tenant($1,$2,$3,$4,$5,$6,$7,$8) AS id', params) };
  A = { ...(await createDemoTenant({ ...base, slug: `mi-${run}-a`, name: 'مطعم الاستيراد', tables: 3 })), ...base };
  B = { ...(await createDemoTenant({ ...base, slug: `mi-${run}-b`, name: 'مطعم تاني', tables: 2 })), ...base };
  // مدير جاهز من غير "غيّر الباسورد" عشان الاختبار يركّز على الاستيراد
  const hash = await hashSecret(MANAGER_PASS);
  for (const tenant of [A, B]) {
    await withTenant(tenant.id, (c) => c.query(
      `INSERT INTO app.staff_users (tenant_id, role, display_name, login, secret_hash, must_change_secret)
       VALUES ($1,'manager','مدير الاستيراد','import-manager',$2,false)`, [tenant.id, hash]));
  }
});

after(async () => {
  await admin.query('DELETE FROM app.tenants WHERE slug LIKE $1', [`mi-${run}-%`]);
  await admin.end();
  await closeDb();
});

// ─────────────────────────── المحلل المحلي (من غير موديل)

test('المحلل المحلي بيطلّع الأقسام والأصناف والأسعار من نص عادي', () => {
  const cats = parseMenuText(MENU_TEXT);
  assert.equal(cats.length, 2);
  assert.equal(cats[0].name, 'مقبلات');
  assert.deepEqual(cats[0].items.map(i => i.name), ['سلطة فواكه', 'حمص بالطحينة']);
  assert.deepEqual(cats[0].items.map(i => i.price_piasters), [4500, 3800]);
  assert.equal(cats[1].name, 'مشروبات ساخنة');
  // الأرقام العربية بتتحوّل زي الإنجليزي
  assert.equal(cats[1].items[1].price_piasters, 6500);
});

test('الأرقام العربية بتتحوّل، والسعر يتحوّل لبياستات', () => {
  assert.equal(normalizeDigits('٦٥'), '65');
  assert.equal(toPiasters('٢٥ جنيه'), 2500);
  assert.equal(toPiasters('65.50'), 6550);
  assert.equal(toPiasters(''), 0);
});

test('رد الموديل بيتقرا حتى لو فيه كلام حواليه أو ``` fences', () => {
  const raw = 'تمام! ```json\n{"categories":[{"name":"مشروبات","items":[{"name":"شاي","price":25}]}]}\n```Hope that helps';
  const parsed = parseJsonLoose(raw);
  assert.ok(parsed);
  const menu = normalizeMenu(parsed);
  assert.equal(menu[0].name, 'مشروبات');
  assert.equal(menu[0].items[0].price_piasters, 2500);
});

// ─────────────────────────── المزوّدين

test('ترتيب المزوّدين: النص يبدأ بـ Groq، والصور لـ Gemini بس', () => {
  const saved = { ...process.env };
  process.env.GROQ_API_KEY = 'x'; process.env.GEMINI_API_KEY = 'y'; process.env.OPENROUTER_API_KEY = 'z';
  delete process.env.AI_MENU_PROVIDER;
  const text = providerChain({ hasImage: false }).map(p => p.name);
  const image = providerChain({ hasImage: true }).map(p => p.name);
  assert.equal(text[0], 'groq', 'النص يبدأ بـ Groq (سريع وأوزان مفتوحة)');
  assert.deepEqual(image, ['gemini'], 'الصور بتروح لـ Gemini هو اللي بيقراها');
  // مزوّد معيّن بالـ env بيتحترم
  process.env.AI_MENU_PROVIDER = 'openrouter';
  assert.deepEqual(providerChain({ hasImage: false }).map(p => p.name), ['openrouter']);
  // مزوّد مفيش مفتاح له بيتشال من السلسلة
  delete process.env.OPENROUTER_API_KEY;
  process.env.AI_MENU_PROVIDER = 'auto';
  assert.ok(!providerChain({ hasImage: false }).some(p => p.name === 'openrouter'));
  Object.assign(process.env, saved);
});

test('كل مزوّد بيعلن موديلات متاحة وكلها بأوزان مفتوحة/مجانية', () => {
  const gemini = PROVIDERS.find(p => p.name === 'gemini');
  const groq = PROVIDERS.find(p => p.name === 'groq');
  const openrouter = PROVIDERS.find(p => p.name === 'openrouter');
  assert.ok(gemini.models().length, 'Gemini لازم يعلن موديل');
  assert.ok(groq.models().length, 'Groq لازم يعلن موديل');
  assert.ok(openrouter.models().length, 'OpenRouter لازم يعلن موديل');
  // الموديلات الافتراضية لازم تكون موجودة فعلاً في حساباتنا
  assert.ok(gemini.models()[0].startsWith('gemini-'), gemini.models()[0]);
  assert.ok(/gpt-oss|qwen/i.test(groq.models()[0]), groq.models()[0]);
  assert.ok(openrouter.models()[0].endsWith(':free'), openrouter.models()[0]);
});

// ─────────────────────────── المسودة والمراجعة

test('الاستخراج بيعمل مسودة، والمنيو الحي ما بيتغيرش قبل الاعتماد', async () => {
  const manager = await staffLogin(A, 'import-manager', MANAGER_PASS);
  const before = (await manager.get(`/api/s/${A.slug}/menu-admin`)).body.categories;

  const created = await manager.post(`/api/s/${A.slug}/menu-imports`, { text: MENU_TEXT });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.draft.status, 'pending_review');
  assert.equal(created.body.draft.categories.length, 2);
  assert.equal(created.body.draft.categories[0].items.length, 2);

  // المنيو الحي زي ما هو
  const after = (await manager.get(`/api/s/${A.slug}/menu-admin`)).body.categories;
  assert.equal(after.length, before.length);

  // المسودة متسجّلة كـ pending_review في الداتابيز
  const rows = (await withTenant(A.id, (c) => c.query(
    "SELECT status FROM app.menu_import_drafts WHERE id = $1", [created.body.draft.id]))).rows;
  assert.equal(rows[0].status, 'pending_review');
});

test('المدير يعدّل المسودة قبل الاعتماد، والاعتماد بينزّل المنيو', async () => {
  const manager = await staffLogin(A, 'import-manager', MANAGER_PASS);
  const created = await manager.post(`/api/s/${A.slug}/menu-imports`, { text: MENU_TEXT });
  const draftId = created.body.draft.id;

  const edited = await manager.patch(`/api/s/${A.slug}/menu-imports/${draftId}`, {
    categories: [{
      name: 'مقبلات معدّل',
      items: [
        { name: 'سلطة فواكه', description: 'طازجة', price_piasters: 5000 },
        { name: 'صنف مش موجود', description: '', price_piasters: 1000 },
      ],
    }],
  });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.equal(edited.body.draft.categories.length, 1);
  assert.equal(edited.body.draft.categories[0].name, 'مقبلات معدّل');

  const approved = await manager.post(`/api/s/${A.slug}/menu-imports/${draftId}/approve`, {});
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.equal(approved.body.created.items, 2);

  const menu = (await manager.get(`/api/s/${A.slug}/menu-admin`)).body.categories;
  const cat = menu.find((c) => c.name === 'مقبلات معدّل');
  assert.ok(cat, 'القسم اتضاف');
  assert.equal(cat.items.length, 2);
  assert.equal(cat.items.find((i) => i.name === 'سلطة فواكه').price_piasters, 5000);

  // الاعتماد التاني مرفوض
  const again = await manager.post(`/api/s/${A.slug}/menu-imports/${draftId}/approve`, {});
  assert.equal(again.status, 409);
});

test('بنفس الاسم بيتحدّث بدل ما يتكرّر، والمسودة المرفوضة ما بتنزلش', async () => {
  const manager = await staffLogin(A, 'import-manager', MANAGER_PASS);
  const created = await manager.post(`/api/s/${A.slug}/menu-imports`, { text: MENU_TEXT });
  const draftId = created.body.draft.id;

  const discarded = await manager.del(`/api/s/${A.slug}/menu-imports/${draftId}`);
  assert.equal(discarded.status, 200);
  const rows = (await withTenant(A.id, (c) => c.query('SELECT status FROM app.menu_import_drafts WHERE id = $1', [draftId]))).rows;
  assert.equal(rows[0].status, 'discarded');

  // الاستيراد التاني بنفس القسم والصنف: القسم موجود والصنف بيتحدّث
  const second = await manager.post(`/api/s/${A.slug}/menu-imports`, { text: MENU_TEXT });
  const before = (await manager.get(`/api/s/${A.slug}/menu-admin`)).body.categories;
  const approved = await manager.post(`/api/s/${A.slug}/menu-imports/${second.body.draft.id}/approve`, {});
  assert.equal(approved.status, 200);
  const after = (await manager.get(`/api/s/${A.slug}/menu-admin`)).body.categories;

  const beforeCat = before.find((c) => c.name === 'مقبلات');
  const afterCat = after.find((c) => c.name === 'مقبلات');
  if (beforeCat) {
    assert.equal(afterCat.items.length, beforeCat.items.length, 'مفيش تكرار في نفس القسم');
    assert.equal(afterCat.items.find((i) => i.name === 'سلطة فواكه').price_piasters, 4500);
  } else {
    assert.equal(afterCat.items.length, 2);
  }
  // عدد الأقسام ما زادش بالتكرار
  assert.equal(after.filter((c) => c.name === 'مقبلات').length, 1);
});

test('الكاشير ميقدرش يستورد، ومطعم تاني ميقدرش يشوف مسودة غيره', async () => {
  const cashier = await staffLogin(A, 'cashier', A.cashierPin);
  const anon = browser();
  const other = await staffLogin(B, 'import-manager', MANAGER_PASS);

  assert.equal((await cashier.post(`/api/s/${A.slug}/menu-imports`, { text: MENU_TEXT })).status, 403);
  assert.equal((await anon.post(`/api/s/${A.slug}/menu-imports`, { text: MENU_TEXT })).status, 401);

  const managerA = await staffLogin(A, 'import-manager', MANAGER_PASS);
  const created = await managerA.post(`/api/s/${A.slug}/menu-imports`, { text: MENU_TEXT });
  const draftId = created.body.draft.id;

  // مطعم تاني: المسودة مش موجودة عنده
  assert.equal((await other.get(`/api/s/${B.slug}/menu-imports`)).body.drafts.length, 0);
  assert.equal((await other.post(`/api/s/${B.slug}/menu-imports/${draftId}/approve`, {})).status, 404);
  assert.equal((await other.del(`/api/s/${B.slug}/menu-imports/${draftId}`)).status, 404);
});

test('مدخلات فاضية أو صورة مش مسموحة بترفض', async () => {
  const manager = await staffLogin(A, 'import-manager', MANAGER_PASS);
  assert.equal((await manager.post(`/api/s/${A.slug}/menu-imports`, {})).status, 422);
  assert.equal((await manager.post(`/api/s/${A.slug}/menu-imports`, { text: '   ' })).status, 422);
  assert.equal((await manager.post(`/api/s/${A.slug}/menu-imports`, {
    image: { mime: 'application/x-msdownload', data: 'AAAA' },
  })).status, 422);
  assert.equal((await manager.post(`/api/s/${A.slug}/menu-imports`, {
    image: { mime: 'image/png', data: '' },
  })).status, 422);
  // صورة أكبر من الحد المسموح (base64) بترفض
  assert.equal((await manager.post(`/api/s/${A.slug}/menu-imports`, {
    image: { mime: 'image/png', data: 'A'.repeat(6 * 1024 * 1024) },
  })).status, 413);
});
