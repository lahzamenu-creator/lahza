// منطق الطلبات والفواتير المشترك بين العميل والكاشير.
// قاعدة ثابتة: الأسعار بتتحسب هنا من الداتابيز. أي سعر جاي من التليفون بيتجاهل.
import { HttpError } from './http.mjs';
import { hasColumn } from './optional-column.mjs';
import { uuid, int, text } from './validate.mjs';

const MAX_LINES = 30;

export function parseLines(raw) {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_LINES) {
    throw new HttpError(422, 'invalid_field', { field: 'items' });
  }
  return raw.map((l, i) => {
    if (!l || typeof l !== 'object') throw new HttpError(422, 'invalid_field', { field: `items[${i}]` });
    const optionIds = l.option_ids ?? [];
    if (!Array.isArray(optionIds) || optionIds.length > 20) throw new HttpError(422, 'invalid_field', { field: `items[${i}].option_ids` });
    const ids = optionIds.map((o) => uuid(o, `items[${i}].option_ids`));
    if (new Set(ids).size !== ids.length) throw new HttpError(422, 'invalid_field', { field: `items[${i}].option_ids` });
    return { itemId: uuid(l.item_id, `items[${i}].item_id`), qty: int(l.qty, `items[${i}].qty`, 1, 20), optionIds: ids };
  });
}

// بيرجع سطور جاهزة للحفظ بالأسعار الحقيقية، أو يرفض بسبب واضح.
// allowHidden: طلب الكاونتر (الكاشير) — الصنف المخفي من منيو العميل يفضل قابل للطلب.
// الافتراضي (طلب العميل): لازم الصنف يكون ظاهر في منيو العميل.
// `is_available` (خلص/غير متاح) مستقل عن الظهور في الحالتين.
export async function priceLines(c, lines, { allowHidden = false } = {}) {
  const itemIds = [...new Set(lines.map((l) => l.itemId))];
  const optionIds = [...new Set(lines.flatMap((l) => l.optionIds))];

  const items = new Map((await c.query(`
    SELECT i.id, i.name, i.price_piasters, i.is_available
    FROM app.menu_items i
    JOIN app.menu_categories k ON k.tenant_id = i.tenant_id AND k.id = i.category_id
    WHERE i.id = ANY($1) ${allowHidden ? '' : 'AND i.is_visible AND k.is_visible'}`, [itemIds])).rows.map((r) => [r.id, r]));

  const groups = (await c.query(
    'SELECT id, item_id, name, min_select, max_select FROM app.option_groups WHERE item_id = ANY($1)', [itemIds])).rows;

  // price_piasters اختياري (migration 0032): لو العمود مش موجود نقرأ من غيره.
  const options = new Map((await c.query(
    `SELECT id, group_id, name, price_delta_piasters, ${await hasColumn(c, 'options', 'price_piasters') ? 'price_piasters' : 'NULL::bigint AS price_piasters'}, is_available
     FROM app.options WHERE id = ANY($1)`,
    [optionIds.length ? optionIds : ['00000000-0000-0000-0000-000000000000']])).rows.map((r) => [r.id, r]));

  return lines.map((l) => {
    const item = items.get(l.itemId);
    if (!item) throw new HttpError(422, 'item_not_found', { item_id: l.itemId });
    if (!item.is_available) throw new HttpError(409, 'item_unavailable', { item_id: l.itemId, name: item.name });

    const itemGroups = groups.filter((g) => g.item_id === l.itemId);
    const counts = new Map(itemGroups.map((g) => [g.id, 0]));
    const chosen = l.optionIds.map((id) => {
      const o = options.get(id);
      if (!o || !counts.has(o.group_id)) throw new HttpError(422, 'option_not_found', { option_id: id });
      if (!o.is_available) throw new HttpError(409, 'option_unavailable', { option_id: id, name: o.name });
      counts.set(o.group_id, counts.get(o.group_id) + 1);
      return o;
    });
    for (const g of itemGroups) {
      const n = counts.get(g.id);
      if (n < g.min_select || n > g.max_select) throw new HttpError(422, 'option_rules', { group: g.name, min: g.min_select, max: g.max_select });
    }

    // الاختيار اللي له سعر نهائي بيستبدل سعر الصنف الأساسي؛ غيره بيزيد فرقه.
    const unit = chosen.reduce((s, o) => {
      const delta = o.price_piasters === null || o.price_piasters === undefined
        ? o.price_delta_piasters
        : o.price_piasters - item.price_piasters;
      return s + delta;
    }, item.price_piasters);
    return {
      menuItemId: item.id,
      name: item.name,
      unit,
      qty: l.qty,
      total: unit * l.qty,
      options: chosen.map((o) => ({
        group: itemGroups.find((g) => g.id === o.group_id).name,
        name: o.name,
        price_piasters: (o.price_piasters === null || o.price_piasters === undefined)
          ? o.price_delta_piasters
          : o.price_piasters - item.price_piasters,
      })),
    };
  });
}

// إدخال الطلب. لو نفس الطلب اتبعت قبل كده (نفس المفتاح) بيرجع القديم من غير تكرار.
export async function insertOrder(c, { tenantId, channel, sessionId = null, customerId = null, guestKey, idempotencyKey, note, lines, status = 'submitted' }) {
  const subtotal = lines.reduce((s, l) => s + l.total, 0);
  const ins = await c.query(`
    INSERT INTO app.orders (tenant_id, channel, session_id, customer_id, guest_key, idempotency_key, status, note, subtotal_piasters)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
    ON CONFLICT (tenant_id, guest_key, idempotency_key) DO NOTHING
    RETURNING id`, [tenantId, channel, sessionId, customerId, guestKey, idempotencyKey, status, note, subtotal]);

  if (ins.rowCount === 0) {
    const existing = await c.query('SELECT id FROM app.orders WHERE guest_key = $1 AND idempotency_key = $2', [guestKey, idempotencyKey]);
    return { orderId: existing.rows[0].id, duplicate: true };
  }
  const orderId = ins.rows[0].id;
  for (const [n, l] of lines.entries()) {
    await c.query(`
      INSERT INTO app.order_items (tenant_id, order_id, line_no, menu_item_id, name_snapshot, unit_price_piasters, quantity, options_snapshot, line_total_piasters)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [tenantId, orderId, n, l.menuItemId, l.name, l.unit, l.qty, JSON.stringify(l.options), l.total]);
  }
  return { orderId, duplicate: false };
}

export async function loadOrders(c, where, params, { limit = 300 } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 301) throw new Error('invalid order limit');
  const orders = (await c.query(`
    SELECT o.id, o.channel, o.status, o.note, o.subtotal_piasters, o.created_at, o.updated_at, o.pickup_number,
           to_char(o.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS page_created_at,
           o.session_id, o.customer_id, cu.nickname AS customer_name, t.label AS table_label,
           EXISTS (SELECT 1 FROM app.receipts r WHERE r.order_id = o.id) AS paid,
           (SELECT o.subtotal_piasters + round(o.subtotal_piasters * s2.service_bps / 10000.0)
              + round((o.subtotal_piasters + round(o.subtotal_piasters * s2.service_bps / 10000.0)) * s2.tax_bps / 10000.0)
            FROM app.tenant_settings s2 WHERE s2.tenant_id = o.tenant_id)::int AS due_piasters
    FROM app.orders o
    LEFT JOIN app.customers cu ON cu.tenant_id = o.tenant_id AND cu.id = o.customer_id
    LEFT JOIN app.table_sessions s ON s.tenant_id = o.tenant_id AND s.id = o.session_id
    LEFT JOIN app.dining_tables t ON t.tenant_id = s.tenant_id AND t.id = s.table_id
    WHERE ${where}
    ORDER BY o.created_at, o.id
    LIMIT ${limit}`, params)).rows;
  if (!orders.length) return [];
  const items = (await c.query(`
    SELECT order_id, name_snapshot AS name, quantity AS qty, unit_price_piasters, line_total_piasters, options_snapshot AS options
    FROM app.order_items WHERE order_id = ANY($1) ORDER BY line_no`, [orders.map((o) => o.id)])).rows;
  return orders.map((o) => ({ ...o, items: items.filter((i) => i.order_id === o.id).map(({ order_id, ...i }) => i) }));
}

// Bounded complete session load. Call under the session lock: never silently invoice a prefix.
export async function loadSessionOrders(c, sessionId) {
  const all = []; let last = null;
  for (;;) {
    const params = [sessionId];
    let where = "o.session_id = $1 AND o.status <> 'cancelled'";
    if (last) { params.push(last.page_created_at, last.id); where += ' AND (o.created_at,o.id) > ($2::timestamptz,$3::uuid)'; }
    const page = await loadOrders(c, where, params, {limit: 301});
    if (all.length + page.length > 3000) throw new HttpError(409, 'session_order_limit');
    all.push(...page);
    if (page.length < 301) return all;
    last = page.at(-1);
  }
}

export const loadOrder = async (c, id) => (await loadOrders(c, 'o.id = $1', [id]))[0];

// رقم الاستلام: بيتسلسل لكل مطعم (زي رقم الفاتورة بس منفصل).
// بيتحسب بعد ما الطلب يتسجل فعلاً، عشان إعادة المحاولة بعد ضياع الشبكة
// ما تاخدش رقم وتخلي فيه فجوة في التسلسل.
export async function assignPickupNumber(c, orderId) {
  const n = (await c.query("SELECT app.next_number('pickup') AS n")).rows[0].n;
  await c.query('UPDATE app.orders SET pickup_number = $1 WHERE id = $2', [n, orderId]);
  return Number(n);
}

export function parseNote(v) {
  return text(v, 'note', 0, 300, '');
}

// إصدار الفاتورة + تسجيل الزيارة، في نفس الـ transaction.
// الحسبة: الخدمة على (الإجمالي − الخصم)، والضريبة على (الإجمالي − الخصم + الخدمة).
export async function issueReceipt(c, { tenantId, staff, orders, sessionId = null, orderId = null, paymentMethod, discount, customerId, tableLabel, channel = null, pickupNumber = null }) {
  const settings = (await c.query('SELECT tax_bps, service_bps FROM app.tenant_settings')).rows[0];
  const tenant = (await c.query('SELECT name FROM app.tenants')).rows[0];
  const subtotal = orders.reduce((s, o) => s + o.subtotal_piasters, 0);
  if (discount > subtotal) throw new HttpError(422, 'discount_too_large');
  const base = subtotal - discount;
  const service = Math.round((base * settings.service_bps) / 10000);
  const tax = Math.round(((base + service) * settings.tax_bps) / 10000);
  const total = base + service + tax;
  const number = (await c.query("SELECT app.next_number('receipt') AS n")).rows[0].n;

  const snapshot = {
    restaurant: tenant.name,
    table: tableLabel ?? null,
    // قناة الطلب ورقم الاستلام: عشان الفاتورة تطبع صح ("استلام من الفرع · رقم ٧")
    // من غير ما نخزّن ترابيزة وهمية.
    channel: channel ?? orders[0]?.channel ?? null,
    pickup_number: pickupNumber ?? orders[0]?.pickup_number ?? null,
    cashier: staff.display_name,
    lines: orders.flatMap((o) => o.items.map((i) => ({ name: i.name, qty: i.qty, unit_piasters: i.unit_price_piasters, total_piasters: i.line_total_piasters, options: i.options }))),
    rates: { tax_bps: settings.tax_bps, service_bps: settings.service_bps },
  };

  const receipt = (await c.query(`
    INSERT INTO app.receipts (tenant_id, number, session_id, order_id, customer_id, payment_method,
      subtotal_piasters, discount_piasters, service_piasters, tax_piasters, total_piasters, snapshot, issued_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
    RETURNING id, number, issued_at, subtotal_piasters, discount_piasters, service_piasters, tax_piasters, total_piasters, payment_method, snapshot`,
    [tenantId, number, sessionId, orderId, customerId, paymentMethod, subtotal, discount, service, tax, total, snapshot, staff.id])).rows[0];

  const visit = (await c.query('SELECT * FROM app.record_visit($1)', [receipt.id])).rows[0] ?? null;

  await c.query(`INSERT INTO app.audit_log (tenant_id, staff_id, action, entity, entity_id, details)
                 VALUES ($1,$2,'receipt.issue','receipt',$3,$4)`,
    [tenantId, staff.id, receipt.id, { number, total, discount }]);

  return {
    receipt,
    loyalty: visit && { counted: visit.counted, visits_in_cycle: visit.visits_in_cycle, visits_required: visit.visits_required, reward_earned: !!visit.reward_id },
  };
}
