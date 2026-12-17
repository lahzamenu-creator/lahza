// سيرفر محلي للتجربة: http://localhost:3000/api/...  (بيستخدم نفس الراوتر اللي على Vercel)
import { createServer } from 'node:http';
import { handle } from '../lib/router.mjs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUB = fileURLToPath(new URL('../public/', import.meta.url));

const mime = (p) => {
  if (p.endsWith('.html')) return 'text/html; charset=utf-8';
  if (p.endsWith('.js')) return 'text/javascript; charset=utf-8';
  if (p.endsWith('.css')) return 'text/css; charset=utf-8';
  if (p.endsWith('.json')) return 'application/json; charset=utf-8';
  if (p.endsWith('.png')) return 'image/png';
  if (p.endsWith('.jpg') || p.endsWith('.jpeg')) return 'image/jpeg';
  if (p.endsWith('.webp')) return 'image/webp';
  if (p.endsWith('.gif')) return 'image/gif';
  if (p.endsWith('.svg')) return 'image/svg+xml';
  return 'application/octet-stream';
};

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost:3000');
  const pathname = url.pathname;
  const page =
    pathname === '/' ? 'index.html'
    : pathname === '/admin' ? 'admin.html'
    : /^\/t\/[A-Za-z0-9_-]{22}$/.test(pathname) ? 't.html'
    : /^\/s\/[a-z0-9-]+$/.test(pathname) ? 'staff.html'
    : /^\/m\/[a-z0-9-]+$/.test(pathname) ? 'manager.html'
    : null;
  if (page) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(await readFile(path.join(PUB, page)));
  }

  // static files from public/ (uploads, etc.) - local dev only
  if (!pathname.startsWith('/api/')) {
    const safe = path.normalize(pathname).replace(/^(\.\.[\/\\])+/, '');
    const abs = path.join(PUB, safe);
    if (abs.startsWith(PUB)) {
      try {
        const data = await readFile(abs);
        res.writeHead(200, { 'content-type': mime(abs), 'cache-control': 'no-store' });
        return res.end(data);
      } catch { /* fall through to API/404 */ }
    }
  }

  const chunks = [];
  for await (const ch of req) chunks.push(ch);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  // استخدم الـ host الحقيقي في الطلب عشان فحص الـ origin (CSRF) يشتغل صح
  // لما السيرفر بيوصل من دومين تاني (زي الـ preview أو المنفذ المفتوح).
  const host = String(req.headers.host || 'localhost:3000');
  const request = new Request(`http://${host}${req.url}`, {
    method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body,
  });
  const response = await handle(request);
  const headers = Object.fromEntries([...response.headers].filter(([k]) => k !== 'set-cookie'));
  const cookies = response.headers.getSetCookie();
  if (cookies.length) headers['set-cookie'] = cookies;
  res.writeHead(response.status, headers);
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(3000, () => console.log('lahza dev → http://localhost:3000/t/<توكن>  |  /s/<slug>  |  /m/<slug>  |  /admin'));

