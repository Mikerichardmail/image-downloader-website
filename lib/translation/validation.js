import { extractPlaceholders } from './glossary.js';
import { getLocalizedRoutePath, toAbsoluteUrl } from './route-inventory.js';

/**
 * Validate a translated page record before publishing.
 */
export function validatePageRecord(record, sourceHtml) {
  const errors = [];
  const warnings = [];

  if (!record || typeof record !== 'object') {
    return { valid: false, errors: ['Missing translation record'], warnings };
  }

  const segments = Object.values(record.segments || {});
  if (segments.length === 0) {
    errors.push('Record contains 0 translatable segments');
  }

  const failed = segments.filter((s) => s.status === 'failed');
  if (failed.length > 0) {
    errors.push(`${failed.length} segment(s) failed translation`);
  }

  // Required SEO fields check
  const titleSeg = record.segments?.['head:title'];
  if (!titleSeg || !titleSeg.translatedText || !titleSeg.translatedText.trim()) {
    errors.push('Missing translated <title>');
  }

  if (/<meta\s+[^>]*name=["']description["']/i.test(sourceHtml)) {
    const descSeg = record.segments?.['meta:description'];
    if (!descSeg || !descSeg.translatedText || !descSeg.translatedText.trim()) {
      errors.push('Missing translated meta description');
    }
  }

  for (const seg of segments) {
    if (typeof seg.translatedText !== 'string' || seg.translatedText.trim() === '') {
      errors.push(`Empty translation for segment "${seg.id}"`);
      continue;
    }

    // Check placeholder preservation
    const srcPlaceholders = extractPlaceholders(seg.sourceText || '');
    for (const ph of srcPlaceholders) {
      if (!seg.translatedText.includes(ph)) {
        errors.push(`Placeholder "${ph}" missing in translated segment "${seg.id}"`);
      }
    }

    // Check no stray un-restored [[n]] markers
    if (/\[\[\d+\]\]/.test(seg.translatedText)) {
      errors.push(`Unrestored token marker found in segment "${seg.id}"`);
    }
  }

  if (!record.humanReviewed) {
    warnings.push('Translation is machine-generated (needs_review) and has not been human-reviewed.');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings
  };
}

/**
 * Validate generated localized HTML SEO & markup integrity.
 */
export function validateRenderedHtml(html, { lang, routePath, expectIndexable = true }) {
  const errors = [];
  const expectedLocUrl = toAbsoluteUrl(getLocalizedRoutePath(routePath, lang.code));

  const langMatch = html.match(/<html\b[^>]*\blang=["']([^"']+)["']/i);
  if (!langMatch || langMatch[1] !== lang.hreflang) {
    errors.push(`Expected <html lang="${lang.hreflang}">, found "${langMatch?.[1] || 'none'}"`);
  }

  if (lang.dir === 'rtl' && !/<html\b[^>]*\bdir=["']rtl["']/i.test(html)) {
    errors.push(`Expected dir="rtl" on <html> for RTL language ${lang.code}`);
  }

  const canonicalMatch = html.match(/<link\s+[^>]*rel=["']canonical["'][^>]*href=["']([^"']+)["']/i);
  if (!canonicalMatch || canonicalMatch[1] !== expectedLocUrl) {
    errors.push(`Expected self-canonical "${expectedLocUrl}", found "${canonicalMatch?.[1] || 'none'}"`);
  }

  if (expectIndexable && /<meta\s+[^>]*name=["']robots["'][^>]*content=["'][^"']*noindex/i.test(html)) {
    errors.push('Unexpected noindex meta tag on indexable localized page');
  }

  if (!html.includes(`hreflang="${lang.hreflang}"`)) {
    errors.push(`Missing self-referencing hreflang="${lang.hreflang}"`);
  }

  // Ensure translated body text nodes do not contain malformed HTML entities that break Vite/parse5
  const bodyMatch = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  if (bodyMatch) {
    const bodyWithoutCodeOrScripts = bodyMatch[1]
      .replace(/<(script|style|code|pre)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/<[^>]+>/g, ' ');
    const badEntityMatch = bodyWithoutCodeOrScripts.match(
      /&(?:times|copy|amp|lt|gt|quot|apos|nbsp|mdash|ndash|rarr|larr|bull|hellip|reg|trade|rsquo|lsquo|rdquo|ldquo)(?![a-zA-Z0-9;])/
    );
    if (badEntityMatch) {
      errors.push(`Malformed HTML entity "${badEntityMatch[0]}" in rendered body`);
    }
  }

  return {
    valid: errors.length === 0,
    errors
  };
}
