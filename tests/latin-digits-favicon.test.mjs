// أرقام لاتينية (0-9) في كل الشاشات + مدة الجاهزية بالدقيقة + لوجو في علامة التبويب.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import { reportPrintHtml } from '../lib/report-formatted.mjs';
import { readyMinutes } from '../lib/report-duration.mjs';

const read = (name) => readFile(new URL(`../public/${name}`, import.meta.url), 'utf8');
const managerHtml = await read('manager.html');
const staffHtml = await read('staff.html');
const menuHtml = await read('t.html');
const indexHtml = await read('index.html');

// ───────────────────────────── ١) الأرقام لاتينية
test('لوحة المدير: كل الأرقام بالإنجليزي (0-9) مش أرقام عربية', () => {
  assert.ok(managerHtml.includes("toLocaleString('en-US')"), 'n2 بيبقى en-US');
  assert.ok(!/toLocaleString\('ar-EG'/.test(managerHtml), 'مفيش toLocaleString ar-EG');
  assert.ok(!/Intl\.DateTimeFormat\('ar-EG'/.test(managerHtml), 'التواريخ برضو بأرقام لاتينية');
});

test('شاشة الكاشير: الأرقام والمبالغ بالإنجليزي', () => {
  assert.ok(staffHtml.includes("toLocaleString('en-US')"), 'n2 بيبقى en-US');
  assert.ok(!/toLocaleString\('ar-EG'/.test(staffHtml), 'مفيش toLocaleString ar-EG');
});

test('منيو العميل: الأرقام بالإنجليزي في الوضع العربي كمان', () => {
  assert.ok(menuHtml.includes("const locale = () => 'en-US';"), 'locale ثابتة en-US');
});

test('مفيش أرقام عربية مكتوبة في نصوص الواجهة', async () => {
  // مسموح: أصناف الـ regex اللي بتقرأ إدخال أرقام عربية (٠-٩ و ۰-۹) بس.
  const allowed = /\[(?:٠-٩|۰-۹)\]/g;
  for (const name of ['manager.html', 'staff.html', 't.html', 'admin.html', 'signup.html', 'index.html']) {
    const html = await read(name);
    const cleaned = html.replace(allowed, '');
    const hits = cleaned.match(/[٠-٩۰-۹]+/g);
    assert.equal(hits, null, `${name}: فيه أرقام عربية (${hits?.slice(0, 5).join('، ')})`);
  }
});

// ───────────────────────────── ٢) مدة الجاهزية بالدقيقة
test('مدة الجاهزية بتتحول لدقائق (مش ثواني)', () => {
  assert.equal(readyMinutes(125), 2.1);
  assert.equal(readyMinutes(23), 0.4);
  assert.equal(readyMinutes(300), 5);
  assert.equal(readyMinutes(43770), 729.5);
  assert.equal(readyMinutes(null), null);
});

test('تقرير الفترة (طباعة) بيعرض المدة بالدقيقة', () => {
  const { html } = reportPrintHtml({
    range: ['today'],
    summary: { orders_today: 1, cancelled_today: 0, receipts_today: 1, collected_piasters: 12345, open_tables: 0 },
    orders: [{ id: 'o1', channel: 'table', table_label: '1', status: 'ready', created_at: '2026-01-01T10:00:00Z', ready_at: '2026-01-01T10:02:05Z', elapsed_seconds: 125, items: [] }]
  });
  assert.ok(html.includes('المدة بالدقائق'), 'عمود المدة بالدقائق');
  assert.ok(!html.includes('بالثواني') && !html.includes('ثانية'), 'مفيش ثواني');
  assert.ok(html.includes('2.1'), '125 ثانية = 2.1 دقيقة');
  assert.ok(html.includes('دقيقة'), 'وحدة الدقائق');
});

// ───────────────────────────── ٣) لوجو في علامة التبويب
test('كل صفحة فيها لوجو علامة التبويب (favicon)', () => {
  for (const [name, html] of [['manager.html', managerHtml], ['staff.html', staffHtml], ['t.html', menuHtml], ['index.html', indexHtml]]) {
    assert.ok(html.includes('rel="icon"'), `${name}: مفيش rel="icon"`);
    assert.ok(html.includes('/favicon.ico'), `${name}: مفيش favicon.ico`);
    assert.ok(html.includes('/favicon.svg'), `${name}: مفيش SVG favicon`);
  }
});

test('ملفات الأيقونة موجودة وشكلها صح', () => {
  for (const name of ['favicon.ico', 'favicon.png', 'favicon.svg', 'apple-touch-icon.png']) {
    const path = new URL(`../public/${name}`, import.meta.url);
    assert.ok(existsSync(path), `${name} مش موجود`);
    assert.ok(statSync(path).size > 500, `${name} بايظ/فاضي`);
  }
  // أيقونة التبويب الجديدة مأخوذة من علامة Lahza المرفقة، ومحدّثة كـ PNG وICO.
  assert.ok(statSync(new URL('../public/favicon.png', import.meta.url)).size > 20_000);
  assert.ok(statSync(new URL('../public/favicon.ico', import.meta.url)).size > 50_000);
});

test('تغيير PIN الكاشير/المطبخ يوضح شروط الستة أرقام ويضبط لوحة المفاتيح المناسبة', () => {
  assert.match(staffHtml, /6 أرقام بالضبط/);
  assert.match(staffHtml, /field\.inputMode = manager \? 'text' : 'numeric'/);
  assert.match(staffHtml, /field\.maxLength = manager \? 128 : 6/);
  assert.match(staffHtml, /اختار أي 6 أرقام/);
  assert.match(staffHtml, /التقييم إرشادي فقط/);
});

test('تقرير الفترة (طباعة) كمان فيه اللوجو', () => {
  const { html } = reportPrintHtml({
    range: ['today'],
    summary: { orders_today: 0, cancelled_today: 0, receipts_today: 0, collected_piasters: 0, open_tables: 0 },
    orders: []
  });
  assert.ok(html.includes('rel="icon"'), 'تقرير الطباعة مفيش favicon');
  assert.ok(html.includes('/favicon.png'), 'تقرير الطباعة مفيش favicon.png');
});
