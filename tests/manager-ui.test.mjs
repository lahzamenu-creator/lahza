// لوجة المدير: التلميحات (!) والشرح، وأزرار الإشعارات القابلة للإغلاق.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM, VirtualConsole } from 'jsdom';

const wait = () => new Promise(r => setTimeout(r, 15));
async function until(fn) { for (let i = 0; i < 50; i++) { if (fn()) return; await wait(); } throw Error('page did not render'); }

async function managerPage() {
  const html = await readFile(new URL('../public/manager.html', import.meta.url), 'utf8');
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push(e.message));
  const dom = new JSDOM(html, {
    url: 'https://lahza.test/m/demo', runScripts: 'dangerously', virtualConsole: vc,
    beforeParse(w) {
      const reply = (url) => {
        if (url.endsWith('/me')) return { staff: { role: 'manager', display_name: 'مدير' }, restaurant: { name: 'مطعم', color_primary: '#112233', color_accent: '#334455' } };
        if (url.endsWith('/settings')) return { settings: { name: 'مطعم', business_type: 'cafe', color_primary: '#112233', color_accent: '#334455', table_ordering: true, counter_ordering: true, pay_cash: true, tax_bps: 0, service_bps: 0, loyalty_visits: 5, loyalty_day_starts_hour: 0, instagram_url: '' } };
        if (url.endsWith('/subscription-notice')) return { notice: null };
        return {};
      };
      w.fetch = async (url) => ({ ok: true, status: 200, json: async () => reply(String(url)) });
      w.IntersectionObserver = class { observe() {} disconnect() {} };
      w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    },
  });
  return { dom, w: dom.window, d: dom.window.document, errors };
}

// ─────────────────────────── التلميحات (!)

test('كل تلميح في اللوحة ليه زر (!) بيفتح شرحه', async () => {
  const { dom, w, d, errors } = await managerPage();
  try {
    await until(() => d.querySelector('#st_name'));
    // ولّد تلميح زي ما اللوحة بتعمله
    w.eval("document.querySelector('#main').insertAdjacentHTML('afterbegin', hint('demoKey','شرح تجريبي'))");
    await until(() => d.querySelector('.hintToggle[data-hint="demoKey"]'));

    const toggle = d.querySelector('.hintToggle[data-hint="demoKey"]');
    const body = d.querySelector('.hintBody[data-hint-body="demoKey"]');
    assert.ok(body, 'زرار (!) لازم يكون ليه شرح مقابله');
    assert.equal(body.hidden, true, 'الشرح يبدأ مخفي');

    toggle.click();
    assert.equal(body.hidden, false, 'الزر (!) لازم يفتح الشرح');
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');

    toggle.click();
    assert.equal(body.hidden, true, 'الضغط التاني يقفل الشرح');
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('كل الشرايح في اللوحة ليها زر (!) يقابلها', async () => {
  const { dom, d } = await managerPage();
  try {
    await until(() => d.querySelector('#st_name'));
    const bodies = [...d.querySelectorAll('.hintBody')];
    assert.ok(bodies.length, 'في شرايح في اللوحة');
    for (const body of bodies) {
      const key = body.dataset.hintBody;
      assert.ok(key, 'كل شرح لازم يكون ليه مفتاح');
      const toggle = [...d.querySelectorAll('.hintToggle')].find(b => b.dataset.hint === key);
      assert.ok(toggle, `مفيش زر (!) مقابل "${key}"`);
    }
  } finally { dom.window.close(); }
});

test('اسم attribute الشرح متوافق مع dataset (HTML بيعمل lowercase)', async () => {
  const html = await readFile(new URL('../public/manager.html', import.meta.url), 'utf8');
  // الـ HTML parser بيحوّل اسم الـ attribute لـ lowercase، فـ data-hintBody
  // مش بيفتح مع dataset.hintBody — لازم data-hint-body.
  assert.equal(html.includes('data-hintBody'), false, 'data-hintBody مش بيشتغل مع dataset.hintBody');
  assert.ok(html.includes('data-hint-body='), 'لازم يبقى data-hint-body');
});
