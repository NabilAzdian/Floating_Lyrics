import { MAX_DURATION_DIFF_SEC, similarity } from './lyrics-matcher';
import type { LrcLibRecord } from './lyrics-types';

const NETEASE_SEARCH_URL = 'https://music.163.com/api/cloudsearch/pc';
const NETEASE_LYRIC_URL = 'https://music.163.com/api/song/lyric';
const NETEASE_TIMEOUT_MS = 6000;
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const YRC_LINE_RE = /^\[(\d+),(\d+)\](.*)$/;
const YRC_WORD_RE = /\((\d+),(\d+),\d+\)([^(]*)/g;
const CREDIT_LINE_RE =
  /^(?:作词|作曲|编曲|制作人|混音|母带|录音|和声|吉他|贝斯|鼓|弦乐|监制|出品|发行|统筹|企划|词|曲)\s*[:：]/;
const OPENING_PUNCT_RE = /^["'(\[\u201c\u2018\u300c\u300e\u3010\uff08]+$/;
const CLOSING_PUNCT_RE = /^["'),.!?;:\u201d\u2019\u300d\u300f\u3011\uff09\u3001\u3002\uff01\uff1f]+$/;

interface NetEaseSong {
  id: number;
  name: string;
  dt?: number;
  ar?: { name?: string }[];
  al?: { name?: string };
}

interface NetEaseSearchResponse {
  result?: {
    songs?: NetEaseSong[];
  };
}

interface NetEaseLyricResponse {
  yrc?: {
    lyric?: string;
  };
}

interface YrcWordToken {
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

export function convertYrcToEnhancedLrc(yrc: string): string | null {
  if (!yrc || !yrc.trim()) return null;

  const enhancedLines: string[] = [];

  for (const rawLine of yrc.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('{')) continue;

    const lineMatch = trimmed.match(YRC_LINE_RE);
    if (!lineMatch) continue;

    const lineStartMs = Number.parseInt(lineMatch[1], 10);
    const body = lineMatch[3] ?? '';
    if (Number.isNaN(lineStartMs) || !body) continue;

    YRC_WORD_RE.lastIndex = 0;
    const rawTokens: YrcWordToken[] = [];
    for (const m of body.matchAll(YRC_WORD_RE)) {
      const startMs = Number.parseInt(m[1], 10);
      const durMs = Number.parseInt(m[2], 10);
      const rawText = m[3] ?? '';
      const cleanWord = rawText.trim();
      if (!cleanWord || Number.isNaN(startMs)) continue;

      rawTokens.push({
        startMs,
        endMs: startMs + Math.max(80, Number.isNaN(durMs) ? 300 : durMs),
        text: cleanWord,
        hadTrailingSpace: /\s$/.test(rawText),
      });
    }

    if (rawTokens.length === 0) continue;

    const plainLine = rawTokens.map((t) => t.text).join('').trim();
    if (!plainLine || CREDIT_LINE_RE.test(plainLine)) continue;

    // Attach standalone punctuation tokens to neighboring words
    const merged: YrcWordToken[] = [];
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

      const nextTok: YrcWordToken = {
        startMs: pendingPrefixStartMs !== null ? Math.min(pendingPrefixStartMs, tok.startMs) : tok.startMs,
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

async function fetchNetEaseJson<T>(
  url: string,
  init: RequestInit,
  callerSignal: AbortSignal
): Promise<T | null> {
  const timeoutController = new AbortController();
  const timer = setTimeout(() => timeoutController.abort(), NETEASE_TIMEOUT_MS);

  const onAbort = () => timeoutController.abort();
  if (callerSignal.aborted) {
    clearTimeout(timer);
    throw new DOMException('Aborted', 'AbortError');
  }
  callerSignal.addEventListener('abort', onAbort, { once: true });

  try {
    const res = await fetch(url, {
      ...init,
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

export async function fetchNetEaseWordSyncedLyrics(
  target: { title: string; artist: string; durationSec: number },
  callerSignal: AbortSignal
): Promise<LrcLibRecord | null> {
  const query = `${target.title} ${target.artist}`.trim();
  if (!query) return null;

  const searchBody = new URLSearchParams({
    s: query,
    type: '1',
    limit: '5',
  }).toString();

  const searchData = await fetchNetEaseJson<NetEaseSearchResponse>(
    NETEASE_SEARCH_URL,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': USER_AGENT,
        Referer: 'https://music.163.com/',
      },
      body: searchBody,
    },
    callerSignal
  );

  const songs = searchData?.result?.songs;
  if (!Array.isArray(songs) || songs.length === 0) return null;

  let bestSong: NetEaseSong | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (const song of songs) {
    if (!song || typeof song.id !== 'number') continue;

    const songDurationSec = typeof song.dt === 'number' && song.dt > 0 ? Math.round(song.dt / 1000) : 0;
    let durationDiff = 0;
    if (target.durationSec > 0 && songDurationSec > 0) {
      durationDiff = Math.abs(songDurationSec - target.durationSec);
      if (durationDiff > MAX_DURATION_DIFF_SEC) continue;
    }

    const titleSim = target.title ? similarity(song.name ?? '', target.title) : 1;
    if (target.title && titleSim < 0.45) continue;

    const artistNames = (song.ar ?? []).map((a) => a.name ?? '').filter(Boolean).join(' ');
    const artistSim = target.artist ? similarity(artistNames, target.artist) : 0.5;
    if (target.artist && artistSim < 0.35) continue;

    const score = titleSim * 40 + artistSim * 30 - durationDiff * 1.5;
    if (score > bestScore) {
      bestScore = score;
      bestSong = song;
    }
  }

  if (!bestSong) return null;

  const lyricUrl = `${NETEASE_LYRIC_URL}?id=${bestSong.id}&lv=1&yv=1`;
  const lyricData = await fetchNetEaseJson<NetEaseLyricResponse>(
    lyricUrl,
    {
      method: 'GET',
      headers: {
        'User-Agent': USER_AGENT,
        Referer: 'https://music.163.com/',
      },
    },
    callerSignal
  );

  const rawYrc = lyricData?.yrc?.lyric;
  if (!rawYrc) return null;

  const enhancedLrc = convertYrcToEnhancedLrc(rawYrc);
  if (!enhancedLrc) return null;

  const plainLyrics = enhancedLrc
    .replace(/\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/g, '')
    .replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '')
    .trim();

  const songDurationSec =
    typeof bestSong.dt === 'number' && bestSong.dt > 0
      ? Math.round(bestSong.dt / 1000)
      : target.durationSec;

  return {
    id: -Math.abs(bestSong.id),
    trackName: bestSong.name || target.title,
    artistName: (bestSong.ar ?? []).map((a) => a.name ?? '').filter(Boolean).join(', ') || target.artist,
    albumName: bestSong.al?.name ?? '',
    duration: songDurationSec,
    instrumental: false,
    plainLyrics,
    syncedLyrics: enhancedLrc,
  };
}
