import { readFileSync } from 'node:fs';
import { createSecureContext } from 'node:tls';
import { X509Certificate } from 'node:crypto';
import { fileURLToPath } from 'node:url';

// The certificate is bundled with the Vercel API function (vercel.json includeFiles).
// Resolve relative to this module so it is loaded automatically in both local and Vercel runs.
const bundledCaPath = fileURLToPath(new URL('../prod-ca-2021.crt', import.meta.url));

// يقرأ شهادة PEM ويتأكد إنها شهادة X509 سليمة (مش مجرد نص).
function readCa(path, readFile) {
  const ca = readFile(path, 'utf8');
  if (typeof ca !== 'string' || !ca.trim()) throw new Error('empty CA');
  const certificates = ca.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g);
  if (!certificates?.length) throw new Error('missing PEM certificates');
  for (const certificate of certificates) new X509Certificate(certificate);
  createSecureContext({ ca });
  return ca;
}

// hostname جهاز Supabase (أو الـ pooler بتاعه)؟ عندها بنستخدم الشهادة المدمجة.
export function isSupabaseHost(hostname) {
  return /(^|\.)(pooler\.)?supabase\.(com|co)$/i.test(String(hostname || ''));
}

export function readPgCa({ env = process.env, readFile = readFileSync } = {}) {
  const path = env.PG_SSL_CA_FILE || bundledCaPath;
  try {
    return readCa(path, readFile);
  } catch {
    throw new Error(env.PG_SSL_CA_FILE
      ? 'PG_SSL_CA_FILE is invalid or unreadable'
      : 'bundled Supabase CA certificate is missing or invalid');
  }
}

// الشهادة اللي هتتحط في اتصال TLS:
//  1) لو PG_SSL_CA_FILE متظبط → بنقرأه، ولو مش صالح بنقف (fail closed) زي الأول.
//  2) لو مش متظبط وكان الجهاز Supabase → الشهادة المدمجة (prod-ca-2021.crt) تلقائيًا.
//  3) غير كده → متحطّش شهادة (نظام التشغيل بيبعت متجرشه).
export function resolvePgCa({ env = process.env, hostname = '', readFile = readFileSync } = {}) {
  if (env.PG_SSL_CA_FILE) return { ca: readPgCa({ env, readFile }), source: 'PG_SSL_CA_FILE' };
  if (isSupabaseHost(hostname)) {
    try { return { ca: readCa(bundledCaPath, readFile), source: 'bundled' }; }
    catch { return null; }
  }
  return null;
}
