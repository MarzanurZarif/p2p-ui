'use client';

import { fromBase64Url, toBase64Url } from '@/lib/crypto/identity';

const COMPACT_PREFIX = 'p2p1:';
const HASH_PARAM = 'signal=';

/**
 * Compresses a JSON signaling string using browser-native CompressionStream('gzip').
 * Falls back cleanly to the raw string when CompressionStream is unavailable.
 */
export async function compressSignalingPayload(rawJson: string): Promise<{
  encoded: string;
  compressed: boolean;
  ratio: number;
}> {
  if (typeof CompressionStream === 'undefined') {
    return { encoded: rawJson, compressed: false, ratio: 1 };
  }
  try {
    const inputBytes = new TextEncoder().encode(rawJson);
    const stream = new Blob([inputBytes]).stream().pipeThrough(new CompressionStream('gzip'));
    const compressedBuffer = await new Response(stream).arrayBuffer();
    const compact = COMPACT_PREFIX + toBase64Url(new Uint8Array(compressedBuffer));
    // Only use compressed form when it actually shrinks the payload
    if (compact.length < rawJson.length) {
      return {
        encoded: compact,
        compressed: true,
        ratio: Number((compact.length / rawJson.length).toFixed(2)),
      };
    }
    return { encoded: rawJson, compressed: false, ratio: 1 };
  } catch {
    return { encoded: rawJson, compressed: false, ratio: 1 };
  }
}

/**
 * Transparently decodes either a gzip-compressed `p2p1:...` string, a `#signal=...` URL,
 * or a plain raw JSON signaling payload.
 */
export async function decodeSignalingInput(input: string): Promise<string> {
  const trimmed = extractSignalFromUrlOrText(input.trim());
  if (!trimmed.startsWith(COMPACT_PREFIX)) {
    return trimmed;
  }
  if (typeof DecompressionStream === 'undefined') {
    throw new Error(
      'This browser cannot decompress compact QR payloads (DecompressionStream unsupported). Copy the raw JSON payload instead.'
    );
  }
  const b64 = trimmed.slice(COMPACT_PREFIX.length);
  const bytes = fromBase64Url(b64);
  const stream = new Blob([bytes.buffer as ArrayBuffer])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'));
  const decompressedBuffer = await new Response(stream).arrayBuffer();
  return new TextDecoder().decode(decompressedBuffer);
}

/**
 * Pure helper: extracts the payload string from a full shareable URL hash (#signal=...)
 * or returns raw text unchanged. Zero server involvement — stays strictly in URL fragment.
 */
export function extractSignalFromUrlOrText(input: string): string {
  const trimmed = input.trim();
  const hashIdx = trimmed.indexOf('#');
  if (hashIdx >= 0) {
    const fragment = trimmed.slice(hashIdx + 1);
    const paramIdx = fragment.indexOf(HASH_PARAM);
    if (paramIdx >= 0) {
      const value = fragment.slice(paramIdx + HASH_PARAM.length).split('&')[0];
      if (value) {
        try {
          return decodeURIComponent(value);
        } catch {
          return value;
        }
      }
    }
  }
  if (trimmed.startsWith(HASH_PARAM)) {
    const value = trimmed.slice(HASH_PARAM.length).split('&')[0];
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return trimmed;
}

export function buildShareableSignalUrl(
  baseOrigin: string,
  targetPath: '/host' | '/viewer',
  encodedPayload: string
): string {
  const cleanOrigin = baseOrigin.replace(/\/+$/, '');
  return `${cleanOrigin}${targetPath}#${HASH_PARAM}${encodeURIComponent(encodedPayload)}`;
}

export function readSignalFromLocationHash(): string | null {
  if (typeof window === 'undefined' || !window.location.hash) return null;
  const extracted = extractSignalFromUrlOrText(window.location.hash);
  if (!extracted || extracted === window.location.hash.trim()) return null;
  return extracted;
}

export function clearSignalFromLocationHash(): void {
  if (typeof window === 'undefined' || !window.location.hash.includes(HASH_PARAM)) return;
  try {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  } catch {
    // ignore
  }
}
