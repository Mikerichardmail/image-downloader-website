import fs from 'fs';
import path from 'path';

const BCP47_REGEX = /^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|\d{3}))?$/;

/**
 * Validate a single language record from translations/languages.json.
 */
export function validateLanguageRecord(code, record) {
  if (!record || typeof record !== 'object') {
    throw new Error(`Invalid language entry for "${code}"`);
  }
  if (!record.name || !record.nativeName) {
    throw new Error(`Language "${code}" must define name and nativeName`);
  }
  if (!record.hreflang || !BCP47_REGEX.test(record.hreflang)) {
    throw new Error(`Language "${code}" has invalid BCP 47 hreflang tag: "${record.hreflang}"`);
  }
  if (!record.myMemoryCode || typeof record.myMemoryCode !== 'string') {
    throw new Error(`Language "${code}" must define myMemoryCode`);
  }
  if (record.dir !== 'ltr' && record.dir !== 'rtl') {
    throw new Error(`Language "${code}" must define dir as "ltr" or "rtl"`);
  }
}

export class LanguageRegistry {
  constructor(registryMap) {
    this.map = registryMap;
    for (const [code, record] of Object.entries(this.map)) {
      validateLanguageRecord(code, record);
    }
  }

  static load(rootDir = process.cwd()) {
    const filePath = path.join(rootDir, 'translations', 'languages.json');
    const raw = fs.readFileSync(filePath, 'utf8');
    return new LanguageRegistry(JSON.parse(raw));
  }

  getAll() {
    return Object.values(this.map).sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
  }

  get(code) {
    return this.map[code] || null;
  }

  getSource() {
    const source = this.getAll().find((lang) => lang.source === true);
    if (!source) {
      throw new Error('Language registry has no source language marked with source: true');
    }
    return source;
  }

  getEnabled() {
    return this.getAll().filter((lang) => lang.enabled === true);
  }

  getEnabledTargets() {
    return this.getAll().filter((lang) => lang.enabled === true && !lang.source);
  }

  isEnabledTarget(code) {
    const lang = this.get(code);
    return Boolean(lang && lang.enabled && !lang.source);
  }
}
