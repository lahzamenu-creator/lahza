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

test('الترحيب بيقول "أهلاً يا محمد" — من غير إيموجي', async () => {
  const { dom, d } = await managerPage({ name: 'محمد علي' });
  try {
    await until(() => !d.querySelector('#app').hidden);
    assert.equal(d.querySelector('#welcomeTitle').textContent, 'أهلاً يا محمد');
    assert.equal(d.querySelector('.welcomeEmoji'), null, 'مفيش إيموجي ترحيب');
  } finally { dom.window.close(); }
});

test('لوحة المدير: مفيش إيموجي ولا رموز متولّدة', async () => {
  const { dom, d } = await managerPage({ name: 'محمد علي' });
  try {
    await until(() => !d.querySelector('#app').hidden);
    const emoji = /[\u2600-\u27BF\uFE0F\u{1F300}-\u{1FAFF}]/u;
    const text = d.body.innerText || '';
    assert.equal(emoji.test(text), false, 'مفيش إيموجي ظاهر في لوحة المدير');
    assert.equal(/[\u{1F300}-\u{1FAFF}]/u.test(managerHtml), false, 'مفيش إيموجي في كود لوحة المدير');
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

// ─────────────────────────── منيو العميل: الشريط المتحرك والإضافات المباشرة

test('المنيو: الأصناف مكدّسة تحت عنوان القسم (مش شريط متحرك)', async () => {
  const twoCats = { ...MENU_DATA, menu: [
    { id: 'c1', name: 'مشروبات', items: [menuItem({ id: 'i1', name: 'شاي' })] },
    { id: 'c2', name: 'حلويات', items: [menuItem({ id: 'i2', name: 'كيك' })] },
  ] };
  const { dom, d } = await menuPage(twoCats);
  try {
    await until(() => d.querySelector('#menu .item'));
    assert.ok(d.querySelector('#menu .itemList'), 'الأصناف في قائمة مكدّسة');
    assert.equal(d.querySelector('#menu .strip'), null, 'مفيش شريط أصناف متحرك');
    assert.equal(d.querySelector('#menu .stripTrack'), null, 'مفيش مسار شريط أصناف');
    const names = () => [...new Set([...d.querySelectorAll('#menu .itemList .item')].map((x) => x.querySelector('b').textContent))];
    assert.deepEqual(names(), ['شاي'], 'الظاهر أصناف القسم الأول بس');
    [...d.querySelectorAll('#catGrid .catChip')].find((b) => b.textContent.includes('حلويات')).click();
    await until(() => [...d.querySelectorAll('#menu .itemList .item')].some((x) => x.querySelector('b').textContent.includes('كيك')));
    assert.deepEqual(names(), ['كيك'], 'بعد اختيار القسم التاني ظهرت أصنافه وبس');
  } finally { dom.window.close(); }
});

test('المنيو: كارت الصنف فيه اسم وسعر وزر إضافة', async () => {
  const { dom, d } = await menuPage(MENU_DATA);
  try {
    await until(() => d.querySelector('#menu .item'));
    const item = d.querySelector('#menu .item');
    assert.ok(item.querySelector('b').textContent.includes('شاي'));
    assert.ok(item.querySelector('.price'));
    assert.ok(item.querySelector('.addBtn'));
  } finally { dom.window.close(); }
});

test('المنيو: كارت الصنف من غير صورة افتراضية — الصورة بس لو المدير رفعها', async () => {
  const { dom, d } = await menuPage(MENU_DATA);
  try {
    await until(() => d.querySelector('#menu .item'));
    assert.equal(d.querySelector('#menu .item img'), null, 'من غير صورة تلقائية');
    assert.equal(d.querySelector('#menu .item .itemMedia'), null, 'من غير إطار صورة');
    const withImage = { ...MENU_DATA, menu: [{ id: 'c1', name: 'مشروبات', items: [menuItem({ image_path: 'https://cdn.test/x.png' })] }] };
    const second = await menuPage(withImage);
    try {
      await until(() => second.d.querySelector('#menu .item img'));
      assert.equal(second.d.querySelector('#menu .item img').getAttribute('src'), 'https://cdn.test/x.png');
    } finally { second.dom.window.close(); }
  } finally { dom.window.close(); }
});

test('المنيو: الضغط على الصنف بيفتح الإضافات على طول (من غير خطوات)', async () => {
  const withOptions = { ...MENU_DATA, menu: [{ id: 'c1', name: 'مشروبات', items: [menuItem({ option_groups: [{ id: 'g1', name: 'الحجم', min_select: 1, max_select: 1, options: [{ id: 'o1', name: 'صغير', is_available: true, price_delta_piasters: 0 }] }] })] }] };
  const { dom, d, errors } = await menuPage(withOptions);
  try {
    await until(() => d.querySelector('#menu .item'));
    d.querySelector('#menu .item').click();
    await until(() => d.querySelector('#sheetBody fieldset'));
    assert.equal(d.querySelector('.stepper'), null, 'مفيش خطوات');
    assert.equal(d.querySelector('#stepNext'), null, 'مفيش زرار «التالي»');
    assert.equal(d.querySelector('#stepBack'), null, 'مفيش زرار «رجوع»');
    assert.ok(d.querySelector('#sheetBody fieldset legend').textContent.includes('الحجم'), 'الإضافات ظاهرة على طول');
    assert.ok(d.querySelector('#itemTotal'), 'في الإجمالي');
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('المنيو: زرار الإضافة بيظهر بس لما الاختيارات المطلوبة تتعمل', async () => {
  const withOptions = { ...MENU_DATA, menu: [{ id: 'c1', name: 'مشروبات', items: [menuItem({ option_groups: [{ id: 'g1', name: 'الحجم', min_select: 1, max_select: 1, options: [{ id: 'o1', name: 'صغير', is_available: true, price_delta_piasters: 0 }] }] })] }] };
  const { dom, d } = await menuPage(withOptions);
  try {
    await until(() => d.querySelector('#menu .item'));
    d.querySelector('#menu .item').click();
    await until(() => d.querySelector('#itemSend'));
    const send = d.querySelector('#itemSend');
    assert.equal(send.hidden, true, 'الزرار مخفي قبل الاختيار');
    assert.match(d.querySelector('#optE').textContent, /الحجم/, 'لازم يقولّه يختار من مجموعة مطلوبة');
    d.querySelector('#sheetBody fieldset input').checked = true;
    d.querySelector('#sheetBody fieldset input').dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await until(() => d.querySelector('#itemSend').hidden === false);
    assert.equal(d.querySelector('#itemSend').hidden, false, 'الزرار ظهر بعد الاختيار');
  } finally { dom.window.close(); }
});

test('المنيو: الضغط على (+) بيفتح نفس ورقة الإضافات — مفيش طلب من غير ما تشوف التفاصيل', async () => {
  const { dom, d } = await menuPage(MENU_DATA);
  try {
    await until(() => d.querySelector('.addBtn'));
    d.querySelector('.addBtn').click();
    await until(() => d.querySelector('#itemSend'));
    assert.ok(d.querySelector('#itemSend'), 'زر (+) بيفتح ورقة الإضافات');
    assert.ok(d.querySelector('#bar').style.display !== 'flex', 'الصنف ميتزودش في السلة لوحده');
  } finally { dom.window.close(); }
});

test('المنيو: الأقسام كلام فوق المنيو — من غير إيموجي ومن غير حركة تلقائية', async () => {
  const cats = Array.from({ length: 8 }, (_, i) => ({
    id: 'c' + i, name: 'قسم' + i, items: [menuItem({ id: 'i' + i, name: 'صنف' + i })],
  }));
  const { dom, d } = await menuPage({ ...MENU_DATA, menu: cats });
  try {
    await until(() => d.querySelector('#catGrid .catChip'));
    const grid = d.querySelector('#catGrid');
    // كلام بس: مفيش إيموجي ولا صور في شريط الأقسام
    assert.equal(grid.querySelectorAll('.catChip').length, 8, 'كل قسم له كلمة');
    assert.equal(grid.querySelector('.catChip .ce'), null, 'مفيش إيموجي في الأقسام');
    assert.equal(grid.querySelector('img'), null, 'مفيش صور في شريط الأقسام');
    assert.equal(d.querySelector('#catGrid .catClone'), null, 'مفيش تكرار للحر��ة');
    assert.notEqual(grid.dataset.auto, '1', 'الشريط ما يتحركش لوحده — السحب بس');
    const before = Number(grid.dataset.offset || 0);
    await new Promise((r) => setTimeout(r, 220));
    assert.equal(Number(grid.dataset.offset || 0), before, 'مفيش حركة تلقائية');
    // القسم المختار بيتكتب ككلام: من غير مربع ولا عدد الأصناف
    assert.ok(d.querySelector('#menu .catTitle'), 'عنوان القسم كلام');
    assert.match(d.querySelector('#menu .catTitle').textContent, /قسم0/, 'اسم القسم مكتوب');
    assert.equal(d.querySelector('#menu .catBanner'), null, 'من غير صورة مفيش مربع');
    assert.equal(d.querySelector('#menu .cnt'), null, 'مفيش عدد الأصناف');
    // الأصناف مكدّسة (مش شريط متحرك)
    assert.equal(d.querySelector('#menu .strip'), null, 'الأصناف مش في شريط متحرك');
    assert.ok(d.querySelector('#menu .itemList .item'), 'الأصناف مكدّسة تحت العنوان');
  } finally { dom.window.close(); }
});

test('المنيو: مربع اللوجو لون واحد فاتح (مش أبيض) ومن غير حرف ملوّن', () => {
  const logo = menuHtml.match(/\.brandLogo\{([^}]*)\}/);
  assert.ok(logo, 'لازم فيه ستايل مربع اللوجو');
  assert.doesNotMatch(logo[1], /background:#fff/, 'المربع مش أبيض');
  assert.doesNotMatch(logo[1], /linear-gradient/, 'المربع لون واحد مش تدرّج');
  assert.match(logo[1], /background:var\(--tile\)/, 'المربع بلون واحد (أخضر فاتح) من متغير واحد');
  assert.equal(menuHtml.match(/\.brandLogo \.ph\{/g), null, 'مفيش حرف بديل بلون تاني');
  // المتغير نفسه أخضر فاتح
  const tile = menuHtml.match(/--tile:(#[0-9A-Fa-f]{6})/);
  assert.ok(tile, 'لازم فيه متغير لون اللوجو');
  const n = parseInt(tile[1].slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  assert.ok(g > r + 6 && g > b, `لون اللوجو لازم يكون أخضر فاتح (${tile[1]})`);
  assert.ok(r > 200 && g > 225, `لون اللوجو لازم يكون فاتح (${tile[1]})`);
});

test('المنيو: مفيش إيموجي ولا زخارف متولّدة أوتوماتيكًا في الصفحة', () => {
  const emoji = /[\u2600-\u27BF\uFE0F\u{1F300}-\u{1FAFF}]/u;
  const html = menuHtml.replace(/<\/script>/gi, '</scr' + 'ipt>');
  const hits = html.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => emoji.test(l));
  assert.deepEqual(hits, [], 'مفيش إيموجي في منيو العميل');
  assert.equal(menuHtml.includes('DECO_SVG'), false, 'مفيش زخارف SVG متولّدة جنب اللوجو');
  assert.equal(/class="deco/.test(menuHtml), false, 'مفيش زخارف deco');
  assert.equal(/class="hiIco"/.test(menuHtml), false, 'مفيش أيقونة ترحيب متولّدة');
  assert.equal(/footIco/.test(menuHtml), false, 'مفيش أيقونة فوتر متولّدة');
});

test('المنيو: الطباعة اتغيّرت لخط حديث خفيف', () => {
  assert.match(menuHtml, /family=Tajawal/, 'خط العناوين Tajawal');
  assert.match(menuHtml, /family=IBM\+Plex\+Sans\+Arabic/, 'خط النص IBM Plex Sans Arabic');
  assert.equal(menuHtml.includes('El+Messiri'), false, 'الخط القديم اتشال');
  assert.equal(menuHtml.includes('Readex+Pro'), false, 'الخط القديم اتشال');
});

test('المنيو: مفيش أسطح بيضاء stark — كله أخضر', () => {
  // أسطح معتمة بيضاء ممنوعة (الباقي زجاج شفاف على خلفيات غامقة)
  const solid = /background:\s*(#fff\b|#ffffff\b|white\b)/i;
  const bad = menuHtml.split('\n').map((l, i) => [i + 1, l.trim()]).filter(([, l]) => solid.test(l));
  assert.deepEqual(bad, [], 'مفيش خلفية بيضاء معتمة');
  // مفيش طبقة بيضاء شبه معتمة (فوق .5) على أي عنصر
  const milky = /background:[^;]*rgba\(255,\s*255,\s*255,\s*\.(?:[6-9])\d*\)/i;
  const milkyLines = menuHtml.split('\n').map((l, i) => [i + 1, l.trim()]).filter(([, l]) => milky.test(l));
  assert.deepEqual(milkyLines, [], 'مفيش طبقة بيضاء شبه معتمة');
  assert.match(menuHtml, /--card:#EAF6F0/, 'الكارت أخضر فاتح');
  assert.match(menuHtml, /--bg:#D9EDE2/, 'الخلفية خضراء');
  assert.match(menuHtml, /--tile:#E4F3EA/, 'مربع اللوجو أخضر فاتح');
});

test('المنيو: سلة واحدة بس في الشريط العايم — «طلباتك» جوه ورقة الطلب', async () => {
  const { dom, d } = await menuPage(MENU_DATA);
  try {
    await until(() => d.querySelector('#menu .item'));
    const bar = d.querySelector('#floatBar');
    const bagButtons = [...bar.querySelectorAll('button')].filter((b) => b.querySelector('svg'));
    assert.equal(bagButtons.length, 1, 'في سلة واحدة بس');
    assert.ok(bagButtons[0].id === 'fbOrder', 'السلة هي طلبك');
    assert.equal(d.querySelector('#fbOrders'), null, 'مفيش زرار سلّة تاني');
    // «طلباتك» لسه موجودة جوّه ورقة الطلب
    d.querySelector('#fbOrder').click();
    await until(() => d.querySelector('#cartOrders'));
    assert.ok(d.querySelector('#cartOrders').textContent.includes('طلباتك'), 'زر «طلباتك» موجود جوّه السلة');
  } finally { dom.window.close(); }
});

test('المنيو: زرار اللغة أصغر ولونه أخضر فاتح', () => {
  const lang = menuHtml.match(/\.floatBar \.fbLang\{([^}]*)\}/);
  assert.ok(lang, 'لازم فيه ستايل زرار اللغة');
  assert.match(lang[1], /height:34px/, 'الزرار أصغر');
  assert.match(lang[1], /font-size:\.74rem/, 'خط أصغر');
  assert.match(lang[1], /var\(--tile\)/, 'لون أخضر فاتح');
  assert.match(lang[1], /var\(--deep\)/, 'كتابة غامقة فوق الفاتح');
});

test('المنيو: الشريط العايم يفضل فوق ويصغر بعد السكرول', async () => {
  const { dom, d } = await menuPage(MENU_DATA);
  try {
    await until(() => d.querySelector('#menu .item'));
    const bar = d.querySelector('#floatBar');
    assert.match(menuHtml, /\.floatBar\{position:fixed/, 'الشريط مثبّت فوق');
    assert.match(menuHtml, /\.floatBar\.compact\{top:/, 'فيه وضع مصغّر');
    assert.match(menuHtml, /\.floatBar\.compact \.fb\{height:36px/, 'الأزرار بتصغر');
    assert.match(menuHtml, /bar\.classList\.toggle\('compact', y > 80\)/, 'التصغير بيتبّع السكرول');
    // محاكاة السكرول
    d.documentElement.dispatchEvent(new dom.window.Event('scroll'));
    assert.ok(bar, 'الشريط موجود');
  } finally { dom.window.close(); }
});

test('لوحة المدير: شكل احترافي — مربعات صغيرة وتبويبات رفيعة', () => {
  // الخطوط moderne زي المنيو
  assert.match(managerHtml, /family=Tajawal/, 'خط العناوين Tajawal');
  assert.match(managerHtml, /family=IBM\+Plex\+Sans\+Arabic/, 'خط النص IBM Plex Sans Arabic');
  assert.equal(managerHtml.includes('El+Messiri'), false, 'الخط القديم اتشال');
  // المربعات أصغر
  const thumb = managerHtml.match(/\.thumb\{([^}]*)\}/);
  assert.ok(thumb, 'لازم فيه ستايل المربع');
  assert.match(thumb[1], /width:46px;height:46px/, 'مربع الصورة أصغر');
  const catThumb = managerHtml.match(/class="thumb" style="width:(\d+)px;height:\1px" id="catThumb-/);
  assert.ok(catThumb, 'مربع القسم');
  assert.ok(Number(catThumb[1]) <= 40, 'مربع القسم صغير');
  // التبويبات: خط تحت مش حبوب
  assert.match(managerHtml, /#tabs button\{[^}]*border-radius:0/, 'التبويب من غير حبة');
  assert.match(managerHtml, /#tabs button\.on\{[^}]*border-bottom-color:var\(--brand\)/, 'التبويب النشط بخط تحت');
  assert.match(managerHtml, /#tabWrap\{position:sticky/, 'شريط التبويبات لاصق');
  // مربعات الصور الفاضية: أيقونة كاميرا مش كلمة
  assert.match(managerHtml, /const CAM_SVG = /, 'فيه رسمة الكاميرا');
  assert.equal(managerHtml.includes("'صورة'"), false, 'مفيش كلمة «صورة» جوه مربعات');
});

test('لوحة المدير: موبايل — حقول 16px (آيفون ما يعملش زووم) ومفيش تمرير أفقي', () => {
  assert.match(managerHtml, /input,select,textarea\{[^}]*font-size:16px/, 'الحقول 16px');
  assert.match(managerHtml, /-webkit-text-size-adjust:100%/, 'مفيش زووم تلقائي');
  assert.match(managerHtml, /padding-bottom:calc\(28px \+ env\(safe-area-inset-bottom\)\)/, 'مساحة لأسفل الشاشة');
  assert.match(managerHtml, /touch-action:manipulation/, 'ما فيش زووم بالضغط المزدوج');
  assert.match(managerHtml, /@media\(max-width:520px\)/, 'فيه قواعد للموبايل');
});

test('لوحة المدير: العدّ العربي مضبوط', () => {
  assert.match(managerHtml, /const itemsWord = /, 'وظيفة عدّ الأصناف');
  assert.match(managerHtml, /const groupsWord = /, 'وظيفة عدّ الإضافات');
  assert.equal(managerHtml.includes("${n2(cat.items.length)} صنف"), false, 'العد القديم اتشال');
});

test('المنيو: ورقة الصنف بتقفل تمرير الخلفية عشان المنيو ما يتحركش', async () => {
  const { dom, d } = await menuPage(MENU_DATA);
  try {
    await until(() => d.querySelector('#menu .item'));
    d.querySelector('#menu .item').click();
    await until(() => d.querySelector('#sheetBody fieldset') || d.querySelector('#itemSend'));
    assert.ok(d.body.classList.contains('scrollLock'), 'التمرير مقفول وقت فتح الورقة');
    assert.ok(d.documentElement.classList.contains('scrollLock'), 'الـ html مقفول برضه');
    d.querySelector('#sheetClose').click();
    await until(() => !d.body.classList.contains('scrollLock'));
    assert.equal(d.body.classList.contains('scrollLock'), false, 'التمرير رجع بعد الإغلاق');
  } finally { dom.window.close(); }
});

test('المنيو: مفيش إيموجي تلقائي للأقسام في الكود', () => {
  assert.equal(menuHtml.includes('catEmoji'), false, 'دالة إيموجي الأقسام اتشالت');
  assert.equal(/\[(?:🥗|🍢|🍔|🍕|🥪|🍰|🍵|☕|🧃|🍽️)\]/.test(menuHtml), false, 'مفيش إيموجي جاهزة');
});

test('المنيو: المستطيل الأصفر اتشال نهائيًا والطلبات دايمًا متاحة', async () => {
  const { dom, d } = await menuPage(MENU_DATA);
  try {
    await until(() => d.querySelector('#menu .item'));
    // المستطيل الأصفر مابيشتغلش أول تحميل
    assert.equal(d.querySelector('.orderRect'), null, 'المستطيل الأصفر مابيشتغلش');
    assert.equal(d.querySelector('#orderRect'), null, 'المستطيل الأصفر مابيشتغلش');
    // ولا لما السلة تفتح
    d.querySelector('#fbOrder').click();
    await until(() => d.querySelector('#send'));
    assert.equal(d.querySelector('.orderRect'), null, 'المستطيل الأصفر مابيشتغلش في السلة');
    assert.equal(d.querySelector('#orderRect'), null, 'المستطيل الأصفر مابيشتغلش في السلة');
    // الطلبات متاحة من زر «طلباتك» في السلة
    const ordersBtn = d.querySelector('#cartOrders');
    assert.ok(ordersBtn, 'لازم فيه زر «طلباتك» في السلة');
    ordersBtn.click();
    await until(() => d.querySelector('#mine').style.display !== 'none');
    assert.notEqual(d.querySelector('#mine').style.display, 'none', 'قسم الطلبات اتفتح');
    // المستطيل مايرجعش تاني
    d.querySelector('#fbOrder').click();
    await until(() => d.querySelector('#send'));
    assert.equal(d.querySelector('#orderRect'), null, 'المستطيل مايرجعش تاني');
  } finally { dom.window.close(); }
});

test('الفوتر بيتعرض دايمًا، ومعاه روابط السوشيال', async () => {
  const withSocial = { ...MENU_DATA, restaurant: { ...MENU_DATA.restaurant, instagram_url: 'https://instagram.com/test' } };
  const { dom, d } = await menuPage(withSocial);
  try {
    await until(() => d.querySelector('#foot .footCard'));
    assert.ok(d.querySelector('#foot .footCard'), 'كارت الفوتر موجود');
    assert.ok(d.querySelector('#foot .social-link'), 'رابط السوشيال موجود');
    assert.match(d.querySelector('#foot .footHead').textContent, /انضم ل عيلتنا/, 'عنوان السوشيال الجديد');
    assert.match(d.querySelector('#foot .footSub').textContent, /خليك متابع عروضنا/, 'سطر «خليك متابع عروضنا»');
  } finally { dom.window.close(); }
});
