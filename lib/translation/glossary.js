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

/**
 * Mask interpolation placeholders, URLs, and emails as [[0]], [[1]], ... before sending to MT.
 * Brand/glossary terms remain in-context to avoid public translation-memory token collisions,
 * while approved per-language overrides are applied post-translation.
 */
export function protectTokens(text, glossary = { doNotTranslate: [], approvedTerms: {} }, targetLang = null) {
  const tokens = [];
  let masked = text;

  const replaceWithToken = (replacementValue) => {
    const idx = tokens.length;
    tokens.push(replacementValue);
    return `[[${idx}]]`;
  };

  // 1. Protect interpolation placeholders
  masked = masked.replace(PLACEHOLDER_REGEX, (m) => replaceWithToken(m));

  // 2. Protect URLs & emails embedded in text (preserve trailing sentence punctuation outside token)
  masked = masked.replace(/https?:\/\/[^\s<>"']+/gi, (m) => {
    const match = m.match(/^(.*?)([.,;:!?)]*)$/);
    return `${replaceWithToken(match[1])}${match[2]}`;
  });
  masked = masked.replace(/[^\s<>"']+@[^\s<>"']+\.[^\s<>"']+/gi, (m) => {
    const match = m.match(/^(.*?)([.,;:!?)]*)$/);
    return `${replaceWithToken(match[1])}${match[2]}`;
  });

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
 * Also tolerates MT models dropping a single outer bracket (e.g. [[0] or [0]] or [0]).
 */
export function restoreTokens(translatedText, tokens) {
  let missingTokens = [];
  let output = translatedText;

  for (let i = 0; i < tokens.length; i++) {
    const primaryRegex = new RegExp(`\\[\\[\\s*${i}(?!\\d)\\s*\\]\\]?|\\[\\s*${i}(?!\\d)\\s*\\]\\]`, 'g');
    const fallbackRegex = new RegExp(`(?<!\\[)\\[\\s*${i}(?!\\d)\\s*\\](?!\\])`, 'g');
    if (primaryRegex.test(output)) {
      output = output.replace(primaryRegex, () => tokens[i]);
    } else if (fallbackRegex.test(output)) {
      output = output.replace(fallbackRegex, () => tokens[i]);
    } else {
      missingTokens.push(tokens[i]);
    }
  }

  return { text: output, missingTokens };
}
