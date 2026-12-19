// تدفق الإضافات (المجموعات) بالترتيب: العميل ← الكاشير، ولوحة المدير (ترتيب المجموعة الجديدة).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM, VirtualConsole } from 'jsdom';

const wait = () => new Promise(r => setTimeout(r, 15));
async function until(fn) { for (let i = 0; i < 80; i++) { if (fn()) return; await wait(); } throw Error('page did not render'); }
const managerHtml = await readFile(new URL('../public/manager.html', import.meta.url), 'utf8');
const menuHtml = await readFile(new URL('../public/t.html', import.meta.url), 'utf8');
const staffHtml = await readFile(new URL('../public/staff.html', import.meta.url), 'utf8');

const GROUPED_ITEM = {
  id: 'ib1', name: 'ست', name_en: '', description: 'عصير', image_path: null,
  price_piasters: 3000, is_available: true, is_featured: false, is_special: false,
  option_groups: [
    { id: 'gA', name: 'الحجم', min_select: 1, max_select: 1, options: [
      { id: 'oA1', name: 'صغير', is_available: true, price_delta_piasters: 0, price_piasters: 2000 },
      { id: 'oA2', name: 'كبير', is_available: true, price_delta_piasters: 0, price_piasters: 3500 },
    ] },
    { id: 'gB', name: 'الثلج', min_select: 0, max_select: 1, options: [
      { id: 'oB1', name: 'بدون ثلج', is_available: true, price_delta_piasters: 0, price_piasters: null },
      { id: 'oB2', name: 'ثلج', is_available: true, price_delta_piasters: 0, price_piasters: null },
    ] },
    { id: 'gC', name: 'إضافة', min_select: 0, max_select: 2, options: [
      { id: 'oC1', name: 'نعناع', is_available: true, price_delta_piasters: 300, price_piasters: null },
      { id: 'oC2', name: 'ليمون', is_available: true, price_delta_piasters: 200, price_piasters: null },
    ] },
  ],
};

const MENU_DATA = {
  restaurant: { name: 'مطعم', color_primary: '#7C2D12', color_accent: '#F59E0B', logo_path: null, cover_path: null, table_ordering: true, takeaway_enabled: false, loyalty_enabled: false, loyalty_visits: 5, pay_first: false },
  table: { kind: 'table', label: '1', open: true, joined: true },
  menu: [{ id: 'c1', name: 'عصائر', items: [GROUPED_ITEM] }],
  last_order: [], loyalty: null, customer: { registered: true },
};

async function menuPage(data = MENU_DATA, fetchImpl) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push(e.message));
  const dom = new JSDOM(menuHtml, {
    url: 'https://lahza.test/t/TOKEN', runScripts: 'dangerously', virtualConsole: vc,
    beforeParse(w) {
      w.fetch = fetchImpl || (async () => ({ ok: true, status: 200, json: async () => data }));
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

async function staffPage() {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push(e.message));
  const dom = new JSDOM(staffHtml, {
    url: 'https://lahza.test/staff/demo', runScripts: 'dangerously', virtualConsole: vc,
    beforeParse(w) {
      const reply = (url) => {
        if (url.endsWith('/me')) return { staff: { role: 'cashier', display_name: 'كاشير' }, restaurant: { name: 'مطعم', color_primary: '#7C2D12', color_accent: '#F59E0B', service_bps: 0, tax_bps: 0, pay_first: false } };
        if (url.endsWith('/menu')) return { items: [GROUPED_ITEM] };
        if (url.includes('/floor')) return { tables: [], calls: [] };
        if (url.includes('/orders')) return { orders: [] };
        return {};
      };
      w.fetch = async (url) => ({ ok: true, status: 200, json: async () => reply(String(url)) });
      w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
      w.print = () => {};
    },
  });
  return { dom, w: dom.window, d: dom.window.document, errors };
}

const visibleGroups = (d) => [...d.querySelectorAll('#sheetBody fieldset')].filter((f) => !f.hidden).map((f) => f.querySelector('legend')?.textContent?.trim().split(' ')[0]);
const pick = (d, value, win) => {
  const inp = [...d.querySelectorAll('#sheetBody input')].find((x) => x.value === value);
  assert.ok(inp, `مفيش اختيار بالقيمة ${value}`);
  inp.checked = true;
  inp.dispatchEvent(new win.Event('change', { bubbles: true }));
};

// ─────────────────────────── العميل

test('العميل: مجموعات الإضافات بتيجي ورا بعض (خطوة بخطوة)', async () => {
  const { dom, d } = await menuPage();
  try {
    await until(() => d.querySelector('#menu .item'));
    d.querySelector('#menu .item').click();
    await until(() => d.querySelector('#sheetBody fieldset'));
    assert.deepEqual(visibleGroups(d), ['الحجم'], 'أول مجموعة بس هي اللي ظاهرة');
    assert.ok(d.querySelector('#stepNow'), 'في شريط خطوات');
    assert.match(d.querySelector('#stepCount').textContent, /1 \/ 3/, 'عدّاد الخطوات (أرقام لاتينية)');
    // زرار «أضف للطلب» متpronouncedش قبل ما يخلص
    assert.equal(d.querySelector('#itemSend').hidden, true, 'زرار الإضافة مخفي في الأول');
  } finally { dom.window.close(); }
});

test('العميل: بعد اختيار مجموعة بتظهر اللي بعدها، وزرار الإضافة بيظهر في الآخر', async () => {
  const { dom, d } = await menuPage();
  try {
    await until(() => d.querySelector('#menu .item'));
    d.querySelector('#menu .item').click();
    await until(() => d.querySelector('#sheetBody fieldset'));
    pick(d, 'oA2', dom.window);                       // راديو ⇒ ينتقل تلقائيًا
    await until(() => visibleGroups(d)[0] === 'الثلج');
    assert.deepEqual(visibleGroups(d), ['الثلج'], 'المجموعة التانية بقت ظاهرة');
    assert.equal(d.querySelector('#itemSend').hidden, true, 'لسه مفيش زرار إضافة');
    d.querySelector('#optNext').click();   // تخطي المجموعة الاختيارية
    await until(() => visibleGroups(d)[0] === 'إضافة');
    assert.deepEqual(visibleGroups(d), ['إضافة'], 'المجموعة التالتة ظاهرة');
    assert.equal(d.querySelector('#itemSend').hidden, false, 'زرار الإضافة ظهر في آخر خطوة');
  } finally { dom.window.close(); }
});

test('العميل: زرار رجوع بيرجع للمجموعة اللي قبلها من غير ما نضيع الاختيارات', async () => {
  const { dom, d } = await menuPage();
  try {
    await until(() => d.querySelector('#menu .item'));
    d.querySelector('#menu .item').click();
    await until(() => d.querySelector('#sheetBody fieldset'));
    pick(d, 'oA2', dom.window);
    await until(() => visibleGroups(d)[0] === 'الثلج');
    d.querySelector('#optNext').click();
    await until(() => visibleGroups(d)[0] === 'إضافة');
    d.querySelector('#optBack').click();
    await until(() => visibleGroups(d)[0] === 'الثلج');
    assert.deepEqual(visibleGroups(d), ['الثلج'], 'رجع للمجموعة السابقة');
    // الاختيار السابق محفوظ
    d.querySelector('#optNext').click();
    await until(() => visibleGroups(d)[0] === 'إضافة');
    assert.ok(d.querySelector('#sheetBody input[value="oA2"]'), 'الاختيار الأول محفوظ');
  } finally { dom.window.close(); }
});

test('العميل: الإجمالي بيتحسب من الاختيارات والسعر النهائي', async () => {
  const { dom, d } = await menuPage();
  try {
    await until(() => d.querySelector('#menu .item'));
    d.querySelector('#menu .item').click();
    await until(() => d.querySelector('#sheetBody fieldset'));
    assert.match(d.querySelector('#itemTotal').textContent, /30/, 'الإجمالي الأساسي');
    pick(d, 'oA2', dom.window);                       // سعر نهائي ٣٥٠٠ بدل ٣٠٠٠
    await until(() => visibleGroups(d)[0] === 'الثلج');
    assert.match(d.querySelector('#itemTotal').textContent, /35/, 'السعر النهائي اتحسب');
    d.querySelector('#optNext').click();
    await until(() => visibleGroups(d)[0] === 'إضافة');
    pick(d, 'oC1', dom.window);                       // +٣ جنيه ⇒ ٣٥ + ٣ = ٣٨
    await until(() => /38/.test(d.querySelector('#itemTotal').textContent));
    assert.match(d.querySelector('#itemTotal').textContent, /38/, 'الإضافات زادت على الإجمالي');
  } finally { dom.window.close(); }
});

test('العميل: الطلب بيوصل للكاشير وفيه كل الاختيارات', async () => {
  const posted = [];
  const fetchImpl = async (url, opts = {}) => {
    if (opts.method === 'POST') { posted.push({ url: String(url), body: JSON.parse(opts.body || '{}') }); return { ok: true, status: 200, json: async () => ({ order: { id: 'o1', status: 'submitted' } }) }; }
    return { ok: true, status: 200, json: async () => MENU_DATA };
  };
  const { dom, d } = await menuPage(MENU_DATA, fetchImpl);
  try {
    await until(() => d.querySelector('#menu .item'));
    d.querySelector('#menu .item').click();
    await until(() => d.querySelector('#sheetBody fieldset'));
    pick(d, 'oA2', dom.window);
    await until(() => visibleGroups(d)[0] === 'الثلج');
    d.querySelector('#optNext').click();
    await until(() => visibleGroups(d)[0] === 'إضافة');
    pick(d, 'oC1', dom.window); pick(d, 'oC2', dom.window);
    await until(() => d.querySelector('#itemSend') && !d.querySelector('#itemSend').hidden);
    d.querySelector('#itemSend').click();
    await until(() => d.querySelector('#fbOrder'));
    d.querySelector('#fbOrder').click();
    await until(() => d.querySelector('#send'));
    d.querySelector('#send').click();
    await until(() => posted.length > 0);
    await wait(200);   // خلّي الـ polling يخلص قبل ما نقفل الصفحة
    const body = posted[0].body;
    assert.equal(body.items.length, 1, 'صنف واحد في الطلب');
    assert.deepEqual(body.items[0].option_ids.sort(), ['oA2', 'oC1', 'oC2'], 'كل الاختيارات اتبعتت');
    assert.ok(body.idempotency_key, 'في مفتاح تكرار الطلب');
  } finally { dom.window.close(); }
});

// ─────────────────────────── الكاشير

test('الكاشير: مجموعات الإضافات بتيجي ورا بعض في شاشة الطلب', async () => {
  const { dom, d } = await staffPage();
  try {
    await until(() => d.querySelector('#tabs button[data-t="counter"]'));
    d.querySelector('#tabs button[data-t="counter"]').click();
    await until(() => d.querySelector('#counter button[data-add]'));
    d.querySelector('#counter button[data-add]').click();
    await until(() => d.querySelector('#sheetBody .optGroup'));
    const vis = () => [...d.querySelectorAll('#sheetBody .optGroup')].filter((g) => !g.hidden).map((g) => g.querySelector('b')?.textContent?.trim());
    assert.deepEqual(vis(), ['الحجم'], 'أول مجموعة بس');
    const inp = [...d.querySelectorAll('#sheetBody input')].find((x) => x.value === 'so2' || x.value === 'oA2');
    assert.ok(inp, 'في خيارات المجموعة الأولى');
    inp.checked = true;
    inp.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await until(() => vis()[0] === 'الثلج');
    assert.deepEqual(vis(), ['الثلج'], 'انتقل للمجموعة اللي بعدها');
    d.querySelector('#oNext').click();
    await until(() => vis()[0] === 'إضافة');
    assert.equal(d.querySelector('#oa').hidden, false, 'زرار «ضيف» ظاهر في آخر خطوة');
  } finally { dom.window.close(); }
});

// ─────────────────────────── لوحة المدير

test('المدير: المجموعة الجديدة بتتحط تحت المجموعات الموجودة', async () => {
  const MENU = {
    categories: [{
      id: 'c1', name: 'مشروبات', sort: 0, is_visible: true, image_path: null,
      items: [{
        id: 'i1', category_id: 'c1', name: 'شاي', name_en: 'Tea', description: '',
        price_piasters: 2500, image_path: null, is_visible: true, is_available: true, is_featured: false, is_special: false, sort: 0,
        option_groups: [{ id: 'g1', item_id: 'i1', name: 'الحجم', min_select: 1, max_select: 1, sort: 0, options: [{ id: 'o1', group_id: 'g1', name: 'صغير', price_delta_piasters: 0, price_piasters: 2000, is_available: true, sort: 0 }] }],
      }],
    }],
    uncategorized_items: [],
  };
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push(e.message));
  const dom = new JSDOM(managerHtml, {
    url: 'https://lahza.test/m/demo', runScripts: 'dangerously', virtualConsole: vc,
    beforeParse(w) {
      const reply = (url) => {
        if (url.endsWith('/me')) return { staff: { role: 'manager', display_name: 'مدير' }, restaurant: { name: 'مطعم', color_primary: '#112233', color_accent: '#334455' } };
        if (url.endsWith('/settings')) return { settings: { name: 'مطعم', business_type: 'cafe', color_primary: '#112233', color_accent: '#334455', table_ordering: true, counter_ordering: true, pay_cash: true, tax_bps: 0, service_bps: 0, loyalty_visits: 5, loyalty_day_starts_hour: 0, instagram_url: '' } };
        if (url.endsWith('/subscription-notice')) return { notice: null };
        if (url.includes('/dashboard-orders')) return { orders: [], has_more: false, next_offset: null };
        if (url.includes('/dashboard')) return { summary: { collected_piasters: 0, receipts_today: 0, orders_today: 0, cancelled_today: 0, open_tables: 0 }, slowest: null };
        if (url.includes('/menu-admin')) return MENU;
        return {};
      };
      w.fetch = async (url) => ({ ok: true, status: 200, json: async () => reply(String(url)) });
      w.IntersectionObserver = class { observe() {} disconnect() {} };
      w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    },
  });
  const d = dom.window.document;
  try {
    await until(() => !d.querySelector('#app').hidden);
    await until(() => d.querySelector('#tabWrap'));
    [...d.querySelectorAll('#tabs button')].find((b) => b.textContent.includes('المنيو'))?.click();
    await until(() => d.querySelector('[data-act="editItem"]'));
    d.querySelector('[data-act="editItem"]').click();
    await until(() => d.querySelector('#ieGroups-i1'));
    const root = d.querySelector('#ieGroups-i1');
    const boxes = [...root.querySelectorAll('.groupBox')];
    assert.equal(boxes.length, 1, 'فيه مجموعة موجودة واحدة');
    // المجموعة الجديدة بتتحط تحت المجموعات الموجودة (مش فوقها)
    d.querySelector('#btnAddGroup-i1').click();
    await until(() => root.querySelectorAll('.groupBox').length === 2);
    const after = [...root.querySelectorAll('.groupBox')];
    assert.equal(after.length, 2, 'المجموعة الجديدة اتضافت');
    assert.equal(after[1].querySelector('.gName').value, '', 'المجموعة الجديدة فاضية');
    // والمجموعة الجديدة جوّه نفس المحرر — مفيش نموذج تاني منفصل
    assert.equal(root.querySelector('#newGroup-i1'), null, 'مفيش نموذج مجموعة منفصل');
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('المدير: حقول المجموعة والاختيار ظاهرة في نفس المحرر', () => {
  // المحرر الموحّد: كل حقل جوه الشاشة نفسها — مفيش نوافذ منبثقة ولا حفظ جزئي.
  assert.match(managerHtml, /class="gName"[^>]*placeholder="مثلاً: الحجم"/, 'اسم المجموعة');
  assert.match(managerHtml, /class="gMin"[^>]*min="0"/, 'أقل عدد');
  assert.match(managerHtml, /class="gMax"[^>]*min="1"/, 'أقصى عدد');
  assert.match(managerHtml, /class="gSort"/, 'الترتيب');
  assert.match(managerHtml, /class="oName"[^>]*placeholder="اسم الاختيار"/, 'اسم الاختيار');
  assert.match(managerHtml, /class="oPrice"[^>]*placeholder="السعر"/, 'السعر النهائي');
  assert.match(managerHtml, /class="oDelta"[^>]*placeholder="زيادة"/, 'الزيادة');
  assert.match(managerHtml, /class="oAvail"/, 'متاح/غير متاح');
  // مفيش نوافذ تعديل قديمة (منفصلة) — كله في screen واحد
  assert.doesNotMatch(managerHtml, /id="egName-/, 'مفيش نموذج تعديل مجموعة منفصل');
  assert.doesNotMatch(managerHtml, /id="eoName-/, 'مفيش نموذج تعديل اختيار منفصل');
  assert.doesNotMatch(managerHtml, /id="noName-/, 'مفيش نموذج إضافة اختيار منفصل');
});
