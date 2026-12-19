// لوح��ة المنصة: الصفحة الجديدة لازم تكون سليمة ومتوافقة مع الراوتر.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const adminHtml = read('public/admin.html');
const adminJs = adminHtml.match(/<script>([\s\S]*?)<\/script>/)[1];
const platformLib = read('lib/platform.mjs');
const router = read('lib/router.mjs');

test('صفحة الأدمن سكريبت سليم', () => {
  new vm.Script(adminJs);
});

test('إنشاء عميل يدوي للأدمن عبر دعوة لا عبر كلمة مرور مؤقتة', () => {
  assert.match(adminHtml, /manualProvisionBtn/);
  assert.match(adminHtml, /\/clients\/manual/);
  assert.match(adminHtml, /نسخ رابط الدعوة/);
  assert.match(adminHtml, /صلاحية رابط الدعوة/);
  assert.doesNotMatch(adminHtml, /manager_password|cashier_pin|kitchen_pin|temporary_password|credentials\.manager/);
  assert.match(adminHtml, /حسابات العملاء/);
});

test('كل مسار بيتطلبه في الصفحة موجود في الراوتر', () => {
  // مسارات الراوتر: كل نص starting with /api/p
  const routes = [...router.matchAll(/['`](\/api\/p[^'`]*)['`]/g)]
    .map((m) => m[1])
    .map((r) => r.replace(/\$\{ID\}/g, 'x'));
  const norm = (p) => p.replace(/\?.*$/, '').replace(/\/$/, '').replace(/\/clients\/[^/]+\/subscription$/, '/clients/x/subscription');
  // المسارات اللي الصفحة محتاجة فعلاً (مع الأجزاء الثابتة اللي بتدور عليها في الكود)
  const needed = [
    ['/api/p/login', ['/login']],
    ['/api/p/logout', ['/logout']],
    ['/api/p/me', ['/me']],
    ['/api/p/secret', ['/secret']],
    ['/api/p/clients', ['/clients']],
    ['/api/p/incomplete-signups', ['/incomplete-signups']],
    ['/api/p/clients/x/subscription', ['/clients/', '/subscription']],
    ['/api/p/clients/x', ['/clients/']],
    ['/api/p/billing/summary', ['/billing/summary']],
    ['/api/p/billing/settings', ['/billing/settings']],
    ['/api/p/billing/clients/x', ['/billing/clients/']],
    ['/api/p/billing/clients/x/invoices', ['/invoices']],
    ['/api/p/billing/payments', ['/billing/payments']],
  ];
  for (const [route, frags] of needed) {
    assert.ok(routes.some((r) => norm(r) === route), `الراوتر ناقص ${route}`);
    for (const f of frags) {
      assert.ok(adminJs.includes(f), `الصفحة مش بتستدعي ${f} (لـ ${route})`);
    }
  }
});

test('الأزرار اللي بتتنفّذ موجودة فعلاً في الواجهة', () => {
  for (const id of ['#q', '#chips', '#clients', '#more', '#loadAll', '#signIn', '#username', '#password',
    '#refresh', '#accountBtn', '#sheet', '#sheetCancel', '#sheetOk', '#backdrop', '#toast']) {
    assert.ok(adminHtml.includes(id.slice(1)) || adminJs.includes(id.slice(1)), `العنصر ${id} ناقص`);
  }
});

test('دفاتر التحصيل موجودة: تراكمي، جزئي، وسعر التجديد يُثبت وقت العملية', () => {
  const migration=read('db/migrations/0037_platform_billing.sql');
  assert.match(adminHtml,/الاشتراكات والتحصيل مدى الحياة/);
  assert.match(adminHtml,/تسجيل دفعة/);
  assert.match(adminHtml,/إضافة مستحق يدوي/);
  assert.match(adminHtml,/class="client-row"/);
  assert.match(adminHtml,/data-client=/);
  assert.match(migration,/CREATE TABLE app\.platform_billing_invoices/);
  assert.match(migration,/CREATE TABLE app\.platform_billing_payments/);
  assert.match(migration,/AFTER INSERT ON app\.platform_subscription_audit/);
  assert.match(migration,/outstanding_piasters/);
  assert.match(migration,/request_id uuid NOT NULL UNIQUE/);
  assert.match(migration,/ENABLE ROW LEVEL SECURITY/);
  const deletion=read('db/migrations/0038_platform_client_delete.sql');
  assert.match(deletion,/CREATE FUNCTION app\.platform_delete_client/);
  assert.match(deletion,/ON DELETE SET NULL/);
  assert.match(deletion,/client_permanent_delete/);
  assert.match(router,/DELETE/);
  assert.match(adminHtml,/data-delete-client/);
  assert.match(adminHtml,/confirm_slug/);
});

test('الإجراءات المسموح بها مطابقة للـ API', () => {
  const allowed = new Set(['renew_3_months', 'renew_12_months', 'add_days', 'suspend', 'reactivate']);
  // كل procedure في الصفحة (في القالب وفي مصفوفة التسميات)
  const labelsBlock = adminJs.match(/const labels=\{([^}]*)\}/)[1];
  const used = new Set([
    ...[...adminJs.matchAll(/data-action="([a-z_0-9]+)"/g)].map((m) => m[1]),
    ...[...labelsBlock.matchAll(/([a-z_0-9]+):'/g)].map((m) => m[1]),
  ]);
  assert.ok(used.size >= 4, `لقينا ${used.size} إجراء`);
  for (const a of used) assert.ok(allowed.has(a), `إجراء غير معروف: ${a}`);
  // الخادم لازم يقبل نفس الإجراءات
  assert.match(read('lib/subscription-action.mjs'), /allowed=new Set\(\['renew_3_months','renew_12_months','add_days','suspend','reactivate'\]\)/);
  // والصفحة بتقدّم كلهم للمستخدم
  for (const label of ['تجديد 3 شهور', 'تجديد سنة', '+ أيام', 'إيقاف', 'إعادة التشغيل']) {
    assert.ok(adminHtml.includes(label), `الزر «${label}» ناقص`);
  }
});

test('الصفحة مفيش فيها أرقام عربية مكتوبة', () => {
  const cleaned = adminHtml.replace(/\[(?:٠-٩|۰-۹)\]/g, '');
  assert.equal(cleaned.match(/[٠-٩۰-۹]+/g), null);
});

test('العملة في لوحة المنصة أرقام لاتينية (عبر en-US)', () => {
  assert.match(adminJs, /toLocaleString\('en-US'\)/);
});

test('الصفحة موبايل-فرست: مفيش عرض ثابت بيقص المحتوى', () => {
  assert.match(adminHtml, /@media\(min-width:760px\)/);
  assert.match(adminHtml, /viewport-fit=cover/);
  assert.match(adminHtml, /safe-area-inset-bottom/);
  // الورقة السفلية على الموبايل، ونافذة في النص على الديسكتوب
  assert.match(adminHtml, /\.sheet\{position:fixed/);
  assert.match(adminHtml, /\.sheet\.on\{transform:translateY\(0\)/);
});

test('كلمة المرور بتتغيّر من غير ما الـ hash يطلع في الرد', () => {
  assert.match(platformLib, /export async function changeSecret/);
  assert.match(platformLib, /wrong_current_secret/);
  assert.match(platformLib, /validPlatformSecret/);
  // مفيش سر بيرجع في رد الـ /me
  const me = platformLib.match(/export async function me[\s\S]*?\n}/)[0];
  assert.doesNotMatch(me, /secret_hash/);
});

test('تسجيل الخروج بيمسح الكوكي', () => {
  assert.match(platformLib, /clearCookie\('lz_admin'/);
  assert.match(router, /\/api\/p\/logout/);
});
