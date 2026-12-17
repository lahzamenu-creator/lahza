// استخراج المنيو من نص/صورة — بيستخدم موديلات مجانية/مفتوحة.
//
// الفكرة: نجيب على نتيجة JSON من الموديل، وبعدين نطبّعها ونراجعها.
// لو مفيش أي مزوّد متظبّط (مفيش مفتاح API)، بن fallback على محلل محلي
// بسيط بيفهم السطور اللي فيها اسم + سعر — عشان الميزة تفضل شغالة دايمًا.
//
// المزوّدات (كلها بطبقة مجانية):
//   • Groq       — موديلات بأوزان مفتوحة (Llama / Qwen). نص بس.
//   • Gemini     — طبقة مجانية، وده الوحيد اللي بيقرأ الصور.
//   • OpenRouter — موديلات :free من شركات مختلفة.
//
// الاختيار من الـ env:
//   AI_MENU_PROVIDER=auto (default) | groq | gemini | openrouter
//   GROQ_API_KEY / GEMINI_API_KEY / OPENROUTER_API_KEY

const TIMEOUT_MS = 45000;
const MAX_CATEGORIES = 40;
const MAX_ITEMS = 200;

const SYSTEM_PROMPT = [
  'You convert a restaurant menu into structured data.',
  'Reply with JSON only, no prose, no markdown fences.',
  'Shape: {"categories":[{"name":"Hot drinks","items":[{"name":"Tea","description":"optional","price":25}]}]}',
  'Rules:',
  '- price is the item price in EGP as a number (25 means 25 EGP). Use 0 when no price is visible.',
  '- description is a short phrase (max 120 characters) or an empty string.',
  '- Keep the original language of the menu (Arabic stays Arabic).',
  '- Never invent items that are not in the menu.',
  '- Group items under the section headings that appear in the menu.',
].join('\n');

// ───────────────────────────── أدوات مساعدة

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const ARABIC_DECIMAL = '٫';

export function normalizeDigits(value) {
  return String(value ?? '')
    .replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/٫/g, '.');
}

// بيكسّر نص الموديل ل JSON حتى لو رجع مع كلام حواليه أو ``` fences
export function parseJsonLoose(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const candidates = [];
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) candidates.push(fenced[1]);
  candidates.push(text);
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first >= 0 && last > first) candidates.push(text.slice(first, last + 1));
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch { /* جرّب التالي */ }
  }
  return null;
}

// سعر بالجنيه → بياستات (1 جنيه = 100 بياست)
export function toPiasters(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? Math.round(value * 100) : 0;
  const digits = normalizeDigits(value);
  const match = digits.match(/\d+(?:[.,]\d{1,2})?/);
  if (!match) return 0;
  const n = Number(match[0].replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * 100);
}

// نص المنيو → JSON: [
//   { name, description, price_piasters }
// ]
export function normalizeMenu(raw) {
  const root = Array.isArray(raw) ? { categories: raw } : (raw || {});
  const categoriesIn = Array.isArray(root.categories) ? root.categories
    : (Array.isArray(root.menu) ? root.menu : (Array.isArray(root.sections) ? root.sections : []));
  const categories = [];
  for (const catIn of categoriesIn.slice(0, MAX_CATEGORIES)) {
    if (!catIn || typeof catIn !== 'object') continue;
    const name = String(catIn.name ?? catIn.title ?? catIn.category ?? '').trim().slice(0, 60);
    if (!name) continue;
    const itemsIn = Array.isArray(catIn.items) ? catIn.items : (Array.isArray(catIn.products) ? catIn.products : []);
    const items = [];
    for (const itemIn of itemsIn.slice(0, MAX_ITEMS)) {
      if (!itemIn) continue;
      const itemName = String(
        typeof itemIn === 'string' ? itemIn : (itemIn.name ?? itemIn.title ?? itemIn.product ?? '')
      ).trim().slice(0, 80);
      if (!itemName) continue;
      const description = String(
        (typeof itemIn === 'object' && (itemIn.description ?? itemIn.details ?? itemIn.desc)) || ''
      ).trim().slice(0, 300);
      const priceRaw = typeof itemIn === 'object'
        ? (itemIn.price ?? itemIn.price_egp ?? itemIn.price_piasters ?? itemIn.cost ?? 0)
        : 0;
      // الموديل بيجاوب بالجنيه؛ رقم كبير أوي معناه إنه رجّع بياستات أصلاً.
      const pricePiasters = typeof priceRaw === 'number'
        ? (priceRaw > 100000 ? Math.round(priceRaw) : Math.round(priceRaw * 100))
        : toPiasters(priceRaw);
      items.push({ name: itemName, description, price_piasters: Math.max(0, Math.min(pricePiasters, 100000000)) });
    }
    if (!items.length) continue;
    categories.push({ name, items });
  }
  return categories;
}

// ───────────────────────────── المحلل المحلي (من غير مفتاح API)

const CURRENCY_WORDS = /(?:ج\.?\s?م|جنيه|ريال|ل\.س|EGP|LE|ج\.م)/i;

// سطر واحد فيه اسم + سعر → { name, price }
export function parseMenuLine(rawLine) {
  let line = String(rawLine ?? '').replace(/\s+/g, ' ').trim();
  if (!line) return null;
  line = line.replace(/^[\s•·\-–—*·]+/, '').replace(/[\s•·\-–—*·]+$/, '');
  if (!line || line.length > 160) return null;

  // نبحث عن آخر رقم في السطر (السعر بيكون في الآخر عادة)
  const digits = normalizeDigits(line);
  const matches = [...digits.matchAll(/\d+(?:[.,]\d{1,2})?/g)];
  if (!matches.length) return null;
  const last = matches[matches.length - 1];
  const price = Number(last[0].replace(',', '.'));
  if (!Number.isFinite(price) || price <= 0 || price > 1000000) return null;

  let name = line.slice(0, last.index).trim();
  name = name.replace(/[\s\-–—–—:|،,–]+$/, '').trim();
  name = name.replace(CURRENCY_WORDS, '').replace(/[\s\-–—:|،,]+$/, '').trim();
  if (!name || name.length < 2) return null;

  const tail = line.slice(last.index + last[0].length).trim();
  const description = tail && !CURRENCY_WORDS.test(tail) && !/^[\d.,]+$/.test(tail) ? tail.slice(0, 120) : '';
  return { name: name.slice(0, 80), description, price_piasters: toPiasters(price) };
}

// نص عادي → أقسام وأصناف
export function parseMenuText(input) {
  const lines = String(input ?? '').split(/\r?\n/);
  const categories = [];
  let current = null;
  const pushCategory = (name) => {
    current = { name: String(name).trim().slice(0, 60), items: [] };
    categories.push(current);
  };
  for (const rawLine of lines) {
    const line = String(rawLine ?? '').trim();
    if (!line) continue;
    if (line.length > 60 && !/\d/.test(normalizeDigits(line))) continue;   // فقرة طويلة
    const parsed = parseMenuLine(line);
    if (parsed) {
      if (!current) pushCategory('المنيو');
      current.items.push(parsed);
      continue;
    }
    // سطر من غير سعر: ممكن يكون عنوان قسم
    const clean = line.replace(/^[\s•·\-–—*·#]+/, '').replace(/[\s•·\-–—*·#]+$/, '').trim();
    if (!clean || clean.length > 60) continue;
    if (/\d/.test(normalizeDigits(clean))) continue;
    if (!current || current.items.length) pushCategory(clean);
    else current.name = clean;
  }
  return categories.filter((c) => c.items.length);
}

// ───────────────────────────── المزوّدات

async function fetchJson(url, { headers, body, method = 'POST' }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await response.text();
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
    if (!response.ok) {
      const message = parsed?.error?.message || parsed?.message || `HTTP ${response.status}`;
      throw new Error(`${response.status}: ${String(message).slice(0, 200)}`);
    }
    return parsed;
  } finally {
    clearTimeout(timer);
  }
}

const groqProvider = {
  name: 'groq',
  label: 'Groq',
  supportsImages: false,
  available: () => Boolean(process.env.GROQ_API_KEY),
  models: () => (process.env.GROQ_MODEL ? [process.env.GROQ_MODEL] : ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b']),
  async run({ text, image, model }) {
    if (image) throw new Error('groq does not read images');
    const data = await fetchJson('https://api.groq.com/openai/v1/chat/completions', {
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
      body: {
        model,
        temperature: 0.1,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: `Menu text:\n\n${String(text).slice(0, 12000)}` },
        ],
        response_format: { type: 'json_object' },
      },
    });
    return data?.choices?.[0]?.message?.content ?? '';
  },
};

const geminiProvider = {
  name: 'gemini',
  label: 'Gemini',
  supportsImages: true,
  available: () => Boolean(process.env.GEMINI_API_KEY),
  models: () => (process.env.GEMINI_MODEL ? [process.env.GEMINI_MODEL] : ['gemini-flash-latest', 'gemini-2.5-flash']),
  async run({ text, image, model }) {
    const key = process.env.GEMINI_API_KEY;
    const parts = [{ text: `${SYSTEM_PROMPT}\n\nMenu:\n\n${String(text || '').slice(0, 12000)}` }];
    if (image) {
      parts.push({ inline_data: { mime_type: image.mime, data: image.data } });
    }
    const data = await fetchJson(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`,
      {
        headers: { 'Content-Type': 'application/json' },
        body: {
          contents: [{ role: 'user', parts }],
          generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
        },
      }
    );
    return data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') ?? '';
  },
};

const openrouterProvider = {
  name: 'openrouter',
  label: 'OpenRouter',
  supportsImages: false,
  available: () => Boolean(process.env.OPENROUTER_API_KEY),
  models: () => (process.env.OPENROUTER_MODEL ? [process.env.OPENROUTER_MODEL]
    : ['z-ai/glm-5.3:free', 'nvidia/nemotron-3.5-super-vl:free', 'liquid/lfm-3-1.7b:free']),
  async run({ text, image, model }) {
    if (image) throw new Error('openrouter free models do not read images here');
    const data = await fetchJson('https://openrouter.ai/api/v1/chat/completions', {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
        ...(process.env.OPENROUTER_SITE ? { 'HTTP-Referer': process.env.OPENROUTER_SITE } : {}),
      },
      body: {
        model,
        temperature: 0.1,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: `Menu text:\n\n${String(text).slice(0, 12000)}` },
        ],
      },
    });
    return data?.choices?.[0]?.message?.content ?? '';
  },
};

export const PROVIDERS = [groqProvider, geminiProvider, openrouterProvider];

// ترتيب المزوّدين حسب المتاح + نوع المصدر:
//   • صورة → Gemini هو الوحيد اللي بيقراها، فبنبدأ بيه.
//   • نص   → Groq الأول (سريع وأوزان مفتوحة)، وبعده Gemini وOpenRouter.
// لو الـ env طلب مزوّد معيّن، بنحترمه ونرجع بس到他 لو فشل.
export function providerChain({ hasImage }) {
  const wanted = String(process.env.AI_MENU_PROVIDER || 'auto').toLowerCase();
  const usable = PROVIDERS.filter((p) => p.available() && (!hasImage || p.supportsImages));
  if (wanted !== 'auto') {
    const picked = usable.filter((p) => p.name === wanted);
    if (picked.length) return picked;
  }
  if (hasImage) return usable.filter((p) => p.supportsImages);
  return usable;
}

// ───────────────────────────── الواجهة الرئيسية

// بتجرب كل مزوّد وكل موديل عنده لحد ما تلاقي نتيجة، وبعدها بترجع المحلل المحلي.
// بترجّع { categories, provider, model, source, fallback }:
//   provider = اسم المزوّد اللي اشتغل، أو 'local' لو اشتغل المحلل المحلي بس.
// الـ fallback=true معناها إن المزوّدات كلها وقعت والمحل المحلي هو اللي اشتغل.
export async function extractMenu({ text = '', image = null } = {}) {
  const chain = providerChain({ hasImage: Boolean(image) });
  const errors = [];
  for (const provider of chain) {
    const models = typeof provider.models === 'function' ? provider.models() : [];
    for (const model of models) {
      try {
        const raw = await provider.run({ text, image, model });
        const parsed = parseJsonLoose(raw);
        const categories = normalizeMenu(parsed);
        if (categories.length) {
          return { categories, provider: provider.name, model, source: image ? 'image' : 'text', fallback: false };
        }
        errors.push(`${provider.name}/${model}: empty result`);
      } catch (error) {
        errors.push(`${provider.name}/${model}: ${error?.message || error}`);
      }
    }
  }
  // مفيش مزوّد شغال: نرجع المحلل المحلي (لو فيه نص) ونوضّح إننا وقعنا عليه
  if (text && text.trim()) {
    const categories = parseMenuText(text);
    if (categories.length) {
      return {
        categories, provider: 'local', model: 'local-parser', source: 'text', fallback: true,
        errors: errors.slice(0, 3).join(' | ').slice(0, 300),
      };
    }
  }
  const detail = errors.length ? ` (${errors.join(' | ')})` : '';
  throw new Error(`no_menu_provider${detail}`);
}

export const hasAnyProvider = () => PROVIDERS.some((p) => p.available());

// اسم المحرك بشكل يفهمه المدير
export const ENGINE_LABEL = {
  groq: 'Groq',
  gemini: 'Gemini',
  openrouter: 'OpenRouter',
  local: 'المحلل المحلي',
};
