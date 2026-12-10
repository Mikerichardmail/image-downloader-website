/**
 * UTF-8 byte-aware text segmenter for MyMemory API (500-byte q limit).
 */

export const MYMEMORY_HARD_MAX_BYTES = 500;
export const DEFAULT_SAFE_MAX_BYTES = 450;

/**
 * Count exact UTF-8 byte length of a string (not UTF-16 code units).
 */
export function utf8ByteLength(text) {
  return Buffer.byteLength(text, 'utf8');
}

/**
 * Split a string by grapheme/codepoint boundaries so no chunk exceeds maxBytes.
 * Never splits UTF-16 surrogate pairs.
 */
function splitByCodepointsWithinBytes(text, maxBytes) {
  const chunks = [];
  let current = '';

  for (const char of text) {
    const candidate = current + char;
    if (utf8ByteLength(candidate) > maxBytes) {
      if (current.length > 0) {
        chunks.push(current);
        current = char;
      } else {
        throw new Error(`Single character exceeds maxBytes (${maxBytes})`);
      }
    } else {
      current = candidate;
    }
  }

  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

/**
 * Split text into segments strictly <= maxBytes in UTF-8, preserving
 * sentence boundaries first, then clause/word boundaries, then codepoints.
 * Preserves leading/trailing spacing cleanly when joined back.
 */
export function splitTextIntoUtf8Segments(
  text,
  maxBytes = DEFAULT_SAFE_MAX_BYTES,
  hardMaxBytes = MYMEMORY_HARD_MAX_BYTES
) {
  if (typeof text !== 'string') {
    throw new TypeError('text must be a string');
  }
  if (maxBytes <= 0 || maxBytes > hardMaxBytes) {
    throw new RangeError(`maxBytes must be between 1 and ${hardMaxBytes}`);
  }
  if (text.length === 0 || utf8ByteLength(text) <= maxBytes) {
    return text.length === 0 ? [] : [text];
  }

  // Split into sentence-like chunks while keeping trailing whitespace attached
  const sentenceParts = text.match(/[^\n.!?।]+[\n.!?।]*\s*/g) || [text];
  const segments = [];
  let buffer = '';

  const flushBuffer = () => {
    if (buffer.length > 0) {
      segments.push(buffer);
      buffer = '';
    }
  };

  for (const part of sentenceParts) {
    if (utf8ByteLength(buffer + part) <= maxBytes) {
      buffer += part;
      continue;
    }

    flushBuffer();

    if (utf8ByteLength(part) <= maxBytes) {
      buffer = part;
      continue;
    }

    // Sentence itself exceeds maxBytes: split by words (keeping whitespace)
    const words = part.match(/\S+\s*/g) || [part];
    let wordBuf = '';
    for (const word of words) {
      if (utf8ByteLength(wordBuf + word) <= maxBytes) {
        wordBuf += word;
      } else {
        if (wordBuf.length > 0) {
          segments.push(wordBuf);
          wordBuf = '';
        }
        if (utf8ByteLength(word) <= maxBytes) {
          wordBuf = word;
        } else {
          // Single overlong token/word: split on UTF-8 codepoint boundaries
          const codepointChunks = splitByCodepointsWithinBytes(word, maxBytes);
          for (let i = 0; i < codepointChunks.length - 1; i++) {
            segments.push(codepointChunks[i]);
          }
          wordBuf = codepointChunks[codepointChunks.length - 1];
        }
      }
    }
    if (wordBuf.length > 0) {
      buffer = wordBuf;
    }
  }

  flushBuffer();

  // Safety invariant check
  for (const seg of segments) {
    if (utf8ByteLength(seg) > maxBytes) {
      throw new Error(`Segmenter invariant violated: ${utf8ByteLength(seg)} > ${maxBytes}`);
    }
  }

  return segments;
}
