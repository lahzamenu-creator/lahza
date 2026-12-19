// استيراد المنيو بالذكاء الاصطناعي — الموديل بيطلع مسودة، والمدير هو اللي يعتمدها.
//
// القاعدة الذهبية: مستحيل حاجة تنشر منيو من غير مراجعة. الاستخراج بيحفظ
// مسودة (pending_review) في جدول مستقل، والمنيو الحقيقي مش بيتلمس لحد ما
// المدير يضغط "اعتماد".
import { HttpError, json, readJson } from './http.mjs';
import { uuid } from './validate.mjs';
import { asStaff } from './staff.mjs';
import { extractMenu, hasAnyProvider, ENGINE_LABEL } from './ai-menu.mjs';

const MANAGER = ['manager'];

const MAX_TEXT = 20000;
// صورة المنيو بتبعت base64 من المتصفح (بعد تصغيرها) — الحد 5 ميجا Stay under
// the 4.5MB request limit of the serverless function.
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_BODY_BYTES = 6 * 1024 * 1024;
const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/heic', 'image/heif']);

function draftView(row) {
  return {
    id: row.id,
    status: row.status,
    source: row.source,
    provider: row.provider,
    engine: row.provider === 'local' ? ENGINE_LABEL.local : (ENGINE_LABEL[row.provider] || row.provider),
    created_at: row.created_at,
    reviewed_at: row.reviewed_at,
    categories: Array.isArray(row.payload) ? row.payload : [],
  };
}

// GET /api/s/:slug/menu-imports
export async function listDrafts(ctx) {
  return asStaff(ctx, MANAGER, async (c) => {
    const rows = (await c.query(
      `SELECT id, status, source, provider, payload, created_at, reviewed_at
       FROM app.menu_import_drafts WHERE tenant_id = app.current_tenant()
       ORDER BY created_at DESC LIMIT 20`
    )).rows;
    return json(200, { drafts: rows.map(draftView) });
  });
}

// POST /api/s/:slug/menu-imports  { text } | { image: { mime, data } }
export async function createDraft(ctx) {
  const body = await readJson(ctx.request, { maxBytes: MAX_BODY_BYTES });
  return asStaff(ctx, MANAGER, async (c, s, tenantId) => {
    const text = typeof body.text === 'string' ? body.text.slice(0, MAX_TEXT) : '';
    const image = body.image && typeof body.image === 'object' ? body.image : null;

    let mime = null;
    let data = null;
    if (image) {
      mime = String(image.mime || '').toLowerCase();
      data = String(image.data || '');
      if (!IMAGE_MIMES.has(mime)) throw new HttpError(422, 'invalid_field', { field: 'image.mime' });
      if (!data) throw new HttpError(422, 'invalid_field', { field: 'image.data' });
      if (data.length > MAX_IMAGE_BYTES) throw new HttpError(413, 'image_too_large');
      data = data.replace(/^data:[^;]+;base64,/, '');
    }
    if (!text.trim() && !data) throw new HttpError(422, 'invalid_field', { field: 'text' });

    let result;
    try {
      result = await extractMenu({ text, image: data ? { mime, data } : null });
    } catch (error) {
      throw new HttpError(502, 'menu_extract_failed', { detail: String(error?.message || error).slice(0, 300) });
    }
    if (!result.categories.length) throw new HttpError(422, 'menu_empty');

    const provider = result.fallback ? 'local' : result.provider;
    const inserted = (await c.query(
      `INSERT INTO app.menu_import_drafts (tenant_id, created_by, status, source, provider, raw_text, payload)
       VALUES ($1,$2,'pending_review',$3,$4,$5,$6) RETURNING id, status, source, provider, payload, created_at, reviewed_at`,
      [tenantId, s.id, result.source, provider, text ? text.slice(0, MAX_TEXT) : null, JSON.stringify(result.categories)]
    )).rows[0];

    await c.query(
      `INSERT INTO app.audit_log (tenant_id, staff_id, action, entity, entity_id, details)
       VALUES ($1,$2,'menu_import.draft','menu_import_draft',$3,$4)`,
      [tenantId, s.id, inserted.id, { provider: result.provider, categories: result.categories.length, items: result.categories.reduce((n, c) => n + c.items.length, 0) }]
    );

    return json(201, {
      draft: draftView(inserted),
      provider: result.provider,
      engine: result.provider === 'local' ? ENGINE_LABEL.local : (ENGINE_LABEL[result.provider] || result.provider),
      fallback: Boolean(result.fallback),
    });
  });
}

// PATCH /api/s/:slug/menu-imports/:id  — تعديل المسودة قبل الاعتماد
export async function updateDraft(ctx) {
  const id = uuid(ctx.params.id, 'draft_id');
  const body = await readJson(ctx.request);
  return asStaff(ctx, MANAGER, async (c) => {
    const row = (await c.query(
      `SELECT id, status, payload FROM app.menu_import_drafts
       WHERE id = $1 AND tenant_id = app.current_tenant()`, [id]
    )).rows[0];
    if (!row) throw new HttpError(404, 'draft_not_found');
    if (row.status !== 'pending_review') throw new HttpError(409, 'draft_not_pending');

    const categories = Array.isArray(body.categories) ? body.categories : null;
    if (!categories) throw new HttpError(422, 'invalid_field', { field: 'categories' });

    const cleaned = [];
    for (const cat of categories.slice(0, 40)) {
      const name = String(cat?.name ?? '').trim().slice(0, 60);
      if (!name) continue;
      const items = [];
      for (const item of (Array.isArray(cat.items) ? cat.items : []).slice(0, 200)) {
        const itemName = String(item?.name ?? '').trim().slice(0, 80);
        if (!itemName) continue;
        const description = String(item?.description ?? '').trim().slice(0, 300);
        const price = Number(item?.price_piasters);
        items.push({
          name: itemName,
          description,
          price_piasters: Number.isFinite(price) && price > 0 ? Math.min(Math.round(price), 100000000) : 0,
        });
      }
      if (!items.length) continue;
      cleaned.push({ name, items });
    }
    if (!cleaned.length) throw new HttpError(422, 'menu_empty');

    const updated = (await c.query(
      `UPDATE app.menu_import_drafts SET payload = $2 WHERE id = $1 AND tenant_id = app.current_tenant()
       RETURNING id, status, source, provider, payload, created_at, reviewed_at`,
      [id, JSON.stringify(cleaned)]
    )).rows[0];
    return json(200, { draft: draftView(updated) });
  });
}

// POST /api/s/:slug/menu-imports/:id/approve — هنا بس المنيو ينزل للناس
export async function approveDraft(ctx) {
  const id = uuid(ctx.params.id, 'draft_id');
  return asStaff(ctx, MANAGER, async (c, s, tenantId) => {
    const row = (await c.query(
      `SELECT id, status, payload FROM app.menu_import_drafts
       WHERE id = $1 AND tenant_id = app.current_tenant()`, [id]
    )).rows[0];
    if (!row) throw new HttpError(404, 'draft_not_found');
    if (row.status === 'approved') throw new HttpError(409, 'draft_already_approved');
    if (row.status !== 'pending_review') throw new HttpError(409, 'draft_not_pending');

    const categories = Array.isArray(row.payload) ? row.payload : [];
    if (!categories.length) throw new HttpError(422, 'menu_empty');

    // القسم بنفس الاسم بيتحدّث (مش بنعمل duplicates)، والصنف بنفس الاسم
    // جوّه القسم بيتحدّث كمان — عشان الاستيراد يحدّث المنيو بدل ما يكرّره.
    const existing = (await c.query('SELECT id, name FROM app.menu_categories')).rows;
    const byName = new Map(existing.map((r) => [String(r.name).trim(), r.id]));
    const itemsByCategory = new Map();   // categoryId -> Map(lowercase name -> item id)

    const created = { categories: 0, items: 0, updated: 0 };
    for (const cat of categories) {
      const name = String(cat?.name ?? '').trim().slice(0, 60);
      if (!name) continue;
      let categoryId = byName.get(name);
      if (!categoryId) {
        const inserted = (await c.query(
          `INSERT INTO app.menu_categories (tenant_id, name, sort) VALUES ($1,$2,$3) RETURNING id`,
          [tenantId, name, (existing.length + created.categories) * 10]
        )).rows[0];
        categoryId = inserted.id;
        byName.set(name, categoryId);
        created.categories += 1;
      }
      if (!itemsByCategory.has(categoryId)) {
        const rows = (await c.query(
          'SELECT id, name FROM app.menu_items WHERE category_id = $1', [categoryId]
        )).rows;
        itemsByCategory.set(categoryId, new Map(rows.map((r) => [String(r.name).trim().toLowerCase(), r.id])));
      }
      const known = itemsByCategory.get(categoryId);
      for (const item of (Array.isArray(cat.items) ? cat.items : [])) {
        const itemName = String(item?.name ?? '').trim().slice(0, 80);
        if (!itemName) continue;
        const description = String(item?.description ?? '').trim().slice(0, 300);
        const price = Number(item?.price_piasters);
        const pricePiasters = Number.isFinite(price) && price > 0 ? Math.min(Math.round(price), 100000000) : 0;
        const key = itemName.toLowerCase();
        const existingId = known.get(key);
        if (existingId) {
          await c.query(
            `UPDATE app.menu_items SET description = $2, price_piasters = $3 WHERE id = $1`,
            [existingId, description, pricePiasters]
          );
          created.updated += 1;
          continue;
        }
        const inserted = (await c.query(
          `INSERT INTO app.menu_items (tenant_id, category_id, name, description, price_piasters, is_visible, is_available)
           VALUES ($1,$2,$3,$4,$5,true,true) RETURNING id`,
          [tenantId, categoryId, itemName, description, pricePiasters]
        )).rows[0];
        known.set(key, inserted.id);
        created.items += 1;
      }
    }

    await c.query(
      `UPDATE app.menu_import_drafts SET status = 'approved', reviewed_at = now() WHERE id = $1`,
      [id]
    );
    await c.query(
      `INSERT INTO app.audit_log (tenant_id, staff_id, action, entity, entity_id, details)
       VALUES ($1,$2,'menu_import.approve','menu_import_draft',$3,$4)`,
      [tenantId, s.id, id, created]
    );
    return json(200, { ok: true, created });
  });
}

// DELETE /api/s/:slug/menu-imports/:id — ارمي المسودة من غير ما تنشر
export async function discardDraft(ctx) {
  const id = uuid(ctx.params.id, 'draft_id');
  return asStaff(ctx, MANAGER, async (c, s, tenantId) => {
    const row = (await c.query(
      `SELECT id, status FROM app.menu_import_drafts WHERE id = $1 AND tenant_id = app.current_tenant()`, [id]
    )).rows[0];
    if (!row) throw new HttpError(404, 'draft_not_found');
    if (row.status !== 'pending_review') throw new HttpError(409, 'draft_not_pending');
    await c.query(
      `UPDATE app.menu_import_drafts SET status = 'discarded', reviewed_at = now() WHERE id = $1`, [id]
    );
    await c.query(
      `INSERT INTO app.audit_log (tenant_id, staff_id, action, entity, entity_id, details)
       VALUES ($1,$2,'menu_import.discard','menu_import_draft',$3,'{}'::jsonb)`,
      [tenantId, s.id, id]
    );
    return json(200, { ok: true });
  });
}

// GET /api/s/:slug/menu-import-status — هل فيه موديل مفعّل؟
export async function importStatus(ctx) {
  return asStaff(ctx, MANAGER, async () => {
    return json(200, { ai_available: hasAnyProvider() });
  });
}
