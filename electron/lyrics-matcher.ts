import type { LrcLibRecord } from './lyrics-types';

export const MAX_DURATION_DIFF_SEC = 10;

export function normalizeForMatch(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\(\[\{\u3010\uff08].*?[\)\]\}\u3011\uff09]/g, ' ')
    .replace(/\b(feat|ft|featuring)\b\.?.*$/i, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function bigrams(value: string): string[] {
  const compact = value.replace(/\s+/g, '');
  if (compact.length < 2) return compact ? [compact] : [];
  const result: string[] = [];
  for (let i = 0; i < compact.length - 1; i++) {
    result.push(compact.slice(i, i + 2));
  }
  return result;
}

/** Dice coefficient on character bigrams (0..1). Works for CJK too. */
export function similarity(a: string, b: string): number {
  const na = normalizeForMatch(a);
  const nb = normalizeForMatch(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.9;

  const ga = bigrams(na);
  const gb = bigrams(nb);
  if (ga.length === 0 || gb.length === 0) return 0;

  const counts = new Map<string, number>();
  for (const g of ga) counts.set(g, (counts.get(g) ?? 0) + 1);
  let overlap = 0;
  for (const g of gb) {
    const c = counts.get(g) ?? 0;
    if (c > 0) {
      overlap++;
      counts.set(g, c - 1);
    }
  }
  return (2 * overlap) / (ga.length + gb.length);
}

export function hasWordTiming(record: LrcLibRecord | null): boolean {
  return /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/.test(record?.syncedLyrics ?? '');
}

function contentRank(record: LrcLibRecord): number {
  if (hasWordTiming(record)) return 4;
  if (record.syncedLyrics?.trim()) return 3;
  if (record.plainLyrics?.trim()) return 2;
  if (record.instrumental) return 1;
  return 0;
}

export interface MatchTarget {
  title: string;
  artist: string;
  durationSec: number;
}

/**
 * Picks the best LRCLIB candidate:
 * - must contain synced/plain lyrics or be instrumental
 * - must be within duration tolerance when the target duration is known
 * - title must be reasonably similar when a title is known
 * - ranks word-synced > line-synced > plain > instrumental, then similarity and duration
 */
export function pickBestCandidate(
  candidates: LrcLibRecord[],
  target: MatchTarget
): LrcLibRecord | null {
  let best: LrcLibRecord | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (const candidate of candidates) {
    const rank = contentRank(candidate);
    if (rank === 0) continue;

    let durationDiff = 0;
    if (target.durationSec > 0) {
      if (typeof candidate.duration !== 'number' || candidate.duration <= 0) continue;
      durationDiff = Math.abs(candidate.duration - target.durationSec);
      if (durationDiff > MAX_DURATION_DIFF_SEC) continue;
    }

    const titleSim = target.title ? similarity(candidate.trackName ?? '', target.title) : 1;
    if (target.title && titleSim < 0.35) continue;

    const artistSim = target.artist ? similarity(candidate.artistName ?? '', target.artist) : 0.5;

    const score = rank * 100 + titleSim * 30 + artistSim * 20 - durationDiff * 1.5;
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }

  return best;
}
