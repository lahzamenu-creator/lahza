// الاتصال بالداتابيز. كل شغل المطعم بيعدي من withTenant: transaction + تحديد المطعم.
import pg from 'pg';
import { pgConfig } from './pg-config.mjs';

pg.types.setTypeParser(20, (v) => Number(v)); // bigint → number (القروش أقل بكتير من الحد الآمن)

let appPool, platformPool;
const max = () => Number(process.env.PG_POOL_MAX || 3);

const appDb = () => (appPool ??= new pg.Pool({
  ...pgConfig(process.env.APP_DATABASE_URL, 'APP_DATABASE_URL'),
  max: max(),
  // لا تستنى للأبد: لو الب pooled connections مش راجعة، ارمي خطأ واضح بدل ما الطلب يعلق.
  connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS || 10000),
}));
const platformDb = () => (platformPool ??= new pg.Pool({
  ...pgConfig(process.env.PLATFORM_DATABASE_URL, 'PLATFORM_DATABASE_URL'),
  max: max(),
  connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS || 10000),
}));

async function tx(pool, fn, tenantId) {
  const c = await pool.connect();
  // العميل ينضاف للـ pool تاني بس لو الـ transaction اتقفل صح.
  // لو الـ connection اتقفلت/الترانزاكشن اتلغت، بنرمي العميل بعيد (مش بنرجّعه للـ pool)
  // عشان ما يحصلش "current transaction is aborted" على طلبات تانية بالصدفة.
  let clean = false;
  try {
    await c.query('BEGIN');
    if (tenantId) await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    const out = await fn(c);
    await c.query('COMMIT');
    clean = true;
    return out;
  } catch (e) {
    await c.query('ROLLBACK').then(() => { clean = true; }).catch(() => {});
    throw e;
  } finally {
    c.release(clean ? undefined : new Error('lahza: connection discarded (transaction not closed)'));
  }
}

export const withTenant = (tenantId, fn) => {
  if (!tenantId) throw new Error('withTenant: tenantId مطلوب');
  return tx(appDb(), fn, tenantId);
};
// من غير مطعم: لدوال التحويل (resolve_table / resolve_tenant) بس.
export const withoutTenant = (fn) => tx(appDb(), fn, null);
export const withPlatform = (fn) => tx(platformDb(), fn, null);

export async function closeDb() {
  await Promise.all([appPool?.end(), platformPool?.end()]);
  appPool = platformPool = undefined;
}
