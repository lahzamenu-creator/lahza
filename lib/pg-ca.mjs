import { readFileSync } from 'node:fs';
import { createSecureContext } from 'node:tls';
import { X509Certificate } from 'node:crypto';
import { fileURLToPath } from 'node:url';

// The certificate is bundled with the Vercel API function (vercel.json includeFiles).
// Resolve relative to this module so it is loaded automatically in both local and Vercel runs.
const bundledCaPath = fileURLToPath(new URL('../prod-ca-2021.crt', import.meta.url));

export function readPgCa({ env = process.env, readFile = readFileSync } = {}) {
  const path = env.PG_SSL_CA_FILE || bundledCaPath;
  try {
    const ca = readFile(path, 'utf8');
    if (typeof ca !== 'string' || !ca.trim()) throw new Error('empty CA');
    const certificates = ca.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g);
    if (!certificates?.length) throw new Error('missing PEM certificates');
    for (const certificate of certificates) new X509Certificate(certificate);
    createSecureContext({ ca });
    return ca;
  } catch {
    throw new Error(env.PG_SSL_CA_FILE
      ? 'PG_SSL_CA_FILE is invalid or unreadable'
      : 'bundled Supabase CA certificate is missing or invalid');
  }
}
