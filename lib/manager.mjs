// لوحة المدير: إعدادات، منيو، ترابيزات، موظفين. (كلها manager بس)
// القاعدة: كل تحديث بيتحقق منه على السيرفر، وبنرجع الشكل الكامل بعد التعديل.
import { withTenant } from './db.mjs';
import { HttpError, json, readJson } from './http.mjs';
import { uuid, int, text, oneOf } from './validate.mjs';
import { asStaff } from './staff.mjs';
import { createStaffManagement } from './staff-management.mjs';
import { hashSecret } from './passwords.mjs';
import { randomBytes, randomInt } from 'node:crypto';
import { uploadImage } from './storage.mjs';
import { imageUrlOrNull, httpsUrlOrNull } from './asset-url.mjs';
import { subscriptionNotice as calculateSubscriptionNotice } from './subscription-notice.mjs';
import { hasColumn, selectOptional } from './optional-column.mjs';
import { reportRange, REPORT_BOUNDS } from './report-range.mjs';
import { reportCsv } from './report-csv.mjs';
import { reportXlsx, reportPrintHtml } from './report-formatted.mjs';

function money(v, field) {
  if (!Number.isInteger(v) || v < 0 || v > 100000000) throw new HttpError(422, 'invalid_field', { field });
  return v;
}
function sortVal(v, field) {
  if (v === undefined) return undefined;
  if (!Number.isInteger(v) || v < -9999 || v > 9999) throw new HttpError(422, 'invalid_field', { field });
  return v;
}


const MANAGER = ['manager'];
export const staffManagement = createStaffManagement(asStaff);

const HEX = /^#[0-9A-Fa-f]{6}$/;

function bool(v, field) {
  if (typeof v !== 'boolean') throw new HttpError(422, 'invalid_field', { field });
  return v;
}
function optText(v, field, max, allowNull = true) {
  if (v === null && allowNull) return null;
  if (v === undefined) return undefined;
  if (typeof v !== 'string') throw new HttpError(422, 'invalid_field', { field });
  const t = v.trim();
  if (!t && allowNull) return null;
  if (t.length > max) throw new HttpError(422, 'invalid_field', { field });
  if (t.length === 0 && !allowNull) throw new HttpError(422, 'invalid_field', { field });
  return t;
}
function color(v, field) {
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || !HEX.test(v)) throw new HttpError(422, 'invalid_field', { field });
  return v.toUpperCase();
}
// الجملة المميزة: سطر واحد في منيو العملاء (أي سطر جديد بيتحوّل لمسافة)
function taglineText(v) {
  const t = optText(v, 'tagline', 160);
  if (t === null || t === undefined) return t;
  return t.replace(/\s+/g, ' ').trim() || null;
}

async function loadSettings(c) {
  const r = (await c.query(`
    SELECT n.name, n.slug, n.status,
           s.logo_path, s.cover_path, s.color_primary, s.color_accent, s.tagline,
           s.tax_bps, s.service_bps,
           s.loyalty_enabled, s.loyalty_visits, s.loyalty_day_starts_hour,
           s.table_ordering, s.counter_ordering, s.kitchen_screen, s.pay_first,
           s.business_type, s.delivery_enabled, s.takeaway_enabled,
           s.pay_cash, s.pay_card, s.pay_wallet,
           s.instagram_url, s.facebook_url, s.tiktok_url, s.maps_url
    FROM app.tenants n JOIN app.tenant_settings s ON s.tenant_id = n.id`)).rows[0];
  return r;
}

// GET /api/s/:slug/settings
export async function getSettings(ctx) {
  return asStaff(ctx, MANAGER, async (c) => {
    return json(200, { settings: await loadSettings(c) });
  });
}

// PATCH /api/s/:slug/settings
export async function updateSettings(ctx) {
  const body = await readJson(ctx.request);
  return asStaff(ctx, MANAGER, async (c, s, tenantId) => {
    // اسم المطعم
    if (body.name !== undefined) {
      const name = text(body.name, 'name', 1, 80);
      await c.query('UPDATE app.tenants SET name = $1 WHERE id = $2', [name, tenantId]);
    }

    const sets = [];
    const vals = [];
    const set = (col, val) => { if (val !== undefined) { vals.push(val); sets.push(`${col} = $${vals.length}`); } };

    set('business_type', body.business_type === undefined ? undefined : oneOf(body.business_type, 'business_type', ['cafe', 'restaurant']));
    set('table_ordering', body.table_ordering === undefined ? undefined : bool(body.table_ordering, 'table_ordering'));
    set('counter_ordering', body.counter_ordering === undefined ? undefined : bool(body.counter_ordering, 'counter_ordering'));
    set('delivery_enabled', body.delivery_enabled === undefined ? undefined : bool(body.delivery_enabled, 'delivery_enabled'));
    set('takeaway_enabled', body.takeaway_enabled === undefined ? undefined : bool(body.takeaway_enabled, 'takeaway_enabled'));
    set('kitchen_screen', body.kitchen_screen === undefined ? undefined : bool(body.kitchen_screen, 'kitchen_screen'));
    set('pay_first', body.pay_first === undefined ? undefined : bool(body.pay_first, 'pay_first'));
    set('pay_cash', body.pay_cash === undefined ? undefined : bool(body.pay_cash, 'pay_cash'));
    set('pay_card', body.pay_card === undefined ? undefined : bool(body.pay_card, 'pay_card'));
    set('pay_wallet', body.pay_wallet === undefined ? undefined : bool(body.pay_wallet, 'pay_wallet'));
    set('loyalty_enabled', body.loyalty_enabled === undefined ? undefined : bool(body.loyalty_enabled, 'loyalty_enabled'));
    set('loyalty_visits', body.loyalty_visits === undefined ? undefined : int(body.loyalty_visits, 'loyalty_visits', 1, 50));
    set('loyalty_day_starts_hour', body.loyalty_day_starts_hour === undefined ? undefined : int(body.loyalty_day_starts_hour, 'loyalty_day_starts_hour', 0, 12));
    set('tax_bps', body.tax_bps === undefined ? undefined : int(body.tax_bps, 'tax_bps', 0, 3000));
    set('service_bps', body.service_bps === undefined ? undefined : int(body.service_bps, 'service_bps', 0, 3000));
    set('color_primary', color(body.color_primary, 'color_primary'));
    set('color_accent', color(body.color_accent, 'color_accent'));
    set('tagline', body.tagline === undefined ? undefined : taglineText(body.tagline));
    set('logo_path', imageUrlOrNull(body.logo_path, 'logo_path', tenantId, 'logo'));
    set('cover_path', imageUrlOrNull(body.cover_path, 'cover_path', tenantId, 'cover'));
    set('instagram_url', httpsUrlOrNull(body.instagram_url, 'instagram_url'));
    set('facebook_url', httpsUrlOrNull(body.facebook_url, 'facebook_url'));
    set('tiktok_url', httpsUrlOrNull(body.tiktok_url, 'tiktok_url'));
    set('maps_url', httpsUrlOrNull(body.maps_url, 'maps_url'));

    if (sets.length) {
      await c.query(`UPDATE app.tenant_settings SET ${sets.join(', ')} WHERE tenant_id = $${vals.length + 1}`, [...vals, tenantId]);
    }

    const after = await loadSettings(c);
    // لازم يبقى في طريقة طلب واحدة على الأقل (dine-in أو counter أو استلام من الفرع)
    if (!after.table_ordering && !after.counter_ordering && !after.takeaway_enabled) {
      throw new HttpError(422, 'invalid_field', { field: 'ordering_mode', message: 'لازم تفعيل الطلب من الترابيزة أو الكاونتر أو الاستلام من الفرع على الأقل' });
    }
    // لازم وسيلة دفع واحدة على الأقل
    if (!after.pay_cash && !after.pay_card && !after.pay_wallet) {
      throw new HttpError(422, 'invalid_field', { field: 'payment_method', message: 'لازم تفعيل وسيلة دفع واحدة على الأقل' });
    }

    await c.query(`INSERT INTO app.audit_log (tenant_id, staff_id, action, entity, entity_id, details)
                    VALUES ($1,$2,'settings.update','tenant',$1,$3)`, [tenantId, s.id, { keys: Object.keys(body).slice(0, 30) }]);

    return json(200, { settings: after });
  });
}

// POST /api/s/:slug/upload  { kind, filename, content_type, data_base64 }
// kind: logo | cover | item | category
export async function upload(ctx) {
  const body = await readJson(ctx.request, { maxBytes: 1024 * 1024 });
  return asStaff(ctx, MANAGER, async (c, s, tenantId) => {
    const kind = oneOf(body.kind, 'kind', ['logo', 'item', 'cover', 'category']);
    const filename = typeof body.filename === 'string' ? body.filename : 'image';
    const contentType = typeof body.content_type === 'string' ? body.content_type : '';
    const dataBase64 = typeof body.data_base64 === 'string' ? body.data_base64 : '';
    const out = await uploadImage({ tenantId, kind, filename, contentType, dataBase64 });
    await c.query(`INSERT INTO app.audit_log (tenant_id, staff_id, action, entity, entity_id, details)
                    VALUES ($1,$2,'image.upload','tenant',$1,$3)`, [tenantId, s.id, { kind, path: out.path }]);
    return json(201, out);
  });
}

// Manager-only, tenant-scoped; a missing end date means no notice.
export async function subscriptionNotice(ctx) {
  return asStaff(ctx, MANAGER, async c => {
    const result = await c.query('SELECT ends_at, checked_at FROM app.manager_subscription_end()');
    const row = result.rows[0];
    return json(200, {notice: row ? calculateSubscriptionNotice(row.ends_at,row.checked_at) : null});
  });
}

// ───────────────────────── المنيو (إدارة)
// GET /api/s/:slug/menu-admin
export async function getMenuAdmin(ctx) {
  return asStaff(ctx, MANAGER, async (c) => {
    // صورة القسم (image_path) عمود اختياري جاي مع migration 0030:
    // لو مش موجود، لوحة المنيو بتفتح عادي من غير الصور.
    const cats = await selectOptional(c, 'menu_categories', 'image_path', {
      with: 'SELECT id, name, sort, is_visible, image_path FROM app.menu_categories ORDER BY sort, name, id',
      without: 'SELECT id, name, sort, is_visible FROM app.menu_categories ORDER BY sort, name, id',
    });
    // is_special (عمود «الإعلان») اختياري جاي مع migration 0031.
    const items = await selectOptional(c, 'menu_items', 'is_special', {
      with: `SELECT id, category_id, name, name_en, description, price_piasters, image_path, is_visible, is_available, is_featured, is_special, sort
             FROM app.menu_items ORDER BY sort, name, id`,
      without: `SELECT id, category_id, name, name_en, description, price_piasters, image_path, is_visible, is_available, is_featured, false AS is_special, sort
             FROM app.menu_items ORDER BY sort, name, id`,
    });
    const groups = (await c.query('SELECT id, item_id, name, min_select, max_select, sort FROM app.option_groups ORDER BY sort, name, id')).rows;
    // price_piasters (السعر النهائي) عمود اختياري جاي مع migration 0032.
    const opts = await selectOptional(c, 'options', 'price_piasters', {
      with: 'SELECT id, group_id, name, price_delta_piasters, price_piasters, is_available, sort FROM app.options ORDER BY sort, name, id',
      without: 'SELECT id, group_id, name, price_delta_piasters, NULL::bigint AS price_piasters, is_available, sort FROM app.options ORDER BY sort, name, id',
    });
    const optionsOf = (gid) => opts.filter((o) => o.group_id === gid).map(({ group_id, ...o }) => o);
    const groupsOf = (iid) => groups.filter((g) => g.item_id === iid).map(({ item_id, ...g }) => ({ ...g, options: optionsOf(g.id) }));
    return json(200, {
      categories: cats.map((k) => ({
        ...k,
        items: items.filter((i) => i.category_id === k.id).map(({ category_id, ...i }) => ({ ...i, option_groups: groupsOf(i.id) })),
      })),
      uncategorized_items: [], // مش متوقع بسبب FK، بس للتأكد
    });
  });
}

// POST /api/s/:slug/categories  {name}
export async function createCategory(ctx) {
  const body = await readJson(ctx.request);
  return asStaff(ctx, MANAGER, async (c, s, tenantId) => {
    const name = text(body.name, 'name', 1, 60);
    const sort = body.sort === undefined ? 0 : sortVal(body.sort, 'sort');
    const imagePath = body.image_path === undefined ? null : imageUrlOrNull(body.image_path, 'image_path', tenantId, 'category');
    // صورة القسم محتاجة migration 0030 — من غيرها بنحفظ القسم عادي، بس من غير صورة.
    const catImage = await hasColumn(c, 'menu_categories', 'image_path');
    if (!catImage && imagePath) throw new HttpError(422, 'category_image_unavailable');
    const cols = ['tenant_id', 'name', 'sort'];
    const vals = [tenantId, name, sort];
    if (catImage) { cols.push('image_path'); vals.push(imagePath); }
    const placeholders = cols.map((_, i) => `$${i + 1}`).join(',');
    const r = await c.query(
      `INSERT INTO app.menu_categories (${cols.join(', ')}) VALUES (${placeholders}) RETURNING id, name, sort, is_visible${catImage ? ', image_path' : ''}`,
      vals
    );
    await c.query(`INSERT INTO app.audit_log (tenant_id, staff_id, action, entity, entity_id, details) VALUES ($1,$2,'category.create','category',$3,$4)`,
      [tenantId, s.id, r.rows[0].id, { name }]);
    return json(201, { category: r.rows[0] });
  });
}

// PATCH /api/s/:slug/categories/:id
export async function updateCategory(ctx) {
  const id = uuid(ctx.params.id, 'category_id');
  const body = await readJson(ctx.request);
  return asStaff(ctx, MANAGER, async (c, s, tenantId) => {
    const sets = [];
    const vals = [];
    const set = (col, val) => { if (val !== undefined) { vals.push(val); sets.push(`${col} = $${vals.length}`); } };
    set('name', body.name === undefined ? undefined : text(body.name, 'name', 1, 60));
    set('sort', sortVal(body.sort, 'sort'));
    set('is_visible', body.is_visible === undefined ? undefined : bool(body.is_visible, 'is_visible'));
    // صورة القسم محتاجة migration 0030 — من غيرها بنعدّل القسم عادي، بس من غير صورة.
    const catImage = await hasColumn(c, 'menu_categories', 'image_path');
    const imagePath = imageUrlOrNull(body.image_path, 'image_path', tenantId, 'category');
    if (!catImage && imagePath) throw new HttpError(422, 'category_image_unavailable');
    if (catImage) set('image_path', imagePath);
    if (!sets.length) throw new HttpError(422, 'invalid_field', { field: 'body' });
    const r = await c.query(`UPDATE app.menu_categories SET ${sets.join(', ')} WHERE id = $${vals.length + 1} RETURNING id, name, sort, is_visible${catImage ? ', image_path' : ''}`, [...vals, id]);
    if (!r.rowCount) throw new HttpError(404, 'category_not_found');
    return json(200, { category: r.rows[0] });
  });
}

// DELETE /api/s/:slug/categories/:id
export async function deleteCategory(ctx) {
  const id = uuid(ctx.params.id, 'category_id');
  return asStaff(ctx, MANAGER, async (c) => {
    try {
      const r = await c.query('DELETE FROM app.menu_categories WHERE id = $1 RETURNING id', [id]);
      if (!r.rowCount) throw new HttpError(404, 'category_not_found');
      return json(200, { ok: true });
    } catch (e) {
      if (e?.code === '23503') throw new HttpError(409, 'category_has_items');
      throw e;
    }
  });
}

// POST /api/s/:slug/items
export async function createItem(ctx) {
  const body = await readJson(ctx.request);
  return asStaff(ctx, MANAGER, async (c, s, tenantId) => {
    const categoryId = uuid(body.category_id, 'category_id');
    const name = text(body.name, 'name', 1, 80);
    const nameEn = body.name_en === undefined ? '' : text(body.name_en, 'name_en', 0, 80, '');
    const description = body.description === undefined ? '' : text(body.description, 'description', 0, 300, '');
    const price = money(body.price_piasters, 'price_piasters');
    const isVisible = body.is_visible === undefined ? true : bool(body.is_visible, 'is_visible');
    const isAvailable = body.is_available === undefined ? true : bool(body.is_available, 'is_available');
    const isFeatured = body.is_featured === undefined ? false : bool(body.is_featured, 'is_featured');
    const isSpecial = body.is_special === undefined ? false : bool(body.is_special, 'is_special');
    const sort = body.sort === undefined ? 0 : sortVal(body.sort, 'sort');
    const imagePath = body.image_path === undefined ? null : imageUrlOrNull(body.image_path, 'image_path', tenantId, 'item');

    // تأكد إن القسم تابع لنفس المطعم (RLS هتمنع، بس ندي رسالة أوضح)
    const cat = (await c.query('SELECT id FROM app.menu_categories WHERE id = $1', [categoryId])).rows[0];
    if (!cat) throw new HttpError(422, 'invalid_field', { field: 'category_id' });

    const hasSpecial = await hasColumn(c, 'menu_items', 'is_special');
    const cols = ['tenant_id', 'category_id', 'name', 'description', 'price_piasters', 'image_path', 'is_visible', 'is_available', 'is_featured'];
    const vals = [tenantId, categoryId, name, description, price, imagePath, isVisible, isAvailable, isFeatured];
    if (hasSpecial) { cols.push('is_special'); vals.push(isSpecial); }
    cols.push('sort', 'name_en');
    vals.push(sort, nameEn);
    const ph = vals.map((_, i) => `$${i + 1}`).join(',');
    const r = await c.query(`
      INSERT INTO app.menu_items (${cols.join(', ')}) VALUES (${ph})
      RETURNING id, category_id, name, name_en, description, price_piasters, image_path, is_visible, is_available, is_featured${hasSpecial ? ', is_special' : ', false AS is_special'}, sort`,
      vals
    );
    await c.query(`INSERT INTO app.audit_log (tenant_id, staff_id, action, entity, entity_id, details) VALUES ($1,$2,'item.create','menu_item',$3,$4)`,
      [tenantId, s.id, r.rows[0].id, { name, category_id: categoryId }]);
    return json(201, { item: { ...r.rows[0], option_groups: [] } });
  });
}

// PATCH /api/s/:slug/items/:id
export async function updateItem(ctx) {
  const id = uuid(ctx.params.id, 'item_id');
  const body = await readJson(ctx.request);
  return asStaff(ctx, MANAGER, async (c, s, tenantId) => {
    const sets = [];
    const vals = [];
    const set = (col, val) => { if (val !== undefined) { vals.push(val); sets.push(`${col} = $${vals.length}`); } };

    if (body.category_id !== undefined) {
      const categoryId = uuid(body.category_id, 'category_id');
      const cat = (await c.query('SELECT id FROM app.menu_categories WHERE id = $1', [categoryId])).rows[0];
      if (!cat) throw new HttpError(422, 'invalid_field', { field: 'category_id' });
      set('category_id', categoryId);
    }
    set('name', body.name === undefined ? undefined : text(body.name, 'name', 1, 80));
    set('name_en', body.name_en === undefined ? undefined : text(body.name_en, 'name_en', 0, 80, ''));
    set('description', body.description === undefined ? undefined : text(body.description, 'description', 0, 300, ''));
    set('price_piasters', body.price_piasters === undefined ? undefined : money(body.price_piasters, 'price_piasters'));
    set('image_path', imageUrlOrNull(body.image_path, 'image_path', tenantId, 'item'));
    set('is_visible', body.is_visible === undefined ? undefined : bool(body.is_visible, 'is_visible'));
    set('is_available', body.is_available === undefined ? undefined : bool(body.is_available, 'is_available'));
    set('is_featured', body.is_featured === undefined ? undefined : bool(body.is_featured, 'is_featured'));
    if (body.is_special !== undefined && await hasColumn(c, 'menu_items', 'is_special')) {
      set('is_special', bool(body.is_special, 'is_special'));
    }
    set('sort', sortVal(body.sort, 'sort'));

    if (!sets.length) throw new HttpError(422, 'invalid_field', { field: 'body' });
    const hasSpecial = await hasColumn(c, 'menu_items', 'is_special');
    const r = await c.query(
      `UPDATE app.menu_items SET ${sets.join(', ')} WHERE id = $${vals.length + 1}
       RETURNING id, category_id, name, name_en, description, price_piasters, image_path, is_visible, is_available, is_featured${hasSpecial ? ', is_special' : ', false AS is_special'}, sort`,
      [...vals, id]
    );
    if (!r.rowCount) throw new HttpError(404, 'item_not_found');
    return json(200, { item: r.rows[0] });
  });
}

// DELETE /api/s/:slug/items/:id
export async function deleteItem(ctx) {
  const id = uuid(ctx.params.id, 'item_id');
  return asStaff(ctx, MANAGER, async (c) => {
    try {
      const r = await c.query('DELETE FROM app.menu_items WHERE id = $1 RETURNING id', [id]);
      if (!r.rowCount) throw new HttpError(404, 'item_not_found');
      return json(200, { ok: true });
    } catch (e) {
      if (e?.code === '23503') throw new HttpError(409, 'item_has_orders');
      throw e;
    }
  });
}

// POST /api/s/:slug/items/:id/groups
export async function createOptionGroup(ctx) {
  const itemId = uuid(ctx.params.id, 'item_id');
  const body = await readJson(ctx.request);
  return asStaff(ctx, MANAGER, async (c, s, tenantId) => {
    const item = (await c.query('SELECT id FROM app.menu_items WHERE id = $1', [itemId])).rows[0];
    if (!item) throw new HttpError(404, 'item_not_found');
    const name = text(body.name, 'name', 1, 60);
    const minSelect = body.min_select === undefined ? 0 : int(body.min_select, 'min_select', 0, 20);
    const maxSelect = body.max_select === undefined ? 1 : int(body.max_select, 'max_select', 1, 20);
    if (maxSelect < minSelect) throw new HttpError(422, 'invalid_field', { field: 'max_select' });
    const sort = body.sort === undefined ? 0 : sortVal(body.sort, 'sort');
    const r = await c.query(`
      INSERT INTO app.option_groups (tenant_id, item_id, name, min_select, max_select, sort)
      VALUES ($1,$2,$3,$4,$5,$6)
      RETURNING id, item_id, name, min_select, max_select, sort`,
      [tenantId, itemId, name, minSelect, maxSelect, sort]
    );
    return json(201, { group: { ...r.rows[0], options: [] } });
  });
}

// PATCH /api/s/:slug/groups/:id
export async function updateOptionGroup(ctx) {
  const id = uuid(ctx.params.id, 'group_id');
  const body = await readJson(ctx.request);
  return asStaff(ctx, MANAGER, async (c) => {
    const existing = (await c.query('SELECT min_select, max_select FROM app.option_groups WHERE id = $1', [id])).rows[0];
    if (!existing) throw new HttpError(404, 'group_not_found');
    const minSelect = body.min_select === undefined ? existing.min_select : int(body.min_select, 'min_select', 0, 20);
    const maxSelect = body.max_select === undefined ? existing.max_select : int(body.max_select, 'max_select', 1, 20);
    if (maxSelect < minSelect) throw new HttpError(422, 'invalid_field', { field: 'max_select' });

    const sets = [];
    const vals = [];
    const set = (col, val) => { if (val !== undefined) { vals.push(val); sets.push(`${col} = $${vals.length}`); } };
    set('name', body.name === undefined ? undefined : text(body.name, 'name', 1, 60));
    if (body.min_select !== undefined) set('min_select', minSelect);
    if (body.max_select !== undefined) set('max_select', maxSelect);
    set('sort', sortVal(body.sort, 'sort'));
    if (!sets.length) throw new HttpError(422, 'invalid_field', { field: 'body' });

    const r = await c.query(`UPDATE app.option_groups SET ${sets.join(', ')} WHERE id = $${vals.length + 1}
      RETURNING id, item_id, name, min_select, max_select, sort`, [...vals, id]);
    return json(200, { group: r.rows[0] });
  });
}

// DELETE /api/s/:slug/groups/:id
export async function deleteOptionGroup(ctx) {
  const id = uuid(ctx.params.id, 'group_id');
  return asStaff(ctx, MANAGER, async (c) => {
    const r = await c.query('DELETE FROM app.option_groups WHERE id = $1 RETURNING id', [id]);
    if (!r.rowCount) throw new HttpError(404, 'group_not_found');
    return json(200, { ok: true });
  });
}

// POST /api/s/:slug/groups/:id/options
export async function createOption(ctx) {
  const groupId = uuid(ctx.params.id, 'group_id');
  const body = await readJson(ctx.request);
  return asStaff(ctx, MANAGER, async (c, s, tenantId) => {
    const g = (await c.query('SELECT id FROM app.option_groups WHERE id = $1', [groupId])).rows[0];
    if (!g) throw new HttpError(404, 'group_not_found');
    const name = text(body.name, 'name', 1, 60);
    const priceDelta = body.price_delta_piasters === undefined ? 0 : money(body.price_delta_piasters, 'price_delta_piasters');
    const hasPrice = await hasColumn(c, 'options', 'price_piasters');
    const finalPrice = body.price_piasters === undefined || body.price_piasters === null
      ? null
      : money(body.price_piasters, 'price_piasters');
    const isAvailable = body.is_available === undefined ? true : bool(body.is_available, 'is_available');
    const sort = body.sort === undefined ? 0 : sortVal(body.sort, 'sort');
    const cols = ['tenant_id', 'group_id', 'name', 'price_delta_piasters'];
    const vals = [tenantId, groupId, name, priceDelta];
    if (hasPrice) { cols.push('price_piasters'); vals.push(finalPrice); }
    cols.push('is_available', 'sort');
    vals.push(isAvailable, sort);
    const ph = vals.map((_, i) => `$${i + 1}`).join(',');
    const r = await c.query(`
      INSERT INTO app.options (${cols.join(', ')}) VALUES (${ph})
      RETURNING id, group_id, name, price_delta_piasters, ${hasPrice ? 'price_piasters' : 'NULL::bigint AS price_piasters'}, is_available, sort`,
      vals
    );
    return json(201, { option: r.rows[0] });
  });
}

// PATCH /api/s/:slug/options/:id
export async function updateOption(ctx) {
  const id = uuid(ctx.params.id, 'option_id');
  const body = await readJson(ctx.request);
  return asStaff(ctx, MANAGER, async (c) => {
    const sets = [];
    const vals = [];
    const set = (col, val) => { if (val !== undefined) { vals.push(val); sets.push(`${col} = $${vals.length}`); } };
    set('name', body.name === undefined ? undefined : text(body.name, 'name', 1, 60));
    set('price_delta_piasters', body.price_delta_piasters === undefined ? undefined : money(body.price_delta_piasters, 'price_delta_piasters'));
    if (body.price_piasters !== undefined && await hasColumn(c, 'options', 'price_piasters')) {
      set('price_piasters', body.price_piasters === null ? null : money(body.price_piasters, 'price_piasters'));
    }
    set('is_available', body.is_available === undefined ? undefined : bool(body.is_available, 'is_available'));
    set('sort', sortVal(body.sort, 'sort'));
    if (!sets.length) throw new HttpError(422, 'invalid_field', { field: 'body' });
    const hasPrice = await hasColumn(c, 'options', 'price_piasters');
    const r = await c.query(`UPDATE app.options SET ${sets.join(', ')} WHERE id = $${vals.length + 1}
      RETURNING id, group_id, name, price_delta_piasters, ${hasPrice ? 'price_piasters' : 'NULL::bigint AS price_piasters'}, is_available, sort`, [...vals, id]);
    if (!r.rowCount) throw new HttpError(404, 'option_not_found');
    return json(200, { option: r.rows[0] });
  });
}

// DELETE /api/s/:slug/options/:id
export async function deleteOption(ctx) {
  const id = uuid(ctx.params.id, 'option_id');
  return asStaff(ctx, MANAGER, async (c) => {
    const r = await c.query('DELETE FROM app.options WHERE id = $1 RETURNING id', [id]);
    if (!r.rowCount) throw new HttpError(404, 'option_not_found');
    return json(200, { ok: true });
  });
}

// Slice C1: إدارة الأسماء فقط. روابط الترابيزات لا تتغير عند إعادة التسمية.
export async function listTables(ctx) {
  return asStaff(ctx, MANAGER, async (c) => {
    const r = await c.query(`SELECT t.id, t.label, t.active, t.token, t.kind,
      EXISTS (SELECT 1 FROM app.table_sessions s WHERE s.table_id = t.id AND s.status = 'open') AS has_open_session
      FROM app.dining_tables t
      ORDER BY t.kind, (CASE WHEN t.label ~ '^[0-9]+$' THEN t.label::int ELSE NULL END) NULLS LAST, t.sort, t.label, t.id`);
    return json(200, { tables: r.rows });
  });
}

// إضافة ترابيزات بالعدد: الأرقام بتتولّد لوحدها (1، 2، 3…) من غير ما المدير يكتب أسماء.
// الأرقام المأخوذة بتتخطّى عشان ما يحصلش تعارض مع ترابيزة موجودة.
async function nextFreeLabels(c, tenantId, count) {
  const used = new Set((await c.query(
    'SELECT label FROM app.dining_tables WHERE tenant_id = $1',
    [tenantId])).rows.map(r => String(r.label)));
  const labels = [];
  for (let n = 1; labels.length < count && n < 10000; n++) {
    const label = String(n);
    if (used.has(label)) continue;
    used.add(label);
    labels.push(label);
  }
  return labels;
}

export async function createTable(ctx) {
  const body = await readJson(ctx.request);
  return asStaff(ctx, MANAGER, async (c, staff, tenantId) => {
    const kind = body.kind === undefined ? 'table' : oneOf(body.kind, 'kind', ['table', 'pickup']);
    if (kind === 'pickup') {
      const enabled = (await c.query('SELECT takeaway_enabled FROM app.tenant_settings')).rows[0]?.takeaway_enabled;
      if (!enabled) throw new HttpError(409, 'takeaway_disabled');
    }
    // العدد: توليد أرقام تلقائي بدل أسماء يدوية.
    if (body.count !== undefined) {
      const count = int(body.count, 'count', 1, 60);
      const labels = await nextFreeLabels(c, tenantId, count);
      if (!labels.length) throw new HttpError(409, 'table_limit_reached');
      const created = [];
      for (const label of labels) {
        const r = await c.query(`INSERT INTO app.dining_tables (tenant_id, label, kind, sort)
          VALUES ($1, $2, $3, $4) RETURNING id, label, active, token, kind`, [tenantId, label, kind, Number(label) || 0]);
        created.push(r.rows[0]);
        await c.query(`INSERT INTO app.audit_log (tenant_id, staff_id, action, entity, entity_id, details)
          VALUES ($1,$2,'table.create','dining_table',$3,$4)`, [tenantId, staff.id, r.rows[0].id, { label, kind }]);
      }
      return json(201, { tables: created });
    }
    const label = text(body.label, 'label', 1, 20);
    const r = await c.query(`INSERT INTO app.dining_tables (tenant_id, label, kind)
      VALUES ($1, $2, $3) RETURNING id, label, active, token, kind`, [tenantId, label, kind]);
    await c.query(`INSERT INTO app.audit_log (tenant_id, staff_id, action, entity, entity_id, details)
      VALUES ($1,$2,'table.create','dining_table',$3,$4)`, [tenantId, staff.id, r.rows[0].id, { label, kind }]);
    return json(201, { table: r.rows[0] });
  });
}

export async function renameTable(ctx) {
  const id = uuid(ctx.params.id, 'table_id');
  const body = await readJson(ctx.request);
  return asStaff(ctx, MANAGER, async (c, staff, tenantId) => {
    const label = text(body.label, 'label', 1, 20);
    const r = await c.query(`UPDATE app.dining_tables SET label = $1 WHERE id = $2
      RETURNING id, label, active, token`, [label, id]);
    if (!r.rowCount) throw new HttpError(404, 'table_not_found');
    await c.query(`INSERT INTO app.audit_log (tenant_id, staff_id, action, entity, entity_id, details)
      VALUES ($1,$2,'table.rename','dining_table',$3,$4)`, [tenantId, staff.id, id, { label }]);
    return json(200, { table: r.rows[0] });
  });
}

// منع تعطيل ترابيزة عليها جلسة، والقفل ينسّق مع فتح الجلسة في الكاشير.
export async function setTableActive(ctx) {
  const id = uuid(ctx.params.id, 'table_id');
  const body = await readJson(ctx.request);
  return asStaff(ctx, MANAGER, async (c, staff, tenantId) => {
    const active = bool(body.active, 'active');
    const table = (await c.query('SELECT id FROM app.dining_tables WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!table) throw new HttpError(404, 'table_not_found');
    if (!active) {
      const open = await c.query("SELECT 1 FROM app.table_sessions WHERE table_id = $1 AND status = 'open'", [id]);
      if (open.rowCount) throw new HttpError(409, 'table_has_open_session');
    }
    const r = await c.query('UPDATE app.dining_tables SET active = $1 WHERE id = $2 RETURNING id, label, active, token', [active, id]);
    await c.query(`INSERT INTO app.audit_log (tenant_id, staff_id, action, entity, entity_id, details)
      VALUES ($1,$2,'table.active','dining_table',$3,$4)`, [tenantId, staff.id, id, { active }]);
    return json(200, { table: r.rows[0] });
  });
}

// فترات تقويمية بحدود منتصف الليل بتوقيت القاهرة، والتحصيل حسب وقت الفاتورة.
const ORDER_COLUMNS = `o.id, o.channel, o.status, o.created_at, o.ready_at, o.pickup_number, t.label AS table_label,
  CASE WHEN o.ready_at IS NOT NULL THEN floor(extract(epoch FROM (o.ready_at - o.created_at)))::int ELSE NULL END AS elapsed_seconds,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('name', i.name_snapshot, 'qty', i.quantity) ORDER BY i.line_no)
    FROM app.order_items i WHERE i.order_id = o.id), '[]'::jsonb) AS items`;
const ORDER_JOINS = `FROM app.orders o LEFT JOIN app.table_sessions ts ON ts.id = o.session_id
  LEFT JOIN app.dining_tables t ON t.id = ts.table_id CROSS JOIN ${REPORT_BOUNDS} d`;

async function dashboardSummary(c, range) {
  return (await c.query(`SELECT
      (SELECT count(*)::int FROM app.orders o CROSS JOIN ${REPORT_BOUNDS} d WHERE o.created_at >= d.start_at AND o.created_at < d.end_at) AS orders_today,
      (SELECT count(*)::int FROM app.orders o CROSS JOIN ${REPORT_BOUNDS} d WHERE o.created_at >= d.start_at AND o.created_at < d.end_at AND o.status = 'cancelled') AS cancelled_today,
      (SELECT count(*)::int FROM app.receipts r CROSS JOIN ${REPORT_BOUNDS} d WHERE r.issued_at >= d.start_at AND r.issued_at < d.end_at) AS receipts_today,
      (SELECT coalesce(sum(r.total_piasters), 0)::bigint FROM app.receipts r CROSS JOIN ${REPORT_BOUNDS} d WHERE r.issued_at >= d.start_at AND r.issued_at < d.end_at) AS collected_piasters,
      (SELECT count(*)::int FROM app.table_sessions s WHERE s.status = 'open') AS open_tables`, range)).rows[0];
}

export async function dashboard(ctx) {
  const range = reportRange(ctx.url.searchParams);
  return asStaff(ctx, MANAGER, async c => {
    const summary = await dashboardSummary(c, range);
    const slowest = (await c.query(`SELECT ${ORDER_COLUMNS} ${ORDER_JOINS}
      WHERE o.created_at >= d.start_at AND o.created_at < d.end_at AND o.ready_at IS NOT NULL AND o.status <> 'cancelled'
      ORDER BY o.ready_at - o.created_at DESC, o.id DESC LIMIT 1`, range)).rows[0] ?? null;
    return json(200, { summary, slowest, timezone: 'Africa/Cairo' });
  });
}

export async function dashboardOrders(ctx) {
  const raw = ctx.url.searchParams.get('offset') ?? '0';
  if (!/^\d{1,6}$/.test(raw)) throw new HttpError(422, 'invalid_field', { field: 'offset' });
  const offset = Number(raw);
  const range = reportRange(ctx.url.searchParams);
  return asStaff(ctx, MANAGER, async c => {
    const rows = (await c.query(`SELECT ${ORDER_COLUMNS} ${ORDER_JOINS}
      WHERE o.created_at >= d.start_at AND o.created_at < d.end_at
      ORDER BY o.created_at DESC, o.id DESC LIMIT 51 OFFSET $4`, [...range, offset])).rows;
    return json(200, { orders: rows.slice(0, 50), has_more: rows.length > 50, next_offset: offset + 50 });
  });
}

// Report exports are manager-only; reject oversized exports instead of silently truncating.
export async function dashboardExport(ctx) {
  const range = reportRange(ctx.url.searchParams);
  const format = ctx.url.searchParams.get('format') ?? 'csv';
  if (!['csv', 'xlsx', 'print'].includes(format)) throw new HttpError(422, 'invalid_format');
  return asStaff(ctx, MANAGER, async c => {
    const rows = (await c.query(`SELECT ${ORDER_COLUMNS} ${ORDER_JOINS}
      WHERE o.created_at >= d.start_at AND o.created_at < d.end_at
      ORDER BY o.created_at DESC, o.id DESC LIMIT 5001`, range)).rows;
    if (rows.length > 5000) throw new HttpError(422, 'export_too_large');
    const summary = await dashboardSummary(c, range);
    if (format === 'xlsx') {
      const body = await reportXlsx({range, summary, orders:rows});
      return new Response(body, {status:200, headers:{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="lahza-report.xlsx"','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
    }
    if (format === 'print') {
      const {html,nonce} = reportPrintHtml({range, summary, orders:rows});
      return new Response(html, {status:200, headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':`default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`}});
    }
    const body = reportCsv({range,summary,orders:rows});
    return new Response(body, {status:200, headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="lahza-report.csv"','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  });
}
