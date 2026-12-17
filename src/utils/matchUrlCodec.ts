import type { ShipHull } from '../types/index.js';

/**
 * Configuration parameters encoded into a shareable match URL.
 */
export interface ShareableMatchConfig {
  seed: number;
  mode?: string;
  blue?: string;
  red?: string;
  sector?: string;
}

const HULL_ORDER: readonly ShipHull[] = ['fighter', 'corvette', 'frigate', 'destroyer', 'carrier'];

const HULL_TO_TOKEN: Record<ShipHull, string> = {
  fighter: 'f',
  corvette: 'c',
  frigate: 'fr',
  destroyer: 'd',
  carrier: 'ca',
};

const TOKEN_TO_HULL: Record<string, ShipHull> = {
  f: 'fighter',
  c: 'corvette',
  fr: 'frigate',
  d: 'destroyer',
  ca: 'carrier',
};

const MAX_HULL_COUNT = 1000;
const MAX_SEED = 0xffffffff;
const SAFE_TAG_RE = /^[a-zA-Z0-9_-]{1,32}$/;
const SEGMENT_RE = /^(fr|ca|f|c|d)(\d+)$/;
const HAS_SCHEME_RE = /^[a-zA-Z][a-zA-Z\d+.-]*:/;

function createEmptyRoster(): Record<ShipHull, number> {
  return {
    fighter: 0,
    corvette: 0,
    frigate: 0,
    destroyer: 0,
    carrier: 0,
  };
}

/**
 * Encodes a hull-count roster into a compact token string (e.g. `f2-c1-fr1-d1-ca1`).
 * Zero-count hulls are omitted unless all counts are zero, in which case `f0-c0-fr0-d0-ca0`
 * is returned so the empty roster round-trips cleanly.
 */
export function encodeRosterCompact(counts: Record<ShipHull, number>): string {
  const parts: string[] = [];

  for (const hull of HULL_ORDER) {
    const rawCount = counts[hull];
    const count = Number.isFinite(rawCount)
      ? Math.min(MAX_HULL_COUNT, Math.max(0, Math.floor(rawCount)))
      : 0;
    if (count > 0) {
      parts.push(`${HULL_TO_TOKEN[hull]}${count}`);
    }
  }

  if (parts.length === 0) {
    return HULL_ORDER.map((hull) => `${HULL_TO_TOKEN[hull]}0`).join('-');
  }

  return parts.join('-');
}

/**
 * Decodes a compact roster string (e.g. `f2-c1-fr1-d1-ca1`) into hull counts.
 * Returns `null` if the string is empty or contains malformed/duplicate tokens.
 */
export function decodeRosterCompact(raw: string): Record<ShipHull, number> | null {
  if (typeof raw !== 'string') {
    return null;
  }

  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const segments = trimmed.split('-');
  const roster = createEmptyRoster();
  const seen = new Set<ShipHull>();

  for (const segment of segments) {
    const match = SEGMENT_RE.exec(segment);
    if (!match) {
      return null;
    }

    const token = match[1]!;
    const countStr = match[2]!;
    const hull = TOKEN_TO_HULL[token];
    if (!hull || seen.has(hull)) {
      return null;
    }

    const count = Number(countStr);
    if (!Number.isSafeInteger(count) || count < 0 || count > MAX_HULL_COUNT) {
      return null;
    }

    seen.add(hull);
    roster[hull] = count;
  }

  return roster;
}

/**
 * Encodes a match configuration into a shareable URL with query parameters.
 */
export function encodeMatchUrl(baseUrl: string, config: ShareableMatchConfig): string {
  const normalizedSeed = Number.isFinite(config.seed) ? Math.trunc(config.seed) >>> 0 : 1;
  const isAbsolute = HAS_SCHEME_RE.test(baseUrl);
  const url = isAbsolute ? new URL(baseUrl) : new URL(baseUrl || '/', 'http://placeholder.invalid');

  url.searchParams.set('seed', String(normalizedSeed));

  const optionalFields: Array<['mode' | 'blue' | 'red' | 'sector', string | undefined]> = [
    ['mode', config.mode],
    ['blue', config.blue],
    ['red', config.red],
    ['sector', config.sector],
  ];

  for (const [key, value] of optionalFields) {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (trimmed.length > 0) {
      url.searchParams.set(key, trimmed);
    } else {
      url.searchParams.delete(key);
    }
  }

  if (isAbsolute) {
    return url.toString();
  }

  return `${url.pathname}${url.search}${url.hash}`;
}

function extractSearchParams(searchOrUrl: string): URLSearchParams | null {
  const trimmed = searchOrUrl.trim();
  if (trimmed.length === 0) {
    return null;
  }

  if (HAS_SCHEME_RE.test(trimmed)) {
    const url = new URL(trimmed);
    return url.searchParams;
  }

  const queryIndex = trimmed.indexOf('?');
  if (queryIndex >= 0) {
    const hashIndex = trimmed.indexOf('#', queryIndex);
    const query =
      hashIndex >= 0 ? trimmed.slice(queryIndex + 1, hashIndex) : trimmed.slice(queryIndex + 1);
    return new URLSearchParams(query);
  }

  if (trimmed.startsWith('/')) {
    return null;
  }

  return new URLSearchParams(trimmed);
}

/**
 * Decodes and validates shareable match parameters from a URL or query string.
 * Invalid or malformed parameters are safely omitted.
 */
export function decodeMatchUrl(searchOrUrl: string): Partial<ShareableMatchConfig> {
  if (typeof searchOrUrl !== 'string') {
    return {};
  }

  try {
    const params = extractSearchParams(searchOrUrl);
    if (!params) {
      return {};
    }

    const result: Partial<ShareableMatchConfig> = {};

    const rawSeed = params.get('seed');
    if (rawSeed !== null) {
      const trimmedSeed = rawSeed.trim();
      if (/^\d+$/.test(trimmedSeed)) {
        const parsedSeed = Number(trimmedSeed);
        if (Number.isSafeInteger(parsedSeed) && parsedSeed >= 0 && parsedSeed <= MAX_SEED) {
          result.seed = parsedSeed;
        }
      }
    }

    const rawMode = params.get('mode')?.trim();
    if (rawMode && SAFE_TAG_RE.test(rawMode)) {
      result.mode = rawMode;
    }

    const rawBlue = params.get('blue')?.trim();
    if (rawBlue && decodeRosterCompact(rawBlue) !== null) {
      result.blue = rawBlue;
    }

    const rawRed = params.get('red')?.trim();
    if (rawRed && decodeRosterCompact(rawRed) !== null) {
      result.red = rawRed;
    }

    const rawSector = params.get('sector')?.trim();
    if (rawSector && SAFE_TAG_RE.test(rawSector)) {
      result.sector = rawSector;
    }

    return result;
  } catch {
    return {};
  }
}
