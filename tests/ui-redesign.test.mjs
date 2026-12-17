// إعادة تصميم لوحة المدير ومنيو العميل: هوية المطعم، الفترة، الشبكة، وخطوات الطلب.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM, VirtualConsole } from 'jsdom';

const wait = () => new Promise(r => setTimeout(r, 15));
async function until(fn) { for (let i = 0; i < 80; i++) { if (fn()) return; await wait(); } throw Error('page did not render'); }
const managerHtml = await readFile(new URL('../public/manager.html', import.meta.url), 'utf8');
const menuHtml = await readFile(new URL('../public/t.html', import.meta.url), 'utf8');

async function managerPage(overrides = {}) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push(e.message));
  const dom = new JSDOM(managerHtml, {
    url: 'https://lahza.test/m/demo', runScripts: 'dangerously', virtualConsole: vc,
    beforeParse(w) {
      const reply = (url) => {
        if (url.endsWith('/me')) return { staff: { role: 'manager', display_name: overrides.name ?? 'مدير' }, restaurant: { name: 'مطعم', color_primary: '#112233', color_accent: '#334455', ...(overrides.restaurant || {}) } };
        if (url.endsWith('/settings')) return { settings: { name: 'مطعم', business_type: 'cafe', color_primary: '#112233', color_accent: '#334455', table_ordering: true, counter_ordering: true, pay_cash: true, tax_bps: 0, service_bps: 0, loyalty_visits: 5, loyalty_day_starts_hour: 0, instagram_url: '' } };
        if (url.endsWith('/subscription-notice')) return { notice: null };
        if (url.includes('/dashboard-orders')) return { orders: [], has_more: false, next_offset: null };
        if (url.includes('/dashboard')) return { summary: { collected_piasters: 0, receipts_today: 0, orders_today: 0, cancelled_today: 0, open_tables: 0 }, slowest: null };
        return {};
      };
      w.fetch = async (url) => ({ ok: true, status: 200, json: async () => reply(String(url)) });
      w.IntersectionObserver = class { observe() {} disconnect() {} };
      w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    },
  });
  return { dom, w: dom.window, d: dom.window.document, errors };
}

const menuItem = (over = {}) => ({
  id: 'i1', name: 'شاي', name_en: '', description: 'شاي أسود', image_path: null,
  price_piasters: 2500, is_available: true, is_featured: false, ...over,
  option_groups: over.option_groups ?? [],
});

async function menuPage(data) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push(e.message));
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

// ─────────────────────────── لوحة المدير: هوية المطعم

test('الهيدر بيعرض لوجو المطعم (أو أول حرف) بدل علامة الصح', async () => {
  const { dom, d, errors } = await managerPage({ restaurant: { logo_path: 'https://cdn.test/logo.png' } });
  try {
    await until(() => !d.querySelector('#app').hidden);
    const avatar = d.querySelector('#whoAvatar');
    assert.ok(avatar.querySelector('img'), 'لازم يعرض اللوجو اللي رفعه المطعم');
    assert.equal(avatar.querySelector('img').getAttribute('src'), 'https://cdn.test/logo.png');
    assert.equal(d.querySelector('.whoTick'), null, 'علامة الصح اتشالت');
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('من غير لوجو، الهيدر بيعرض أول حرف من اسم المطعم', async () => {
  const { dom, d } = await managerPage();
  try {
    await until(() => !d.querySelector('#app').hidden);
    const mono = d.querySelector('#whoAvatar .mono');
    assert.ok(mono, 'لازم يكون فيه حرف بديل');
    assert.equal(mono.textContent, 'م');
  } finally { dom.window.close(); }
});

test('كلمة "مدير" مش بتظهر في الهيدر — الاسم بس', async () => {
  const { dom, d } = await managerPage({ name: 'مدير' });
  try {
    await until(() => !d.querySelector('#app').hidden);
    assert.equal(d.querySelector('#who').textContent, '', 'الاسم الافتراضي (مدير) مش بيتعرض');
    assert.equal(d.querySelector('#who').hidden, true);
  } finally { dom.window.close(); }
});

test('اسم المدير الحقيقي بيتعرض في الهيدر — اسم واحد بس', async () => {
  const { dom, d } = await managerPage({ name: 'محمد علي' });
  try {
    await until(() => !d.querySelector('#app').hidden);
    assert.equal(d.querySelector('#who').textContent, 'محمد', 'اسم واحد بس من الاسم الكامل');
    assert.equal(d.querySelector('#who').hidden, false);
  } finally { dom.window.close(); }
});

test('الترحيب بيقول "أهلاً يا محمد" + إيموجي احتفال', async () => {
  const { dom, d } = await managerPage({ name: 'محمد علي' });
  try {
    await until(() => !d.querySelector('#app').hidden);
    assert.equal(d.querySelector('#welcomeTitle').textContent, 'أهلاً يا محمد');
    assert.equal(d.querySelector('.welcomeEmoji').textContent, '🎉');
  } finally { dom.window.close(); }
});

test('اسم المطعم في الهيدر، مش اسم المدير', async () => {
  const { dom, d } = await managerPage({ name: 'محمد علي' });
  try {
    await until(() => !d.querySelector('#app').hidden);
    assert.equal(d.querySelector('#rn').textContent, 'مطعم');
  } finally { dom.window.close(); }
});

// ─────────────────────────── لوحة المدير: الفترة

test('شريط الفترة: اختيارين بس — الشهر الحالي وفترة محددة', async () => {
  const { dom, d } = await managerPage();
  try {
    await until(() => !d.querySelector('#app').hidden);
    [...d.querySelectorAll('#tabs button')].find(b => b.textContent.includes('الملخص')).click();
    await until(() => d.querySelector('[data-period]'));
    const chips = [...d.querySelectorAll('[data-period]')];
    assert.equal(chips.length, 2, 'اختيارين بس');
    assert.match(chips[0].textContent, /الشهر الحالي/);
    assert.match(chips[1].textContent, /فترة محددة/);
    assert.equal(d.querySelector('#periodPrev'), null, 'أسهم الشريط اتشالت');
  } finally { dom.window.close(); }
});

test('"فترة محددة" بتظهر التواريخ واختصارات الأيام', async () => {
  const { dom, d, w } = await managerPage();
  try {
    await until(() => !d.querySelector('#app').hidden);
    [...d.querySelectorAll('#tabs button')].find(b => b.textContent.includes('الملخص')).click();
    await until(() => d.querySelector('[data-period]'));
    d.querySelector('[data-period="custom"]').click();
    await until(() => !d.querySelector('#dashDates').hidden);
    const quick = [...d.querySelectorAll('.quickDay')].map(b => b.dataset.days);
    assert.deepEqual(quick, ['1', '2', '3', '7', '30'], 'اختصارات: النهاردة/يومين/٣ أيام/أسبوع/شهر');
    assert.ok(d.querySelector('#dashFrom') && d.querySelector('#dashTo'), 'لازم يكون فيه تاريخ بداية ونهاية');
  } finally { dom.window.close(); }
});

test('اختصار "يومين" بيحطّ من تاريخ قبل النهاردة لحد النهاردة', async () => {
  const { dom, d } = await managerPage();
  try {
    await until(() => !d.querySelector('#app').hidden);
    [...d.querySelectorAll('#tabs button')].find(b => b.textContent.includes('الملخص')).click();
    await until(() => d.querySelector('.quickDay'));
    d.querySelector('.quickDay[data-days="2"]').click();
    await until(() => { const el = d.querySelector('#dashFrom'); return !!(el && el.value && d.querySelector('#dashTo').value); });
    const from = d.querySelector('#dashFrom').value, to = d.querySelector('#dashTo').value;
    const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
    assert.equal(days, 2);
  } finally { dom.window.close(); }
});

test('زر تصدير Excel لونه أخضر', async () => {
  assert.match(managerHtml, /\.report-ui \.actions \.btn\.ok\{[^}]*var\(--excel\)/, 'الزر أخضر زي إكسل');
  assert.match(managerHtml, /--excel:#217346/, 'لون إكسل الرسمي');
});

// ─────────────────────────── منيو العميل: الشبكة والخطوات

test('المنيو: الأصناف في عمودين', async () => {
  assert.match(menuHtml, /\.menuList\{[^}]*display:grid[^}]*grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/, 'شبكة عمودين');
  const { dom, d } = await menuPage(MENU_DATA);
  try {
    await until(() => d.querySelector('.menuList .item'));
    assert.ok(d.querySelector('.menuList'), 'قائمة الأصناف موجودة');
  } finally { dom.window.close(); }
});

test('المنيو: كارت الصنف فيه اسم وسعر وزر إضافة', async () => {
  const { dom, d } = await menuPage(MENU_DATA);
  try {
    await until(() => d.querySelector('.menuList .item'));
    const item = d.querySelector('.item');
    assert.ok(item.querySelector('b').textContent.includes('شاي'));
    assert.ok(item.querySelector('.price'));
    assert.ok(item.querySelector('.addBtn'));
  } finally { dom.window.close(); }
});

test('المنيو: الضغط على الصنف بيفتح ورقة بخطوات (تفاصيل → إضافات → تأكيد)', async () => {
  const withOptions = { ...MENU_DATA, menu: [{ id: 'c1', name: 'مشروبات', items: [menuItem({ option_groups: [{ id: 'g1', name: 'الحجم', min_select: 1, max_select: 1, options: [{ id: 'o1', name: 'صغير', is_available: true, price_delta_piasters: 0 }] }] })] }] };
  const { dom, d, errors } = await menuPage(withOptions);
  try {
    await until(() => d.querySelector('.menuList .item'));
    d.querySelector('.item').click();
    await until(() => d.querySelector('.stepper .step'));
    const steps = [...d.querySelectorAll('.stepper .step')];
    assert.equal(steps.length, 3, '٣ خطوات: تفاصيل، إضافات، تأكيد');
    assert.ok(d.querySelector('.sheetHero'), 'خطوة التفاصيل فيها الصورة والوصف والسعر');
    assert.ok(d.querySelector('#stepNext'), 'لازم فيه زرار التالي');

    d.querySelector('#stepNext').click();
    await until(() => d.querySelector('#sheetBody fieldset'));
    assert.ok(d.querySelector('#sheetBody fieldset legend').textContent.includes('الحجم'));
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('المنيو: مجموعة مطلوبة بتمنع المتابعة قبل الاختيار', async () => {
  const withOptions = { ...MENU_DATA, menu: [{ id: 'c1', name: 'مشروبات', items: [menuItem({ option_groups: [{ id: 'g1', name: 'الحجم', min_select: 1, max_select: 1, options: [{ id: 'o1', name: 'صغير', is_available: true, price_delta_piasters: 0 }] }] })] }] };
  const { dom, d } = await menuPage(withOptions);
  try {
    await until(() => d.querySelector('.menuList .item'));
    d.querySelector('.item').click();
    await until(() => d.querySelector('#stepNext'));
    d.querySelector('#stepNext').click();
    await until(() => d.querySelector('#sheetBody fieldset'));
    d.querySelector('#stepNext').click();
    await wait();
    assert.match(d.querySelector('#optE').textContent, /الحجم/, 'لازم يقولّه يختار من مجموعة مطلوبة');
    assert.ok(d.querySelector('#sheetBody fieldset'), 'يفضل في خطوة الإضافات');
  } finally { dom.window.close(); }
});

test('المنيو: الضغط على (+) بيفتح نفس ورقة الخطوات — مفيش طلب من غير ما يشوف التفاصيل', async () => {
  const { dom, d } = await menuPage(MENU_DATA);
  try {
    await until(() => d.querySelector('.addBtn'));
    d.querySelector('.addBtn').click();
    await until(() => d.querySelector('.stepper .step'));
    assert.ok(d.querySelector('.sheetHero'), 'زر (+) بيفتح ورقة التفاصيل');
    assert.ok(d.querySelector('#bar').style.display !== 'flex', 'الصنف ميتزودش في السلة لوحده');
  } finally { dom.window.close(); }
});

test('الفوتر بيتعرض دايمًا، ومعاه روابط السوشيال', async () => {
  const withSocial = { ...MENU_DATA, restaurant: { ...MENU_DATA.restaurant, instagram_url: 'https://instagram.com/test' } };
  const { dom, d } = await menuPage(withSocial);
  try {
    await until(() => d.querySelector('#foot .footCard'));
    assert.ok(d.querySelector('#foot .footCard'), 'كارت الفوتر موجود');
    assert.ok(d.querySelector('#foot .social-link'), 'رابط السوشيال موجود');
  } finally { dom.window.close(); }
});
