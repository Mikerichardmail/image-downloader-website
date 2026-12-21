import fs from 'fs';
import path from 'path';

const PLACEHOLDER_REGEX = /\{\{[^{}]+\}\}|\{[a-zA-Z0-9_.-]+\}|%(?:\d+\$)?[sdifux]/g;
const URL_ONLY_REGEX = /^https?:\/\/\S+$/i;
const EMAIL_ONLY_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function loadGlossary(rootDir = process.cwd()) {
  const filePath = path.join(rootDir, 'translations', 'glossary.json');
  if (!fs.existsSync(filePath)) {
    return { doNotTranslate: [], approvedTerms: {} };
  }
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

export function extractPlaceholders(text) {
  return text.match(PLACEHOLDER_REGEX) || [];
}

/**
 * Determine if a segment is purely non-translatable (URL, email, numbers/symbols, or exact brand name).
 */
export function isNonTranslatableSegment(text, glossary = { doNotTranslate: [] }) {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (URL_ONLY_REGEX.test(trimmed) || EMAIL_ONLY_REGEX.test(trimmed)) return true;
  // Pure digits, punctuation, dimensions, currency/symbols without letters
  if (!/\p{L}/u.test(trimmed)) return true;
  if ((glossary.doNotTranslate || []).includes(trimmed)) return true;
  return false;
}

const NAMED_HTML_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  '#39': "'",
  nbsp: ' ',
  times: '×',
  mdash: '—',
  ndash: '–',
  rarr: '→',
  larr: '←',
  bull: '•',
  copy: '©',
  reg: '®',
  trade: '™',
  hellip: '…',
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"'
};

/**
 * Convert HTML character references (e.g. &times;, &rarr;, &copy;, &#8217;) into
 * Unicode characters before machine translation so MT models never translate entity names.
 */
export function decodeHtmlEntitiesForTranslation(text) {
  return String(text).replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/g, (full, entity) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const cp = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
    }
    if (entity.startsWith('#')) {
      const cp = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
    }
    return Object.prototype.hasOwnProperty.call(NAMED_HTML_ENTITIES, entity)
      ? NAMED_HTML_ENTITIES[entity]
      : full;
  });
}

const URL_IN_TEXT_REGEX = /https?:\/\/[^\s<>"']+/gi;
const EMAIL_IN_TEXT_REGEX = /[^\s<>"']+@[^\s<>"']+\.[^\s<>"']+/gi;

export function extractUrlsAndEmails(text) {
  const values = [];
  for (const m of String(text || '').matchAll(URL_IN_TEXT_REGEX)) {
    const clean = m[0].match(/^(.*?)([.,;:!?)]*)$/)?.[1];
    if (clean && !values.includes(clean)) values.push(clean);
  }
  for (const m of String(text || '').matchAll(EMAIL_IN_TEXT_REGEX)) {
    const clean = m[0].match(/^(.*?)([.,;:!?)]*)$/)?.[1];
    if (clean && !values.includes(clean)) values.push(clean);
  }
  return values;
}

/**
 * Mask interpolation placeholders, URLs, and emails as [[0]], [[1]], ... before sending to MT.
 * Brand/glossary terms remain in-context to avoid public translation-memory token collisions,
 * while approved per-language overrides are applied post-translation.
 */
export function protectTokens(
  text,
  glossary = { doNotTranslate: [], approvedTerms: {} },
  targetLang = null,
  { maskUrlsAndEmails = true } = {}
) {
  const tokens = [];
  let masked = decodeHtmlEntitiesForTranslation(text);

  const replaceWithToken = (replacementValue) => {
    const idx = tokens.length;
    tokens.push(replacementValue);
    return `[[${idx}]]`;
  };

  // 1. Protect interpolation placeholders
  masked = masked.replace(PLACEHOLDER_REGEX, (m) => replaceWithToken(m));

  // 2. Protect URLs & emails embedded in text (preserve trailing sentence punctuation outside token)
  if (maskUrlsAndEmails) {
    masked = masked.replace(URL_IN_TEXT_REGEX, (m) => {
      const match = m.match(/^(.*?)([.,;:!?)]*)$/);
      return `${replaceWithToken(match[1])}${match[2]}`;
    });
    masked = masked.replace(EMAIL_IN_TEXT_REGEX, (m) => {
      const match = m.match(/^(.*?)([.,;:!?)]*)$/);
      return `${replaceWithToken(match[1])}${match[2]}`;
    });
  }

  // 3. Apply explicit approved per-language glossary overrides if configured
  const langOverrides = (targetLang && glossary.approvedTerms?.[targetLang]) || {};
  const overrideTerms = Object.keys(langOverrides).sort((a, b) => b.length - a.length);
  for (const term of overrideTerms) {
    if (!term) continue;
    const isAlphaNum = /^[a-zA-Z0-9]+$/.test(term);
    const pattern = isAlphaNum
      ? new RegExp(`(?<![a-zA-Z0-9])${escapeRegex(term)}(?![a-zA-Z0-9])`, 'g')
      : new RegExp(escapeRegex(term), 'g');
    masked = masked.replace(pattern, () => replaceWithToken(langOverrides[term]));
  }

  return { maskedText: masked, tokens };
}

/**
 * Restore [[0]], [[1]], ... markers back into original placeholders/terms.
 * Also tolerates MT models dropping/spacing brackets (e.g. [[0], [0]], [ [0] ], 【0】).
 */
export function restoreTokens(translatedText, tokens) {
  let missingTokens = [];
  let output = translatedText;

  for (let i = 0; i < tokens.length; i++) {
    const primaryRegex = new RegExp(
      `\\[\\s*\\[\\s*${i}(?!\\d)\\s*\\](?:\\s*\\])?|(?<!\\[)\\[\\s*${i}(?!\\d)\\s*\\]\\s*\\]`,
      'g'
    );
    const fallbackRegex = new RegExp(
      `(?<!\\[)\\[\\s*${i}(?!\\d)\\s*\\](?!\\])|[【［]\\s*${i}(?!\\d)\\s*[】］]`,
      'g'
    );
    if (primaryRegex.test(output)) {
      output = output.replace(primaryRegex, () => tokens[i]);
    } else if (fallbackRegex.test(output)) {
      output = output.replace(fallbackRegex, () => tokens[i]);
    } else if (!output.includes(tokens[i])) {
      missingTokens.push(tokens[i]);
    }
  }

  return { text: output, missingTokens };
}
