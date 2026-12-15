// أدوات HTTP مشتركة: ردود JSON، أخطاء، قراءة body، كوكيز.
export class HttpError extends Error {
  constructor(status, code, extra = undefined) {
    super(code);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export function json(status, body, setCookies = []) {
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  for (const c of setCookies) headers.append('set-cookie', c);
  return new Response(JSON.stringify(body), { status, headers });
}

const MAX_BODY = 16 * 1024;

// بنطلب application/json دايماً: ده كمان بيمنع أي موقع تاني يبعت طلبات بكوكيز المستخدم (CSRF).
export async function readJson(request, { maxBytes = MAX_BODY } = {}) {
  const ct = (request.headers.get('content-type') || '').split(';',1)[0].trim().toLowerCase();
  if (ct !== 'application/json') throw new HttpError(415, 'json_required');
  const rawLength=request.headers.get('content-length');
  if(rawLength!==null && !/^[0-9]+$/.test(rawLength))throw new HttpError(400,'invalid_content_length');
  if(rawLength!==null && Number(rawLength)>maxBytes)throw new HttpError(413,'body_too_large');
  // Enforce the actual byte count while streaming, even with no or dishonest length.
  const reader=request.body?.getReader();const parts=[];let size=0;
  if(reader){
    try{
      while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
        if(size>maxBytes){await reader.cancel().catch(()=>{});throw new HttpError(413,'body_too_large')}
        parts.push(value);
      }
    }finally{reader.releaseLock()}
  }
  const text=Buffer.concat(parts,size).toString('utf8');
  let value;
  try { value = JSON.parse(text); } catch { throw new HttpError(400, 'bad_json'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'bad_json');
  return value;
}

export function parseCookies(request) {
  const out = {};
  for (const part of (request.headers.get('cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const k = part.slice(0, i).trim();
    if (!(k in out)) out[k] = part.slice(i + 1).trim();
  }
  return out;
}

const secure = () => process.env.LAHZA_ENV !== 'local';

export function setCookie(name, value, { path = '/', maxAgeSeconds }) {
  return [
    `${name}=${value}`, `Path=${path}`, `Max-Age=${maxAgeSeconds}`,
    'HttpOnly', 'SameSite=Lax', secure() ? 'Secure' : null,
  ].filter(Boolean).join('; ');
}

export function clearCookie(name, path = '/') {
  return setCookie(name, '', { path, maxAgeSeconds: 0 });
}
