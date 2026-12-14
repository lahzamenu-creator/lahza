// رفع الصور (لوجو / صور أصناف). الإنتاج: Supabase Storage. المحلي: public/uploads.
// بنرجع URL جاهز يتحط في logo_path / image_path.
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from './http.mjs';

const ALLOWED = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};
const MAX_BYTES = 512 * 1024; // 512KB

function safeName(name) {
  return String(name || 'image').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').slice(0, 60) || 'image';
}

export async function uploadImage({ tenantId, kind, filename, contentType, dataBase64 }) {
  const ext = ALLOWED[contentType];
  if (!ext) throw new HttpError(422, 'unsupported_image_type', { allowed: Object.keys(ALLOWED) });
  if (typeof dataBase64 !== 'string' || !dataBase64) throw new HttpError(422, 'invalid_field', { field: 'data_base64' });

  let buf;
  try { buf = Buffer.from(dataBase64, 'base64'); } catch { throw new HttpError(422, 'invalid_field', { field: 'data_base64' }); }
  if (!buf.length || buf.length > MAX_BYTES) throw new HttpError(422, 'image_too_large', { max_bytes: MAX_BYTES });
  // تحقق بسيط من التوقيع (magic bytes) عشان ماحدش يرفع ملف مش صورة
  const sig = buf.subarray(0, 4).toString('hex');
  const okSig = (
    (contentType === 'image/jpeg' && sig.startsWith('ffd8ff')) ||
    (contentType === 'image/png' && sig.startsWith('89504e47')) ||
    (contentType === 'image/webp' && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') ||
    (contentType === 'image/gif' && (sig.startsWith('47494638')))
  );
  if (!okSig) throw new HttpError(422, 'invalid_image');

  const id = randomBytes(8).toString('hex');
  const base = safeName(filename).replace(/\.(jpe?g|png|webp|gif)$/i, '');
  const objectName = `tenants/${tenantId}/${kind}/${Date.now()}-${id}-${base}.${ext}`;

  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const bucket = process.env.SUPABASE_STORAGE_BUCKET || 'lahza';

  if (supabaseUrl && serviceKey) {
    const endpoint = `${supabaseUrl.replace(/\/$/, '')}/storage/v1/object/${encodeURIComponent(bucket)}/${objectName.split('/').map(encodeURIComponent).join('/')}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${serviceKey}`,
        'Content-Type': contentType,
        'x-upsert': 'true',
      },
      body: buf,
    });
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      console.error('[lahza] storage upload failed', res.status, t.slice(0, 300));
      throw new HttpError(502, 'storage_upload_failed');
    }
    const publicUrl = `${supabaseUrl.replace(/\/$/, '')}/storage/v1/object/public/${encodeURIComponent(bucket)}/${objectName.split('/').map(encodeURIComponent).join('/')}`;
    return { url: publicUrl, path: objectName };
  }

  // Local dev fallback: write into public/uploads (served by dev server / static)
  if (process.env.LAHZA_ENV === 'local') {
    const rel = path.join('uploads', tenantId, kind, `${Date.now()}-${id}-${base}.${ext}`);
    const abs = path.join(process.cwd(), 'public', rel);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, buf);
    return { url: '/' + rel.split(path.sep).join('/'), path: rel };
  }

  throw new HttpError(503, 'storage_not_configured');
}
