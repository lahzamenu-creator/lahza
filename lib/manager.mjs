// لوحة المدير: إعدادات، منيو، ترابيزات، موظفين. (كلها manager بس)
// القاعدة: كل تحديث بيتحقق منه على السيرفر، وبنرجع الشكل الكامل بعد التعديل.
import { withTenant } from './db.mjs';
import { HttpError, json, readJson } from './http.mjs';
import { uuid, int, text, oneOf } from './validate.mjs';
import { asStaff } from './staff.mjs';
import { hashSecret } from './passwords.mjs';
import { randomBytes, randomInt } from 'node:crypto';
import { uploadImage } from './storage.mjs';

const MANAGER = ['manager'];

const HEX = /^#[0-9A-Fa-f]{6}$/;
const URL_RE = /^https:\/\/.+/;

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
function httpUrlOrNull(v, field) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  if (typeof v !== 'string' || v.length > 500 || !URL_RE.test(v)) throw new HttpError(422, 'invalid_field', { field });
  return v;
}
function color(v, field) {
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || !HEX.test(v)) throw new HttpError(422, 'invalid_field', { field });
  return v.toUpperCase();
}

async function loadSettings(c) {
  const r = (await c.query(`
    SELECT n.name, n.slug, n.status,
           s.logo_path, s.color_primary, s.color_accent,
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
    set('logo_path', body.logo_path === undefined ? undefined : optText(body.logo_path, 'logo_path', 500));
    set('instagram_url', httpUrlOrNull(body.instagram_url, 'instagram_url'));
    set('facebook_url', httpUrlOrNull(body.facebook_url, 'facebook_url'));
    set('tiktok_url', httpUrlOrNull(body.tiktok_url, 'tiktok_url'));
    set('maps_url', httpUrlOrNull(body.maps_url, 'maps_url'));

    if (sets.length) {
      await c.query(`UPDATE app.tenant_settings SET ${sets.join(', ')} WHERE tenant_id = $${vals.length + 1}`, [...vals, tenantId]);
    }

    const after = await loadSettings(c);
    // لازم يبقى في طريقة طلب واحدة على الأقل (dine-in أو counter)
    if (!after.table_ordering && !after.counter_ordering) {
      throw new HttpError(422, 'invalid_field', { field: 'ordering_mode', message: 'لازم تفعيل الطلب من الترابيزة أو الكاونتر على الأقل' });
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
// kind: logo | item
export async function upload(ctx) {
  const body = await readJson(ctx.request, { maxBytes: 1024 * 1024 });
  return asStaff(ctx, MANAGER, async (c, s, tenantId) => {
    const kind = oneOf(body.kind, 'kind', ['logo', 'item']);
    const filename = typeof body.filename === 'string' ? body.filename : 'image';
    const contentType = typeof body.content_type === 'string' ? body.content_type : '';
    const dataBase64 = typeof body.data_base64 === 'string' ? body.data_base64 : '';
    const out = await uploadImage({ tenantId, kind, filename, contentType, dataBase64 });
    await c.query(`INSERT INTO app.audit_log (tenant_id, staff_id, action, entity, entity_id, details)
                    VALUES ($1,$2,'image.upload','tenant',$1,$3)`, [tenantId, s.id, { kind, path: out.path }]);
    return json(201, out);
  });
}
