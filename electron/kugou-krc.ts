import zlib from 'node:zlib';
import { MAX_DURATION_DIFF_SEC, similarity } from './lyrics-matcher';
import type { LrcLibRecord } from './lyrics-types';

const KUGOU_SONG_SEARCH_URLS = [
  'https://mobileservice.kugou.com/api/v3/search/song',
  'http://mobileservice.kugou.com/api/v3/search/song',
];
const KUGOU_KRC_SEARCH_URL = 'https://krcs.kugou.com/search';
const KUGOU_KRC_DOWNLOAD_URL = 'https://krcs.kugou.com/download';
const KUGOU_TIMEOUT_MS = 6000;
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const KRC_KEY = Buffer.from([
  64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105,
]);

const KRC_LINE_RE = /^\[(\d+),(\d+)\](.*)$/;
const KRC_WORD_RE = /<(\d+),(\d+),\d+>([^<]*)/g;
const EN_CREDIT_RE =
  /^(?:lyrics?|composed|arranged|produced|mixed|mastered|written|vocals?|guitar|bass|drums?|engineered|recording)\s*(?:by)?\s*[:：]/i;
const CJK_CREDIT_RE =
  /^(?:作词|作曲|编曲|制作人|混音|母带|录音|和声|吉他|贝斯|鼓|弦乐|监制|出品|发行|统筹|企划|詞|曲|词)\s*[:：]/;
const OPENING_PUNCT_RE = /^["'(\[\u201c\u2018\u300c\u300e\u3010\uff08]+$/;
const CLOSING_PUNCT_RE = /^["'),.!?;:\u201d\u2019\u300d\u300f\u3011\uff09\u3001\u3002\uff01\uff1f]+$/;

interface KugouSongInfo {
  hash?: string;
  songname?: string;
  singername?: string;
  album_name?: string;
  duration?: number;
}

interface KugouSongSearchResponse {
  data?: {
    info?: KugouSongInfo[];
  };
}

interface KugouCandidate {
  id: string;
  accesskey: string;
  song?: string;
  singer?: string;
  duration?: number;
  score?: number;
}

interface KugouKrcSearchResponse {
  candidates?: KugouCandidate[];
}

interface KugouKrcDownloadResponse {
  content?: string;
}

interface KrcWordToken {
  startMs: number;
  endMs: number;
  text: string;
  hadTrailingSpace: boolean;
}

function formatLrcTimestamp(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const minutes = Math.floor(clamped / 60_000);
  const seconds = Math.floor((clamped % 60_000) / 1000);
  const millis = clamped % 1000;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

export function decodeKrcBase64(b64: string): string | null {
  if (!b64) return null;
  try {
    const buf = Buffer.from(b64, 'base64');
    if (buf.length < 5 || buf.subarray(0, 4).toString('ascii') !== 'krc1') {
      return null;
    }
    const body = Buffer.allocUnsafe(buf.length - 4);
    for (let i = 0; i < body.length; i++) {
      body[i] = buf[i + 4] ^ KRC_KEY[i & 15];
    }
    return zlib.inflateSync(body).toString('utf8');
  } catch {
    return null;
  }
}

export function convertKrcToEnhancedLrc(krc: string, titleHint?: string): string | null {
  if (!krc || !krc.trim()) return null;

  const enhancedLines: string[] = [];
  let lineIndex = -1;

  for (const rawLine of krc.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const lineMatch = trimmed.match(KRC_LINE_RE);
    if (!lineMatch) continue;
    lineIndex++;

    const lineStartMs = Number.parseInt(lineMatch[1], 10);
    const body = lineMatch[3] ?? '';
    if (Number.isNaN(lineStartMs) || !body) continue;

    KRC_WORD_RE.lastIndex = 0;
    const rawTokens: KrcWordToken[] = [];

    for (const m of body.matchAll(KRC_WORD_RE)) {
      const offsetMs = Number.parseInt(m[1], 10);
      const durMs = Number.parseInt(m[2], 10);
      const rawText = m[3] ?? '';

      if (Number.isNaN(offsetMs)) continue;

      if (!rawText.trim()) {
        // Pure whitespace token indicates a word boundary after the previous token
        if (rawTokens.length > 0) {
          rawTokens[rawTokens.length - 1].hadTrailingSpace = true;
        }
        continue;
      }

      const startMs = lineStartMs + offsetMs;
      const endMs = startMs + Math.max(80, Number.isNaN(durMs) ? 250 : durMs);
      rawTokens.push({
        startMs,
        endMs,
        text: rawText.trim(),
        hadTrailingSpace: /\s$/.test(rawText),
      });
    }

    if (rawTokens.length === 0) continue;

    const plainLine = rawTokens
      .map((t) => t.text + (t.hadTrailingSpace ? ' ' : ''))
      .join('')
      .trim();

    if (!plainLine) continue;
    if (EN_CREDIT_RE.test(plainLine) || CJK_CREDIT_RE.test(plainLine)) continue;
    if (lineIndex === 0 && plainLine.includes(' - ')) {
      const [left, right] = plainLine.split(' - ', 2);
      if (
        !titleHint ||
        similarity(left, titleHint) >= 0.5 ||
        similarity(right ?? '', titleHint) >= 0.5
      ) {
        continue;
      }
    }

    // Attach standalone opening/closing punctuation tokens to neighboring words
    const merged: KrcWordToken[] = [];
    let pendingPrefix = '';
    let pendingPrefixStartMs: number | null = null;

    for (const tok of rawTokens) {
      if (OPENING_PUNCT_RE.test(tok.text)) {
        pendingPrefix += tok.text;
        if (pendingPrefixStartMs === null) pendingPrefixStartMs = tok.startMs;
        continue;
      }

      if (CLOSING_PUNCT_RE.test(tok.text) && merged.length > 0) {
        const prev = merged[merged.length - 1];
        prev.text += tok.text;
        prev.endMs = Math.max(prev.endMs, tok.endMs);
        prev.hadTrailingSpace = prev.hadTrailingSpace || tok.hadTrailingSpace;
        continue;
      }

      const nextTok: KrcWordToken = {
        startMs:
          pendingPrefixStartMs !== null
            ? Math.min(pendingPrefixStartMs, tok.startMs)
            : tok.startMs,
        endMs: tok.endMs,
        text: pendingPrefix + tok.text,
        hadTrailingSpace: tok.hadTrailingSpace,
      };
      pendingPrefix = '';
      pendingPrefixStartMs = null;
      merged.push(nextTok);
    }

    if (pendingPrefix && merged.length > 0) {
      merged[merged.length - 1].text += pendingPrefix;
    }

    if (merged.length === 0) continue;

    let formattedBody = '';
    for (let i = 0; i < merged.length; i++) {
      const w = merged[i];
      const next = i + 1 < merged.length ? merged[i + 1] : null;
      formattedBody += `<${formatLrcTimestamp(w.startMs)}>${w.text}`;
      if (next) {
        const needsSpace =
          w.hadTrailingSpace ||
          (/[A-Za-z0-9'".,!?)\]]$/.test(w.text) && /^[A-Za-z0-9'"(\[]/.test(next.text));
        if (needsSpace) {
          formattedBody += ' ';
        }
      }
    }

    const lastEndMs = merged[merged.length - 1].endMs;
    formattedBody += `<${formatLrcTimestamp(lastEndMs)}>`;
    enhancedLines.push(`[${formatLrcTimestamp(lineStartMs)}]${formattedBody}`);
  }

  return enhancedLines.length >= 3 ? enhancedLines.join('\n') : null;
}

async function fetchJsonWithTimeout<T>(url: string, callerSignal: AbortSignal): Promise<T | null> {
  const timeoutController = new AbortController();
  const timer = setTimeout(() => timeoutController.abort(), KUGOU_TIMEOUT_MS);

  const onAbort = () => timeoutController.abort();
  if (callerSignal.aborted) {
    clearTimeout(timer);
    throw new DOMException('Aborted', 'AbortError');
  }
  callerSignal.addEventListener('abort', onAbort, { once: true });

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
      signal: timeoutController.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch (err) {
    if ((err as Error)?.name === 'AbortError' && callerSignal.aborted) {
      throw err;
    }
    return null;
  } finally {
    clearTimeout(timer);
    callerSignal.removeEventListener('abort', onAbort);
  }
}

async function searchKugouSongHash(
  target: { title: string; artist: string; durationSec: number },
  callerSignal: AbortSignal
): Promise<KugouSongInfo | null> {
  const queries = [
    `${target.title} ${target.artist}`.trim(),
    target.title.trim(),
  ].filter((q, idx, arr) => Boolean(q) && arr.indexOf(q) === idx);

  for (const query of queries) {
    let songData: KugouSongSearchResponse | null = null;
    for (const baseUrl of KUGOU_SONG_SEARCH_URLS) {
      const params = new URLSearchParams({
        format: 'json',
        keyword: query,
        page: '1',
        pagesize: '5',
      });
      songData = await fetchJsonWithTimeout<KugouSongSearchResponse>(
        `${baseUrl}?${params.toString()}`,
        callerSignal
      );
      if (songData?.data?.info && songData.data.info.length > 0) break;
    }

    const items = songData?.data?.info;
    if (!Array.isArray(items) || items.length === 0) continue;

    let best: KugouSongInfo | null = null;
    let bestScore = Number.NEGATIVE_INFINITY;

    for (const item of items) {
      if (!item?.hash) continue;

      const songDurSec = typeof item.duration === 'number' ? item.duration : 0;
      let durationDiff = 0;
      if (target.durationSec > 0 && songDurSec > 0) {
        durationDiff = Math.abs(songDurSec - target.durationSec);
        if (durationDiff > MAX_DURATION_DIFF_SEC) continue;
      }

      const titleSim = target.title ? similarity(item.songname ?? '', target.title) : 1;
      if (target.title && titleSim < 0.45) continue;

      const artistSim = target.artist ? similarity(item.singername ?? '', target.artist) : 0.5;
      const score = titleSim * 40 + artistSim * 25 - durationDiff * 1.5;

      if (score > bestScore) {
        bestScore = score;
        best = item;
      }
    }

    if (best) return best;
  }

  return null;
}

function pickBestKrcCandidate(
  candidates: KugouCandidate[] | undefined,
  target: { title: string; artist: string; durationSec: number },
  requireTitleMatch: boolean
): KugouCandidate | null {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;

  let best: KugouCandidate | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (const cand of candidates) {
    if (!cand?.id || !cand?.accesskey) continue;

    const candDurSec =
      typeof cand.duration === 'number' && cand.duration > 0
        ? Math.round(cand.duration / 1000)
        : 0;
    let durationDiff = 0;
    if (target.durationSec > 0 && candDurSec > 0) {
      durationDiff = Math.abs(candDurSec - target.durationSec);
      if (durationDiff > MAX_DURATION_DIFF_SEC) continue;
    }

    const titleSim = target.title ? similarity(cand.song ?? '', target.title) : 1;
    if (requireTitleMatch && target.title && titleSim < 0.45) continue;

    const artistSim = target.artist ? similarity(cand.singer ?? '', target.artist) : 0.5;
    const score =
      titleSim * 40 + artistSim * 20 + (cand.score ?? 0) * 0.1 - durationDiff * 1.5;

    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  return best;
}

export async function fetchKugouWordSyncedLyrics(
  target: { title: string; artist: string; durationSec: number },
  callerSignal: AbortSignal
): Promise<LrcLibRecord | null> {
  if (!target.title) return null;

  const durationMs = target.durationSec > 0 ? target.durationSec * 1000 : 0;
  let chosenCandidate: KugouCandidate | null = null;
  let matchedSongInfo: KugouSongInfo | null = null;

  // Strategy A: Lookup song hash first (handles Japanese / non-Latin artist aliases cleanly)
  matchedSongInfo = await searchKugouSongHash(target, callerSignal);
  if (matchedSongInfo?.hash) {
    const krcParams = new URLSearchParams({
      ver: '1',
      man: 'yes',
      client: 'mobi',
      hash: matchedSongInfo.hash,
    });
    if (durationMs > 0) krcParams.set('duration', String(durationMs));

    const searchData = await fetchJsonWithTimeout<KugouKrcSearchResponse>(
      `${KUGOU_KRC_SEARCH_URL}?${krcParams.toString()}`,
      callerSignal
    );
    chosenCandidate = pickBestKrcCandidate(searchData?.candidates, target, false);
  }

  // Strategy B: Direct keyword search fallback
  if (!chosenCandidate) {
    const keyword = target.artist ? `${target.artist} - ${target.title}` : target.title;
    const krcParams = new URLSearchParams({
      ver: '1',
      man: 'yes',
      client: 'mobi',
      keyword,
    });
    if (durationMs > 0) krcParams.set('duration', String(durationMs));

    const searchData = await fetchJsonWithTimeout<KugouKrcSearchResponse>(
      `${KUGOU_KRC_SEARCH_URL}?${krcParams.toString()}`,
      callerSignal
    );
    chosenCandidate = pickBestKrcCandidate(searchData?.candidates, target, true);
  }

  if (!chosenCandidate) return null;

  const dlParams = new URLSearchParams({
    ver: '1',
    client: 'pc',
    id: chosenCandidate.id,
    accesskey: chosenCandidate.accesskey,
    fmt: 'krc',
    charset: 'utf8',
  });

  const dlData = await fetchJsonWithTimeout<KugouKrcDownloadResponse>(
    `${KUGOU_KRC_DOWNLOAD_URL}?${dlParams.toString()}`,
    callerSignal
  );

  const decoded = dlData?.content ? decodeKrcBase64(dlData.content) : null;
  if (!decoded) return null;

  const enhancedLrc = convertKrcToEnhancedLrc(decoded, target.title);
  if (!enhancedLrc) return null;

  const plainLyrics = enhancedLrc
    .replace(/\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/g, '')
    .replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '')
    .trim();

  const numericId = Number.parseInt(chosenCandidate.id, 10);
  const safeId = Number.isFinite(numericId)
    ? -(2_000_000_000 + (Math.abs(numericId) % 900_000_000))
    : -2_000_000_001;

  const candDurSec =
    typeof chosenCandidate.duration === 'number' && chosenCandidate.duration > 0
      ? Math.round(chosenCandidate.duration / 1000)
      : target.durationSec;

  return {
    id: safeId,
    trackName: matchedSongInfo?.songname || chosenCandidate.song || target.title,
    artistName: matchedSongInfo?.singername || chosenCandidate.singer || target.artist,
    albumName: matchedSongInfo?.album_name || '',
    duration: candDurSec,
    instrumental: false,
    plainLyrics,
    syncedLyrics: enhancedLrc,
  };
}
