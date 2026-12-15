// بيانات تجريبية محلية فقط. ممنوع الاتصال بقاعدة خارجية أو قاعدة إنتاج.
// الاستخدام: npm run seed
import { randomBytes, randomInt } from 'node:crypto';
import pg from 'pg';
import { requireDisposableDb } from '../lib/disposable-db.mjs';
import { closeDb } from '../lib/db.mjs';
import { createDemoTenant } from './fixtures.mjs';

requireDisposableDb(process.env,['ADMIN_DATABASE_URL','APP_DATABASE_URL']);
const admin = new pg.Pool({connectionString:process.env.ADMIN_DATABASE_URL,max:1});
const createFixtureTenant = params => admin.query('SELECT app.create_tenant($1,$2,$3,$4,$5,$6,$7,$8) AS id',params);

const pin = () => { let p; do { p = String(randomInt(100000, 1000000)); } while (/^(\d)\1{5}$/.test(p)); return p; };
const pass = () => randomBytes(9).toString('base64url');
const suffix = randomBytes(2).toString('hex');

try {
for (const [slug, name, colors, tax, service] of [
  [`demo-cafe-${suffix}`, 'كافيه تجريبي', ['#4C1D95', '#EC4899'], 0, 0],
  [`demo-resto-${suffix}`, 'مطعم تجريبي', ['#7C2D12', '#F59E0B'], 1400, 1200],
]) {
  const creds = { managerSecret: pass(), cashierPin: pin(), kitchenPin: pin() };
  const t = await createDemoTenant({ slug, name, colors, tax_bps: tax, service_bps: service, pay_first: slug.startsWith('demo-resto'), createFixtureTenant, ...creds });
  console.log(`\n■ ${name}  (slug: ${slug})`);
  console.log(`  المدير:  login=manager  password=${creds.managerSecret}  (هيطلب تغييره أول دخول)`);
  console.log(`  الكاشير: login=cashier  PIN=${creds.cashierPin}`);
  console.log(`  المطبخ:  login=kitchen  PIN=${creds.kitchenPin}`);
  for (const tb of t.tables) console.log(`  ترابيزة ${tb.label}: /api/t/${tb.token}`);
}
} finally {
  await Promise.all([admin.end(),closeDb()]);
}
