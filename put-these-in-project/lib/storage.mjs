// رفع الصور (لوجو / صور أصناف). الإنتاج: Supabase Storage. المحلي: public/uploads.
// بنرجع URL جاهز يتحط في logo_path / image_path.
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from './http.mjs';
import sharp from 'sharp';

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
  // Reject malformed/non-canonical input and limit before allocating a decoded buffer.
  if (dataBase64.length > 4 * Math.ceil(MAX_BYTES / 3)) throw new HttpError(422, 'image_too_large', { max_bytes: MAX_BYTES });
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(dataBase64)) throw new HttpError(422, 'invalid_field', { field: 'data_base64' });
  let buf = Buffer.from(dataBase64, 'base64');
  if (buf.toString('base64') !== dataBase64) throw new HttpError(422, 'invalid_field', { field: 'data_base64' });
  if (!buf.length || buf.length > MAX_BYTES) throw new HttpError(422, 'image_too_large', { max_bytes: MAX_BYTES });
  // Preliminary signature check; complete decode follows below.
  const okSig = (
    (contentType === 'image/jpeg' && buf.length >= 3 && buf.subarray(0,3).equals(Buffer.from('ffd8ff','hex'))) ||
    (contentType === 'image/png' && buf.length >= 8 && buf.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))) ||
    (contentType === 'image/webp' && buf.length >= 12 && buf.subarray(0,4).toString('ascii') === 'RIFF' && buf.subarray(8,12).toString('ascii') === 'WEBP') ||
    (contentType === 'image/gif' && buf.length >= 6 && ['GIF87a','GIF89a'].includes(buf.subarray(0,6).toString('ascii')))
  );
  if (!okSig) throw new HttpError(422, 'invalid_image');

  // Fully decode and re-encode: do not publish attacker-controlled original bytes
  // or metadata. Bounds apply to all frames combined, not just the first frame.
  const formats = {'image/jpeg':'jpeg','image/png':'png','image/webp':'webp','image/gif':'gif'};
  try {
    const image=sharp(buf,{animated:true,failOn:'warning',limitInputPixels:16000000});
    const info=await image.metadata();
    const frames=info.pages || 1, frameHeight=info.pageHeight || info.height;
    if(info.format!==formats[contentType] || !Number.isInteger(info.width) || !Number.isInteger(frameHeight) ||
       info.width<1 || frameHeight<1 || info.width>4096 || frameHeight>4096 ||
       !Number.isInteger(frames) || frames<1 || frames>40 || info.width*frameHeight*frames>16000000)
      throw new HttpError(422,'invalid_image');
    buf=await image.rotate().toFormat(info.format).toBuffer();
    if(buf.length>MAX_BYTES)throw new HttpError(422,'image_too_large',{max_bytes:MAX_BYTES});
  } catch(e) {
    if(e instanceof HttpError) throw e;
    throw new HttpError(422,'invalid_image');
  }

  const id = randomBytes(8).toString('hex');
  const base = safeName(filename).replace(/\.(jpe?g|png|webp|gif)$/i, '') || 'image';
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
      // Provider bodies can contain tenant details or sensitive configuration.
      console.error('[lahza] storage upload failed', res.status);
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
