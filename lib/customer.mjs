// API العميل: كل حاجة بتبدأ من توكن الترابيزة (/api/t/:token).
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { withTenant, withoutTenant } from './db.mjs';
import { HttpError, json, readJson, setCookie } from './http.mjs';
import { sign, verify } from './tokens.mjs';
import { isLocked, recordFailure, clearFailures } from './ratelimit.mjs';
import { parseLines, priceLines, insertOrder, loadOrders, loadOrder, parseNote, assignPickupNumber } from './orders.mjs';
import { text, oneOf, idempotencyKey } from './validate.mjs';
import { selectOptional } from './optional-column.mjs';

const SEAT_TTL = 12 * 3600;
const CUSTOMER_TTL = 365 * 24 * 3600;
const custCookieName = (tenantId) => `lz_c_${tenantId.replace(/-/g, '').slice(0, 12)}`;

async function resolve(token) {
  const r = await withoutTenant((c) => c.query('SELECT * FROM app.resolve_table($1)', [token]));
  const row = r.rows[0];
  if (!row) throw new HttpError(404, 'table_not_found');
  if (row.tenant_status === 'suspended') throw new HttpError(403, 'restaurant_unavailable');
  return { tenantId: row.tenant_id, tableId: row.table_id };
}

// العميل الضيف: id عشوائي في كوكي، عشان نعرف طلباته وماحدش يكرر طلب بالغلط.
// fallback (اختياري): لو الكوكي لسه مش اتبع، بنستخدمه بدل رقم عشوائي.
// بنستخدمه في الطلب الذاتي عشان لو الرد ضاع في الشبكة والعميل بعت تاني بنفس
// مفتاح التكرار، الطلب ميتكررش (نفس البصمة = نفس الطلب).
function guest(ctx, fallback) {
  const g = ctx.cookies.lz_g;
  if (g && /^[a-f0-9]{32}$/.test(g)) return { key: g, set: [] };
  const key = fallback && /^[a-f0-9]{32}$/.test(fallback) ? fallback : randomBytes(16).toString('hex');
  return { key, set: [setCookie('lz_g', key, { maxAgeSeconds: 2 * 365 * 24 * 3600 })] };
}

// بصمة ثابتة من مفتاح التكرار: نفس المفتاح = نفس بصمة الضيف = نفس الطلب.
function pickupGuestKey(idem) {
  return createHash('sha256').update(`takeaway:${idem}`).digest('hex').slice(0, 32);
}

function seatFrom(ctx, tenantId, tableId) {
  const s = verify('seat', ctx.cookies.lz_seat);
  return s && s.t === tenantId && s.tb === tableId ? s.s : null;
}

function customerFrom(ctx, tenantId) {
  const p = verify('customer', ctx.cookies[custCookieName(tenantId)]);
  return p && p.t === tenantId ? p.c : null;
}

async function openSession(c, tableId) {
  return (await c.query("SELECT id, join_code FROM app.table_sessions WHERE table_id = $1 AND status = 'open'", [tableId])).rows[0] ?? null;
}

// لازم يكون قاعد على جلسة مفتوحة دلوقتي (مش جلسة قديمة اتقفلت)
async function requireSeat(c, ctx, tenantId, tableId, { lock = false } = {}) {
  const seatSession = seatFrom(ctx, tenantId, tableId);
  const open = lock
    ? (await c.query("SELECT id, join_code FROM app.table_sessions WHERE table_id = $1 AND status = 'open' FOR SHARE", [tableId])).rows[0]
    : await openSession(c, tableId);
  if (!open) throw new HttpError(409, 'table_closed');
  if (!seatSession || seatSession !== open.id) throw new HttpError(403, 'join_required');
  return open.id;
}

// GET /api/t/:token — المنيو والشكل وحالة الترابيزة
export async function menu(ctx) {
  const { tenantId, tableId } = await resolve(ctx.params.token);
  // بنبعت كوكي الضيف من أول زيارة: كده الطلب الذاتي (من غير كود ترابيزة)
  // يبقى عنده هوية ثابتة من بدري، ولو الرد ضاع في الشبكة يقدر يبعت تاني
  // بنفس مفتاح التكرار من غير ما الطلب يتكرّر.
  const gk = guest(ctx);
  const data = await withTenant(tenantId, async (c) => {
    const brand = (await c.query(`
      SELECT n.name, n.slug, s.logo_path, s.cover_path, s.color_primary, s.color_accent, s.table_ordering, s.pay_first,
             s.takeaway_enabled, s.loyalty_enabled, s.loyalty_visits, s.instagram_url, s.facebook_url, s.tiktok_url, s.maps_url,
             s.tagline
      FROM app.tenants n JOIN app.tenant_settings s ON s.tenant_id = n.id`)).rows[0];
    const table = (await c.query('SELECT label, kind FROM app.dining_tables WHERE id = $1', [tableId])).rows[0];
    const open = await openSession(c, tableId);
    // صورة القسم (image_path) عمود اختياري جاي مع migration 0030.
    // لو الداتابيز لسه ما اتطبقتش عليه، المنيو بيفتح عادي من غير الصورة.
    const cats = await selectOptional(c, 'menu_categories', 'image_path', {
      with: 'SELECT id, name, image_path FROM app.menu_categories WHERE is_visible ORDER BY sort, name',
      without: 'SELECT id, name FROM app.menu_categories WHERE is_visible ORDER BY sort, name',
    });
    // is_special (عمود «الإعلان») اختياري جاي مع migration 0031.
    // لو الداتابيز لسه ما اتطبقتش عليه، المنيو بيفتح عادي من غير إعلانات.
    const items = await selectOptional(c, 'menu_items', 'is_special', {
      with: `SELECT id, category_id, name, name_en, description, price_piasters, image_path, is_available, is_featured, is_special
             FROM app.menu_items WHERE is_visible ORDER BY sort, name`,
      without: `SELECT id, category_id, name, name_en, description, price_piasters, image_path, is_available, is_featured, false AS is_special
             FROM app.menu_items WHERE is_visible ORDER BY sort, name`,
    });
    const groups = (await c.query('SELECT id, item_id, name, min_select, max_select FROM app.option_groups ORDER BY sort, name')).rows;
    // price_piasters (السعر النهائي للاختيار) عمود اختياري جاي مع migration 0032.
    const opts = await selectOptional(c, 'options', 'price_piasters', {
      with: 'SELECT id, group_id, name, price_delta_piasters, price_piasters, is_available FROM app.options ORDER BY sort, name',
      without: 'SELECT id, group_id, name, price_delta_piasters, NULL::bigint AS price_piasters, is_available FROM app.options ORDER BY sort, name',
    });
    // آخر طلب من نفس الموبايل (كوكي الضيف مش رقم التليفون، عشان محدش يشوف طلبات غيره)
    const g = ctx.cookies.lz_g;
    // نقطة الاستلام: آخر طلب ذاتي للعميل نفسه. صفحة الترابيزة: آخر طلب على الترابيزة.
    const pickupPage = table.kind === 'pickup';
    const lastFilter = pickupPage ? "channel = 'takeaway'" : 'session_id IS DISTINCT FROM $2';
    const lastParams = pickupPage ? [g] : [g, open?.id ?? null];
    const last = /^[a-f0-9]{32}$/.test(g || '') ? (await c.query(`
      SELECT oi.menu_item_id AS item_id, oi.name_snapshot AS name, oi.quantity AS qty, oi.options_snapshot AS options
      FROM app.order_items oi WHERE oi.order_id = (
        SELECT id FROM app.orders WHERE guest_key = $1 AND status <> 'cancelled' AND ${lastFilter}
        ORDER BY created_at DESC LIMIT 1) ORDER BY oi.line_no`, lastParams)).rows : [];
    const cid = customerFrom(ctx, tenantId);
    const loyalty = cid && brand.loyalty_enabled ? (await c.query(`SELECT
      (SELECT count(*)::int FROM app.loyalty_visits WHERE customer_id = $1 AND reward_id IS NULL) AS visits,
      EXISTS (SELECT 1 FROM app.loyalty_rewards WHERE customer_id = $1 AND status = 'available') AS reward`, [cid])).rows[0] : null;
    return { brand, table, open, cats, items, groups, opts, last, loyalty };
  });

  const seat = seatFrom(ctx, tenantId, tableId);
  const optionsOf = (gid) => data.opts.filter((o) => o.group_id === gid).map(({ group_id, ...o }) => o);
  const groupsOf = (iid) => data.groups.filter((g) => g.item_id === iid).map(({ item_id, ...g }) => ({ ...g, options: optionsOf(g.id) }));
  const { slug, ...brand } = data.brand;

  return json(200, {
    restaurant: brand,
    table: { label: data.table.label, kind: data.table.kind, open: !!data.open, joined: !!data.open && seat === data.open.id },
    customer: { registered: !!customerFrom(ctx, tenantId) },
    last_order: data.last,
    loyalty: data.loyalty,
    menu: data.cats.map((k) => ({
      ...k,
      items: data.items.filter((i) => i.category_id === k.id).map(({ category_id, ...i }) => ({ ...i, option_groups: groupsOf(i.id) })),
    })).filter((k) => k.items.length),
  }, gk.set);
}

// حالة عامة فقط: لا نرسل الكود أو بيانات الجلسة.
export async function tableStatus(ctx) {
  const { tenantId, tableId } = await resolve(ctx.params.token);
  return withTenant(tenantId, async (c) => json(200, { open: !!(await openSession(c, tableId)) }));
}

// فتح صفحة المنيو يطلب انتباه الكاشير، لكنه لا يفتح جلسة ولا يكشف الكود.
export async function tableVisit(ctx) {
  await readJson(ctx.request);
  const { tenantId, tableId } = await resolve(ctx.params.token);
  return withTenant(tenantId, async (c) => {
    // نفس القفل المستخدم عند فتح الجلسة وتعطيل الترابيزة.
    const table = await c.query('SELECT id FROM app.dining_tables WHERE id = $1 AND active FOR UPDATE', [tableId]);
    if (!table.rowCount) throw new HttpError(404, 'table_not_found');
    const enabled = (await c.query('SELECT table_ordering FROM app.tenant_settings')).rows[0]?.table_ordering;
    if (enabled && !(await openSession(c, tableId))) {
      await c.query(`INSERT INTO app.table_visit_alerts AS a (tenant_id, table_id, requested_at, handled_at)
        VALUES ($1, $2, now(), NULL)
        ON CONFLICT (tenant_id, table_id) DO UPDATE SET requested_at = now(), handled_at = NULL
        WHERE a.requested_at < now() - interval '30 seconds'`, [tenantId, tableId]);
    }
    return json(200, { ok: true });
  });
}

// POST /api/t/:token/join {code}
export async function join(ctx) {
  const body = await readJson(ctx.request);
  const code = typeof body.code === 'string' ? body.code : '';
  const { tenantId, tableId } = await resolve(ctx.params.token);
  const g = guest(ctx);
  const gKey = `join:g:${tableId}:${g.key}`;
  const MAX_CODE_FAILS = 30;

  const result = await withTenant(tenantId, async (c) => {
    if (await isLocked(c, gKey)) return { status: 429 };
    const open = (await c.query(
      "SELECT id, join_code, code_locked FROM app.table_sessions WHERE table_id = $1 AND status = 'open' FOR UPDATE", [tableId])).rows[0];
    if (!open) return { status: 409 };
    // A previous concurrent attempt may have locked this guest while we waited.
    if (await isLocked(c, gKey)) return { status: 429 };
    if (open.code_locked) return { status: 410 };
    const ok = /^\d{4}$/.test(code) && timingSafeEqual(Buffer.from(code), Buffer.from(open.join_code));
    if (!ok) {
      await recordFailure(c, tenantId, gKey, 5, 5);
      await c.query(`UPDATE app.table_sessions SET failed_joins = failed_joins + 1,
                     code_locked = failed_joins + 1 >= $2 WHERE id = $1`, [open.id, MAX_CODE_FAILS]);
      return { status: 403 };
    }
    await clearFailures(c, gKey);
    return { status: 200, sessionId: open.id };
  });

  if (result.status === 429) return json(429, { error: 'too_many_attempts' }, g.set);
  if (result.status === 409) return json(409, { error: 'table_closed' }, g.set);
  if (result.status === 410) return json(410, { error: 'code_expired' }, g.set);
  if (result.status === 403) return json(403, { error: 'wrong_code' }, g.set);
  const seat = sign('seat', { t: tenantId, tb: tableId, s: result.sessionId }, SEAT_TTL);
  return json(200, { joined: true }, [...g.set, setCookie('lz_seat', seat, { maxAgeSeconds: SEAT_TTL })]);
}

// POST /api/t/:token/orders {items, note, idempotency_key}
export async function placeOrder(ctx) {
  const body = await readJson(ctx.request);
  const lines = parseLines(body.items);
  const note = parseNote(body.note);
  const idem = idempotencyKey(body.idempotency_key);
  const { tenantId, tableId } = await resolve(ctx.params.token);
  const g = guest(ctx);
  if (g.set.length) throw new HttpError(403, 'join_required'); // من غير كوكي ضيف = ماعملش join

  const out = await withTenant(tenantId, async (c) => {
    const s = (await c.query('SELECT table_ordering FROM app.tenant_settings')).rows[0];
    if (!s.table_ordering) throw new HttpError(403, 'table_ordering_disabled');
    const sessionId = await requireSeat(c, ctx, tenantId, tableId, { lock: true });
    const priced = await priceLines(c, lines);
    const r = await insertOrder(c, {
      tenantId, channel: 'table', sessionId, customerId: customerFrom(ctx, tenantId),
      guestKey: g.key, idempotencyKey: idem, note, lines: priced,
    });
    return { ...r, order: await loadOrder(c, r.orderId) };
  });
  return json(out.duplicate ? 200 : 201, { order: out.order, duplicate: out.duplicate });
}

// POST /api/t/:token/takeaway — طلب ذاتي (استلام من الفرع)
// من غير كود ومن غير جلسة: العميل بيطلب وبيستلم من الكاونتر.
// رقم الاستلام (pickup_number) هو اللي بيورّيه للعميل والكاشير.
// الطلب بيتسجل بحالة 'submitted' زي أي طلب تاني: الكاشير بيقبّله (أو بياخد
// الدفع لو الإعداد pay-first مفعّل) وبعدين المطبخ بيحضّر.
export async function placeTakeaway(ctx) {
  const body = await readJson(ctx.request);
  const lines = parseLines(body.items);
  const note = parseNote(body.note);
  const idem = idempotencyKey(body.idempotency_key);
  const { tenantId } = await resolve(ctx.params.token);
  // أول طلب من غير كوكي ضيف: البصمة بتتحسب من مفتاح التكرار، فإعادة المحاولة
  // بعد ضياع الشبكة بترجع نفس الطلب بدل ما تعمل طلب تاني.
  const g = guest(ctx, pickupGuestKey(idem));

  const out = await withTenant(tenantId, async (c) => {
    const s = (await c.query('SELECT takeaway_enabled FROM app.tenant_settings')).rows[0];
    if (!s?.takeaway_enabled) throw new HttpError(403, 'takeaway_disabled');
    const priced = await priceLines(c, lines);
    const r = await insertOrder(c, {
      tenantId, channel: 'takeaway', customerId: customerFrom(ctx, tenantId),
      guestKey: g.key, idempotencyKey: idem, note, lines: priced, status: 'submitted',
    });
    // رقم الاستلام بيتحسب بس لو الطلب اتسجل فعلاً (مش على إعادة المحاولة).
    if (!r.duplicate) await assignPickupNumber(c, r.orderId);
    return { ...r, order: await loadOrder(c, r.orderId) };
  });
  return json(out.duplicate ? 200 : 201, { order: out.order, duplicate: out.duplicate, pickup_number: out.order?.pickup_number ?? null }, g.set);
}

// GET /api/t/:token/takeaway — طلبات العميل الذاتي وحالتها
export async function takeawayOrders(ctx) {
  const { tenantId } = await resolve(ctx.params.token);
  const g = ctx.cookies.lz_g;
  const orders = await withTenant(tenantId, async (c) => {
    if (!/^[a-f0-9]{32}$/.test(g || '')) return [];
    return loadOrders(c, "o.guest_key = $1 AND o.channel = 'takeaway'", [g]);
  });
  return json(200, { orders });
}

// GET /api/t/:token/session — طلبات الترابيزة وحالتها
export async function session(ctx) {
  const { tenantId, tableId } = await resolve(ctx.params.token);
  const orders = await withTenant(tenantId, async (c) => {
    const sessionId = await requireSeat(c, ctx, tenantId, tableId);
    return loadOrders(c, 'o.session_id = $1', [sessionId]);
  });
  return json(200, { orders });
}

// POST /api/t/:token/calls {kind}
export async function call(ctx) {
  const body = await readJson(ctx.request);
  const kind = oneOf(body.kind, 'kind', ['call_waiter', 'request_bill']);
  const { tenantId, tableId } = await resolve(ctx.params.token);
  await withTenant(tenantId, async (c) => {
    const sessionId = await requireSeat(c, ctx, tenantId, tableId);
    await c.query(`
      INSERT INTO app.service_calls (tenant_id, table_id, session_id, kind) VALUES ($1,$2,$3,$4)
      ON CONFLICT (tenant_id, table_id, kind) WHERE status = 'open' DO NOTHING`,
      [tenantId, tableId, sessionId, kind]);
  });
  return json(200, { ok: true });
}

// POST /api/t/:token/customer {phone, nickname, accepts_offers}
// لو الرقم موجود قبل كده مابنغيرش اسمه ولا بنرجّع بياناته (محدش يعرف مين مسجل برقم مين).
export async function registerCustomer(ctx) {
  const body = await readJson(ctx.request);
  const phone = text(body.phone, 'phone', 11, 11);
  if (!/^01[0125][0-9]{8}$/.test(phone)) throw new HttpError(422, 'invalid_field', { field: 'phone' });
  const nickname = text(body.nickname, 'nickname', 1, 40);
  const offers = body.accepts_offers === true;
  const { tenantId, tableId } = await resolve(ctx.params.token);
  const g = guest(ctx);

  const customerId = await withTenant(tenantId, async (c) => {
    // نقطة الاستلام (تيك أواي): مفيش جلسة ولا كود ترابيزة — الـ QR نفسه هو
    // اللي بيفتح الصفحة، فالعميل يقدر يسجّل من غير ما يقعد على ترابيزة.
    const kind = (await c.query('SELECT kind FROM app.dining_tables WHERE id = $1', [tableId])).rows[0]?.kind;
    const pickup = kind === 'pickup';
    const sessionId = pickup ? null : await requireSeat(c, ctx, tenantId, tableId, { lock: true });
    await c.query(`INSERT INTO app.customers (tenant_id, phone, nickname, accepts_offers) VALUES ($1,$2,$3,$4)
                   ON CONFLICT (tenant_id, phone) DO NOTHING`, [tenantId, phone, nickname, offers]);
    const id = (await c.query('SELECT id FROM app.customers WHERE phone = $1', [phone])).rows[0].id;
    // طلباته اللي فاتت تتحسب له
    if (pickup) {
      await c.query(`UPDATE app.orders SET customer_id = $1 WHERE channel = 'takeaway' AND guest_key = $2 AND customer_id IS NULL`,
        [id, g.key]);
    } else {
      await c.query('UPDATE app.orders SET customer_id = $1 WHERE session_id = $2 AND guest_key = $3 AND customer_id IS NULL',
        [id, sessionId, g.key]);
    }
    return id;
  });
  const token = sign('customer', { t: tenantId, c: customerId }, CUSTOMER_TTL);
  return json(200, { registered: true }, [...g.set, setCookie(custCookieName(tenantId), token, { maxAgeSeconds: CUSTOMER_TTL })]);
}
