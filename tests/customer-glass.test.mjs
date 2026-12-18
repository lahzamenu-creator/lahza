// منيو العميل: الزجاج الأخضر، كود الترابيزة، السلة القابلة للتمرير،
// لفظ «الكابتن»، والمربعات المتوهجة. حماية ضد الرجوع للتصميم البني القديم.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM, VirtualConsole } from 'jsdom';

const wait = (ms = 15) => new Promise(r => setTimeout(r, ms));
async function until(fn) { for (let i = 0; i < 80; i++) { if (fn()) return; await wait(); } throw Error('page did not render'); }
const menuHtml = await readFile(new URL('../public/t.html', import.meta.url), 'utf8');

const menuItem = (over = {}) => ({
  id: 'i1', name: 'شاي', name_en: '', description: 'شاي أسود', image_path: null,
  price_piasters: 2500, is_available: true, is_featured: false, ...over,
  option_groups: over.option_groups ?? [],
});

const BASE_RESTAURANT = {
  name: 'مطعم', color_primary: '#7C2D12', color_accent: '#F59E0B',
  logo_path: null, cover_path: null, table_ordering: true, takeaway_enabled: false,
  loyalty_enabled: false, loyalty_visits: 5, pay_first: false,
};

async function menuPage(data) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push(e.message));
  const dom = new JSDOM(menuHtml, {
    url: 'https://lahza.test/t/TOKEN', runScripts: 'dangerously', virtualConsole: vc,
    beforeParse(w) {
      w.fetch = async (url) => {
        const u = String(url);
        if (u.endsWith('/join')) return { ok: true, status: 200, json: async () => ({ joined: true }) };
        return { ok: true, status: 200, json: async () => data };
      };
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

// دالة عشان كل اختبار ياخد نسخة مستقلة (بعض الاختبارات بتغيّر joined)
const MENU_DATA = () => ({
  restaurant: { ...BASE_RESTAURANT },
  table: { kind: 'table', label: '1', open: true, joined: false },
  menu: [{ id: 'c1', name: 'مشروبات', items: [menuItem()] }],
  last_order: [], loyalty: null, customer: { registered: true },
});

// ─────────────────────────── الهوية: أخضر مشتق من اللوجو

test('منيو العميل: الألوان الأساسية أخضر افتراضيًا (مش البني القديم)', async () => {
  const { dom, d } = await menuPage(MENU_DATA());
  try {
    await until(() => d.querySelector('#menu .item'));
    const cs = dom.window.getComputedStyle(d.documentElement);
    const brand = cs.getPropertyValue('--brand').trim().toUpperCase();
    const accent = cs.getPropertyValue('--accent').trim().toUpperCase();
    const rgb = (hex) => {
      const n = parseInt(hex.replace('#', ''), 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    };
    for (const [label, hex] of [['اللون الأساسي', brand], ['لون التمييز', accent]]) {
      assert.match(hex, /^#[0-9A-F]{6}$/, `${label} لازم يكون لون hex صحيح`);
      const [r, g, b] = rgb(hex);
      assert.ok(g > r + 10, `${label} لازم يكون فيه أخضر (${hex})`);
      assert.ok(g >= b - 12, `${label} لازم ما يكونش أزرق (${hex})`);
    }
    assert.notEqual(brand, '#7C2D12', 'اللون البني القديم لازم يتشال');
  } finally { await wait(40); dom.window.close(); }
});

test('منيو العميل: زجاج شفاف وحركة هادية في الستايل', async () => {
  const { dom, d } = await menuPage(MENU_DATA());
  try {
    await until(() => d.querySelector('#menu .item'));
    const css = d.querySelector('style').textContent;
    assert.match(css, /backdrop-filter/, 'لازم فيه زجاج (backdrop-filter)');
    assert.match(css, /--glow/, 'لازم فيه متغير توهج');
    assert.match(css, /prefers-reduced-motion/, 'الحركة لازم تحترم تفضيل تقليل الحركة');
  } finally { await wait(40); dom.window.close(); }
});

// ─────────────────────────── الجملة المميزة

test('منيو العميل: جملة المطعم بتظهر في الهيدر', async () => {
  const data = { ...MENU_DATA(), restaurant: { ...BASE_RESTAURANT, tagline: 'قهوتك الطازجة كل يوم' } };
  const { dom, d, errors } = await menuPage(data);
  try {
    await until(() => d.querySelector('.hero .tag'));
    assert.equal(d.querySelector('.hero .tag').textContent.trim(), 'قهوتك الطازجة كل يوم');
    assert.deepEqual(errors, []);
  } finally { await wait(40); dom.window.close(); }
});

test('منيو العميل: عنوان السوشيال «انضم ل عيلتنا»', async () => {
  const data = { ...MENU_DATA(), restaurant: { ...BASE_RESTAURANT, instagram_url: 'https://instagram.com/test' } };
  const { dom, d, errors } = await menuPage(data);
  try {
    await until(() => d.querySelector('#foot .footHead'));
    assert.match(d.querySelector('#foot .footHead').textContent, /انضم ل عيلتنا/, 'عنوان السوشيال الجديد');
    assert.ok(!menuHtml.includes('تابعنا على'), 'العنوان القديم «تابعنا على» اتشال');
    assert.deepEqual(errors, []);
  } finally { await wait(40); dom.window.close(); }
});

test('منيو العميل: من غير جملة مميزة مفيش حاجة بتتكسر', async () => {
  const { dom, d, errors } = await menuPage(MENU_DATA());
  try {
    await until(() => d.querySelector('.hero .tag'));
    assert.ok(d.querySelector('.hero .tag').textContent.trim().length > 0, 'لازم يعرض ترابيزة/استلام');
    assert.deepEqual(errors, []);
  } finally { await wait(40); dom.window.close(); }
});

// ─────────────────────────── كود الترابيزة

test('منيو العميل: خانة كود الترابيزة ظاهرة في الهيدر للعميل اللي مش داخل', async () => {
  const { dom, d, errors } = await menuPage(MENU_DATA());
  try {
    await until(() => d.querySelector('#menu .item'));
    assert.ok(d.querySelector('#heroJoin'), 'لازم خانة الكود في الهيدر');
    assert.equal(d.querySelector('#heroJoin').hidden, false, 'خانة الكود لازم تكون ظاهرة في الهيدر');
    assert.ok(d.querySelector('#heroCode'), 'لازم فيه خانة إدخال الكود');
    assert.equal(String(d.querySelector('#heroCode').maxLength), '4', 'الكود ٤ أرقام');
    assert.deepEqual(errors, []);
  } finally { await wait(40); dom.window.close(); }
});

test('منيو العميل: بعد الدخول بالخicode خانة الكود بتختفي', async () => {
  const { dom, d, errors } = await menuPage(MENU_DATA());
  try {
    await until(() => d.querySelector('#menu .item'));
    d.querySelector('#heroCode').value = '1234';
    d.querySelector('#heroJoinB').click();
    await until(() => d.querySelector('#heroJoin').hidden === true);
    assert.equal(d.querySelector('#heroJoin').hidden, true);
    assert.deepEqual(errors, []);
  } finally { await wait(40); dom.window.close(); }
});

test('منيو العميل: وضع الاستلام من الفرع مبيشترش كود ترابيزة', async () => {
  const data = { ...MENU_DATA(), table: { kind: 'pickup', label: 'كاونتر', open: false, joined: false } };
  const { dom, d, errors } = await menuPage(data);
  try {
    await until(() => d.querySelector('#menu .item'));
    assert.equal(d.querySelector('#heroJoin').hidden, true, 'الكاونتر مبيحتاجش كود');
    assert.deepEqual(errors, []);
  } finally { await wait(40); dom.window.close(); }
});

// ─────────────────────────── لفظ «الكابتن»

test('منيو العميل: زرار نداء الكابتن بيقول «الكابتن» مش «نادي الجرسون»', async () => {
  const { dom, d, errors } = await menuPage(MENU_DATA());
  try {
    await until(() => d.querySelector('[data-call="call_waiter"]'));
    const btn = d.querySelector('[data-call="call_waiter"]');
    assert.equal(btn.textContent.trim(), 'الكابتن');
    assert.ok(!menuHtml.includes('نادي الجرسون'), 'ممنوع تفضل كلمة «نادي الجرسون» في منيو العميل');
    assert.ok(!menuHtml.includes('الجرسون جاي'), 'لازم تتشال «الجرسون جاي» كمان');
    assert.deepEqual(errors, []);
  } finally { await wait(40); dom.window.close(); }
});

test('منيو العميل: مفيش إيموجي 👋 في الترحيب', async () => {
  const { dom, d, errors } = await menuPage(MENU_DATA());
  try {
    await until(() => d.querySelector('#hi'));
    d.querySelector('#hi').hidden = false;
    assert.ok(!menuHtml.includes('\u{1F44B}'), 'ممنوع إيموجي 👋 في منيو العميل');
    assert.deepEqual(errors, []);
  } finally { await wait(40); dom.window.close(); }
});

// ─────────────────────────── السلة

test('منيو العميل: السلة ليها منطقة تمرير وزرار إرسال ثابت', async () => {
  const { dom, d, errors } = await menuPage(MENU_DATA());
  try {
    await until(() => d.querySelector('#menu .item'));
    d.querySelector('#fbOrder').click();
    await until(() => d.querySelector('#send'));
    assert.ok(d.querySelector('.cartScroll'), 'لازم فيه منطقة تمرير للسلة');
    assert.ok(d.querySelector('.cartFoot'), 'لازم فيه تذييل ثابت');
    const foot = d.querySelector('.cartFoot');
    assert.match(dom.window.getComputedStyle(foot).position, /sticky/, 'تذييل السلة لازم يفضل ثابت');
    assert.ok(d.querySelector('#send'), 'زرار إرسال الطلب لازم موجود');
    assert.deepEqual(errors, []);
  } finally { await wait(40); dom.window.close(); }
});

test('منيو العميل: ورقة الطلب فوق شريط السلة (مايغطيش زرار الإرسال)', async () => {
  const { dom, d } = await menuPage(MENU_DATA());
  try {
    await until(() => d.querySelector('#sheet'));
    const sheetZ = parseInt(dom.window.getComputedStyle(d.querySelector('#sheet')).zIndex, 10);
    const barZ = parseInt(dom.window.getComputedStyle(d.querySelector('#bar')).zIndex, 10);
    assert.ok(sheetZ > barZ, `الورقة (${sheetZ}) لازم تكون فوق شريط السلة (${barZ})`);
  } finally { await wait(40); dom.window.close(); }
});

test('منيو العميل: المستطيل الأصفر اتشال نهائيًا وخانة «إكمال الطلب» ظاهرة', async () => {
  // العميل داخل الترابيزة بالفعل → زر الإكمال لازم يكون متاح ومش مقفول
  const data = { ...MENU_DATA(), table: { kind: 'table', label: '1', open: true, joined: true } };
  const { dom, d, errors } = await menuPage(data);
  try {
    await until(() => d.querySelector('#menu .item'));
    d.querySelector('#fbOrder').click();
    await until(() => d.querySelector('#send'));

    // المستطيل الأصفر (ملخّص الطلب) اتشال نهائيًا: مابيشتغلش خالص
    assert.equal(d.querySelector('.orderRect'), null, 'المستطيل الأصفر لازم يتشال نهائيًا');
    assert.equal(d.querySelector('#orderRect'), null, 'المستطيل الأصفر لازم يتشال نهائيًا');
    const pageHtml = d.documentElement.innerHTML;
    assert.doesNotMatch(pageHtml, /orderRect|#FFC44D|#F0A428/i, 'مفيش أي أثر للمستطيل الأصفر في الصفحة');

    // خانة «إكمال الطلب» موجودة ظاهرة ومش مقفولة
    const send = d.querySelector('#send');
    assert.ok(send, 'خانة «إكمال الطلب» لازم موجودة');
    assert.match(send.textContent, /إكمال الطلب/, 'الزرار لازم مكتوب عليه «إكمال الطلب»');
    assert.equal(send.disabled, false, 'خانة «إكمال الطلب» لازم تكون متاحة');
    assert.match(dom.window.getComputedStyle(send).display, /block|inline-block/, 'خانة «إكمال الطلب» لازم تكون ظاهرة');

    // مفيش أي نقاط دفع
    const footHtml = d.querySelector('.cartFoot').innerHTML;
    assert.doesNotMatch(footHtml, /دفع|pay|بطاقة|wallet|كاش|card/i, 'مفيش نقاط دفع في السلة');

    assert.deepEqual(errors, []);
  } finally { await wait(40); dom.window.close(); }
});

test('منيو العميل: العميل اللي مش داخل لازم يدخل الكود قبل الإرسال', async () => {
  const { dom, d, errors } = await menuPage(MENU_DATA());
  try {
    await until(() => d.querySelector('#menu .item'));
    d.querySelector('#fbOrder').click();
    await until(() => d.querySelector('#send'));
    assert.ok(d.querySelector('.joinCard'), 'لازم كارت كود الترابيزة في السلة');
    assert.ok(d.querySelector('#cartCode'), 'لازم خانة كود في السلة');
    assert.equal(d.querySelector('#send').disabled, true, 'الإرسال يتفضل مقفول لحد ما يدخل');
    assert.deepEqual(errors, []);
  } finally { await wait(40); dom.window.close(); }
});

// ─────────────────────────── المستطيل الأصفر (اتشال نهائيًا)

// المستطيل الأصفر اتشال خالص: مابيشتغلش أبدًا (لا أول تحميل ولا لما تفتح السلة)،
// وطلبات العميل بقت دايمًا متاحة من زر «طلباتك» ومن الشريط العائم.
test('منيو العميل: المستطيل الأصفر مش بيظهر أبدًا وطلبات العميل دايمًا متاحة', async () => {
  const { dom, d } = await menuPage(MENU_DATA());
  try {
    await until(() => d.querySelector('#menu .item'));
    assert.equal(d.querySelector('.orderRect'), null, 'المستطيل الأصفر مابيشتغلش أول تحميل');
    assert.equal(d.querySelector('#orderRect'), null, 'المستطيل الأصفر مابيشتغلش أول تحميل');

    d.querySelector('#fbOrder').click();
    await until(() => d.querySelector('#send'));
    assert.equal(d.querySelector('.orderRect'), null, 'المستطيل الأصفر مابيشتغلش في السلة');
    assert.equal(d.querySelector('#orderRect'), null, 'المستطيل الأصفر مابيشتغلش في السلة');

    // طلبات العميل: من زر «طلباتك» جوه السلة
    const ordersBtn = d.querySelector('#cartOrders');
    assert.ok(ordersBtn, 'لازم فيه زر «طلباتك» في السلة');
    ordersBtn.click();
    await until(() => d.querySelector('#mine').style.display !== 'none');
    assert.notEqual(d.querySelector('#mine').style.display, 'none', 'قسم الطلبات اتفتح');

    // المستطيل مايرجعش حتى لو فتحنا السلة تاني
    d.querySelector('#fbOrder').click();
    await until(() => d.querySelector('#send'));
    assert.equal(d.querySelector('#orderRect'), null, 'المستطيل مايرجعش تاني');
  } finally { await wait(40); dom.window.close(); }
});

test('منيو العميل: كاتر السوشيال فيه «انضم ل عيلتنا» و«خليك متابع عروضنا»', async () => {
  const data = { ...MENU_DATA(), restaurant: { ...MENU_DATA.restaurant, instagram_url: 'https://instagram.com/test' } };
  const { dom, d, errors } = await menuPage(data);
  try {
    await until(() => d.querySelector('#foot .footCard'));
    const footText = d.querySelector('#foot .footCard').textContent.replace(/\s+/g, ' ');
    assert.match(footText, /انضم ل عيلتنا/, 'لازم عنوان «انضم ل عيلتنا»');
    assert.match(footText, /خليك متابع عروضنا/, 'لازم سطر «خليك متابع عروضنا»');
    assert.match(d.querySelector('#foot .footHead').textContent, /انضم ل عيلتنا/, 'عنوان السوشيال');
    assert.match(d.querySelector('#foot .footSub').textContent, /خليك متابع عروضنا/, 'سطر «خليك متابع عروضنا»');
    assert.deepEqual(errors, []);
  } finally { await wait(40); dom.window.close(); }
});

// ─────────────────────────── السوشيال المتوهج

test('منيو العميل: روابط السوشيال مربّعات متوهجة', async () => {
  const data = { ...MENU_DATA(), restaurant: { ...MENU_DATA.restaurant, instagram_url: 'https://instagram.com/test', facebook_url: 'https://facebook.com/test' } };
  const { dom, d, errors } = await menuPage(data);
  try {
    await until(() => d.querySelector('#foot .social-link'));
    const links = [...d.querySelectorAll('#foot .social-link')];
    assert.equal(links.length, 2);
    for (const a of links) {
      const cs = dom.window.getComputedStyle(a);
      assert.equal(cs.width, cs.height, 'الرابط لازم يكون مربع');
      assert.ok(a.getAttribute('class').includes('social-link'), 'لازم يكون رابط سوشيال');
      assert.ok(!/^none$/.test(cs.boxShadow), 'لازم فيه توهج');
      assert.match(menuHtml, /\.footCard \.social-link\{[^}]*border-radius:\s*19px/, 'لازم المربع يكون مدوّر');
      assert.ok(a.className.includes('sl-'), 'لازم عليه لون التمييز');
      assert.ok(a.getAttribute('aria-label'), 'لازم عليه اسم للـ accessibility');
    }
    assert.deepEqual(errors, []);
  } finally { await wait(40); dom.window.close(); }
});
