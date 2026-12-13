import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { isJapaneseText, JapaneseService } from './japanese-service';
import { fetchKugouWordSyncedLyrics } from './kugou-krc';
import { pickBestCandidate } from './lyrics-matcher';
import { fetchNetEaseWordSyncedLyrics } from './netease-yrc';
import {
  IDLE_LYRICS_STATE,
  type JapaneseLineData,
  type LrcLibRecord,
  type LyricsState,
  type LyricsStatus,
} from './lyrics-types';
import { CleanedTrackMetadata, cleanTrackMetadata } from './title-cleaner';
import { TranslationService } from './translation-service';
import type { MediaState } from './types';

const LRCLIB_BASE = 'https://lrclib.net';
const USER_AGENT = 'FloatingLyricsApp/0.1.0';
const NOT_FOUND_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const FETCH_DEBOUNCE_MS = 100;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_CACHE_ENTRIES = 500;

const LRC_TAG_RE = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const ENHANCED_WORD_TAG_RE = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;

interface CacheEntry {
  fetchedAt: number;
  record: LrcLibRecord | null;
}

interface TrackOverrideEntry {
  offsetMs?: number;
  selectedRecord?: LrcLibRecord;
  updatedAt: number;
}

type CacheStore = Record<string, CacheEntry>;
type OverrideStore = Record<string, TrackOverrideEntry>;

export interface LanguageConfig {
  autoRomaji: boolean;
  translateEnabled: boolean;
  translateTargetLang: string;
}

function extractOrderedSyncedLineTexts(lrcContent: string): string[] {
  const rows: { timeMs: number; text: string }[] = [];
  for (const rawLine of lrcContent.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    LRC_TAG_RE.lastIndex = 0;
    const matches = [...trimmed.matchAll(LRC_TAG_RE)];
    if (matches.length === 0) continue;

    const text = trimmed
      .replace(LRC_TAG_RE, '')
      .replace(ENHANCED_WORD_TAG_RE, '')
      .trim();

    for (const match of matches) {
      const minutes = Number.parseInt(match[1], 10);
      const seconds = Number.parseInt(match[2], 10);
      const fracRaw = match[3] ?? '0';
      const msPart =
        fracRaw.length === 1
          ? Number.parseInt(fracRaw, 10) * 100
          : fracRaw.length === 2
            ? Number.parseInt(fracRaw, 10) * 10
            : Number.parseInt(fracRaw.slice(0, 3), 10);

      if (Number.isNaN(minutes) || Number.isNaN(seconds) || Number.isNaN(msPart)) continue;
      rows.push({
        timeMs: minutes * 60_000 + seconds * 1000 + msPart,
        text,
      });
    }
  }
  rows.sort((a, b) => a.timeMs - b.timeMs);
  return rows.map((r) => r.text);
}

function extractOrderedPlainLineTexts(plainContent: string): string[] {
  return plainContent.split(/\r?\n/).map((line) => line.trim());
}

export class LyricsService extends EventEmitter {
  private cachePath = '';
  private overridesPath = '';
  private cache: CacheStore = {};
  private overrides: OverrideStore = {};
  private initialized = false;

  private activeTrackKey = '';
  private activeDurationSec = 0;
  private currentState: LyricsState = IDLE_LYRICS_STATE;
  private languageConfig: LanguageConfig = {
    autoRomaji: true,
    translateEnabled: false,
    translateTargetLang: 'id',
  };

  private readonly japaneseService = new JapaneseService();
  private readonly translationService = new TranslationService();

  private fetchDebounceTimer: NodeJS.Timeout | null = null;
  private fetchAbortController: AbortController | null = null;
  private manualSearchAbortController: AbortController | null = null;
  private enrichAbortController: AbortController | null = null;
  private writeQueue: Promise<void> = Promise.resolve();

  public init(): void {
    if (this.initialized) return;
    this.initialized = true;

    const userDataDir = app.getPath('userData');
    this.cachePath = path.join(userDataDir, 'lyrics-cache.json');
    this.overridesPath = path.join(userDataDir, 'track-overrides.json');

    this.cache = this.readJsonSync<CacheStore>(this.cachePath, {});
    this.overrides = this.readJsonSync<OverrideStore>(this.overridesPath, {});
    this.japaneseService.init();
    this.translationService.init();
  }

  public async warmUp(): Promise<void> {
    this.init();
    await this.japaneseService.warmUp();
  }

  public getState(): LyricsState {
    return this.currentState;
  }

  public updateLanguageConfig(next: LanguageConfig): void {
    const changed =
      this.languageConfig.autoRomaji !== next.autoRomaji ||
      this.languageConfig.translateEnabled !== next.translateEnabled ||
      this.languageConfig.translateTargetLang !== next.translateTargetLang;

    this.languageConfig = { ...next };
    if (!changed) return;

    if (this.currentState.status === 'synced' || this.currentState.status === 'plain') {
      void this.enrichCurrentLyrics(this.currentState);
    }
  }

  public handleMediaState(media: MediaState): void {
    this.init();

    if (!media.title || !media.title.trim()) {
      this.cancelPendingFetch();
      this.cancelPendingEnrich();
      if (this.activeTrackKey !== '') {
        this.activeTrackKey = '';
        this.activeDurationSec = 0;
        this.setState(IDLE_LYRICS_STATE);
      }
      return;
    }

    const cleaned = cleanTrackMetadata({
      title: media.title,
      artist: media.artist,
      album: media.album,
      sourceAppId: media.sourceAppId,
      durationMs: media.durationMs,
    });

    const isSameTrack = cleaned.trackKey === this.activeTrackKey;
    const durationArrivedLater =
      isSameTrack &&
      this.activeDurationSec === 0 &&
      cleaned.durationSec > 0 &&
      !this.currentState.isManualOverride &&
      this.currentState.status !== 'synced';

    if (isSameTrack && !durationArrivedLater) {
      return;
    }

    this.cancelPendingFetch();
    this.cancelPendingEnrich();
    this.activeTrackKey = cleaned.trackKey;
    this.activeDurationSec = cleaned.durationSec;

    const override = this.overrides[cleaned.trackKey];
    const offsetMs = override?.offsetMs ?? 0;

    if (override?.selectedRecord) {
      const next = this.buildStateFromRecord(cleaned, override.selectedRecord, offsetMs, true);
      this.setState(next);
      void this.enrichCurrentLyrics(next);
      return;
    }

    const cacheKey = this.buildCacheKey(cleaned);
    const cached = this.cache[cacheKey];
    if (cached && this.isCacheValid(cached)) {
      cached.fetchedAt = Date.now();
      if (cached.record) {
        const next = this.buildStateFromRecord(cleaned, cached.record, offsetMs, false);
        this.setState(next);
        void this.enrichCurrentLyrics(next);
      } else {
        this.setState(this.buildNotFoundState(cleaned, offsetMs));
      }
      return;
    }

    this.fetchDebounceTimer = setTimeout(() => {
      this.fetchDebounceTimer = null;
      this.setState({
        ...IDLE_LYRICS_STATE,
        trackKey: cleaned.trackKey,
        cleanTitle: cleaned.title,
        cleanArtist: cleaned.artist,
        status: 'loading',
        offsetMs,
      });
      void this.fetchAndApplyLyrics(cleaned);
    }, FETCH_DEBOUNCE_MS);
  }

  public adjustOffset(deltaMs: number): LyricsState {
    this.init();
    if (!this.activeTrackKey) return this.currentState;

    const nextOffset = this.currentState.offsetMs + deltaMs;
    return this.saveOffset(nextOffset);
  }

  public resetOffset(): LyricsState {
    this.init();
    if (!this.activeTrackKey) return this.currentState;

    return this.saveOffset(0);
  }

  public selectManualLyric(record: LrcLibRecord): LyricsState {
    this.init();
    if (!this.activeTrackKey) return this.currentState;

    const existing = this.overrides[this.activeTrackKey] ?? { updatedAt: Date.now() };
    this.overrides[this.activeTrackKey] = {
      ...existing,
      selectedRecord: record,
      updatedAt: Date.now(),
    };
    this.persistJson(this.overridesPath, this.overrides);

    const nextState = this.buildStateFromRecord(
      {
        trackKey: this.activeTrackKey,
        title: this.currentState.cleanTitle || record.trackName,
        artist: this.currentState.cleanArtist || record.artistName,
      },
      record,
      existing.offsetMs ?? this.currentState.offsetMs,
      true
    );

    this.setState(nextState);
    void this.enrichCurrentLyrics(nextState);
    return nextState;
  }

  public async searchManual(query: string): Promise<LrcLibRecord[]> {
    const trimmed = query.trim();
    if (!trimmed) return [];

    if (this.manualSearchAbortController) {
      this.manualSearchAbortController.abort();
    }
    const controller = new AbortController();
    this.manualSearchAbortController = controller;

    try {
      const results = await this.fetchSearch(trimmed, controller.signal);
      return results.filter(
        (item) =>
          Boolean(item.syncedLyrics?.trim()) ||
          Boolean(item.plainLyrics?.trim()) ||
          item.instrumental
      );
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        return [];
      }
      throw err;
    } finally {
      if (this.manualSearchAbortController === controller) {
        this.manualSearchAbortController = null;
      }
    }
  }

  public dispose(): void {
    this.cancelPendingFetch();
    this.cancelPendingEnrich();
    if (this.manualSearchAbortController) {
      this.manualSearchAbortController.abort();
      this.manualSearchAbortController = null;
    }
  }

  private saveOffset(nextOffsetMs: number): LyricsState {
    const clamped = Math.max(-30_000, Math.min(30_000, Math.round(nextOffsetMs)));
    const existing = this.overrides[this.activeTrackKey] ?? { updatedAt: Date.now() };
    this.overrides[this.activeTrackKey] = {
      ...existing,
      offsetMs: clamped,
      updatedAt: Date.now(),
    };
    this.persistJson(this.overridesPath, this.overrides);

    const nextState: LyricsState = {
      ...this.currentState,
      offsetMs: clamped,
    };
    this.setState(nextState);
    return nextState;
  }

  private cancelPendingFetch(): void {
    if (this.fetchDebounceTimer) {
      clearTimeout(this.fetchDebounceTimer);
      this.fetchDebounceTimer = null;
    }
    if (this.fetchAbortController) {
      this.fetchAbortController.abort();
      this.fetchAbortController = null;
    }
  }

  private cancelPendingEnrich(): void {
    if (this.enrichAbortController) {
      this.enrichAbortController.abort();
      this.enrichAbortController = null;
    }
  }

  private async enrichCurrentLyrics(state: LyricsState): Promise<void> {
    this.cancelPendingEnrich();

    if (state.status !== 'synced' && state.status !== 'plain') {
      return;
    }

    const lines =
      state.status === 'synced' && state.syncedLyrics
        ? extractOrderedSyncedLineTexts(state.syncedLyrics)
        : state.plainLyrics
          ? extractOrderedPlainLineTexts(state.plainLyrics)
          : [];

    if (lines.length === 0) return;

    const joined = lines.join('\n');
    const isJp = isJapaneseText(joined);
    const cacheId = state.matchedRecord?.id
      ? `${state.trackKey}#${state.matchedRecord.id}#${state.status}`
      : `${state.trackKey}#${state.status}`;

    const needRomaji = isJp && this.languageConfig.autoRomaji;
    const needTranslate = this.languageConfig.translateEnabled;
    const targetLang = this.languageConfig.translateTargetLang;

    if (!needRomaji && !needTranslate) {
      if (
        this.currentState.trackKey === state.trackKey &&
        (this.currentState.isJapanese !== isJp ||
          Object.keys(this.currentState.japaneseLines).length > 0 ||
          Object.keys(this.currentState.translations).length > 0 ||
          this.currentState.translationLoading)
      ) {
        this.setState({
          ...this.currentState,
          isJapanese: isJp,
          japaneseLines: {},
          translations: {},
          translationLang: null,
          translationLoading: false,
        });
      }
      return;
    }

    const controller = new AbortController();
    this.enrichAbortController = controller;
    const { signal } = controller;

    if (needTranslate) {
      this.setState({
        ...this.currentState,
        isJapanese: isJp,
        translationLang: targetLang,
        translationLoading: true,
        japaneseLines: needRomaji ? this.currentState.japaneseLines : {},
      });
    } else if (this.currentState.isJapanese !== isJp) {
      this.setState({
        ...this.currentState,
        isJapanese: isJp,
        translations: {},
        translationLang: null,
        translationLoading: false,
      });
    }

    try {
      const jpPromise: Promise<Record<number, JapaneseLineData>> = needRomaji
        ? this.japaneseService.convertLines(cacheId, lines).catch((err) => {
            console.warn('[LyricsService] Japanese conversion failed:', err);
            return {};
          })
        : Promise.resolve({});

      const trPromise: Promise<Record<number, string>> = needTranslate
        ? (async () => {
            if (!this.translationService.hasCache(cacheId, targetLang)) {
              await new Promise<void>((resolve, reject) => {
                const timer = setTimeout(() => {
                  signal.removeEventListener('abort', onAbort);
                  resolve();
                }, 250);
                const onAbort = () => {
                  clearTimeout(timer);
                  reject(new DOMException('Aborted', 'AbortError'));
                };
                if (signal.aborted) {
                  clearTimeout(timer);
                  reject(new DOMException('Aborted', 'AbortError'));
                  return;
                }
                signal.addEventListener('abort', onAbort, { once: true });
              });
            }
            return this.translationService.translateLines(cacheId, lines, targetLang, signal);
          })().catch((err) => {
            if ((err as Error)?.name !== 'AbortError') {
              console.warn('[LyricsService] Translation failed:', err);
            }
            return {};
          })
        : Promise.resolve({});

      const [japaneseLines, translations] = await Promise.all([jpPromise, trPromise]);
      if (signal.aborted || this.currentState.trackKey !== state.trackKey) return;

      this.setState({
        ...this.currentState,
        isJapanese: isJp,
        japaneseLines: needRomaji ? japaneseLines : {},
        translations: needTranslate ? translations : {},
        translationLang: needTranslate ? targetLang : null,
        translationLoading: false,
      });
    } finally {
      if (this.enrichAbortController === controller) {
        this.enrichAbortController = null;
      }
    }
  }

  private async fetchAndApplyLyrics(cleaned: CleanedTrackMetadata): Promise<void> {
    const controller = new AbortController();
    this.fetchAbortController = controller;
    const { signal } = controller;

    try {
      let bestRecord: LrcLibRecord | null = null;
      const matchTarget = {
        title: cleaned.title,
        artist: cleaned.artist,
        durationSec: cleaned.durationSec,
      };

      // Sequential cascade across word-synced providers: NetEase YRC -> Kugou KRC
      const wordSyncedPromise = (async (): Promise<LrcLibRecord | null> => {
        const yrc = await fetchNetEaseWordSyncedLyrics(matchTarget, signal).catch((err) => {
          if ((err as Error)?.name === 'AbortError') throw err;
          return null;
        });
        if (yrc || signal.aborted) return yrc;

        return fetchKugouWordSyncedLyrics(matchTarget, signal).catch((err) => {
          if ((err as Error)?.name === 'AbortError') throw err;
          return null;
        });
      })();

      // Step 1: exact GET /api/get when artist & title are available
      if (cleaned.title && cleaned.artist) {
        const exact = await this.fetchExactGet(cleaned, signal);
        if (signal.aborted || this.activeTrackKey !== cleaned.trackKey) return;

        if (exact && (exact.syncedLyrics?.trim() || exact.instrumental)) {
          bestRecord = exact;
        } else if (exact && exact.plainLyrics?.trim()) {
          bestRecord = exact;
        }
      }

      // Step 2: fallback GET /api/search?q=... if missing or no syncedLyrics yet
      if (!bestRecord || (!bestRecord.syncedLyrics?.trim() && !bestRecord.instrumental)) {
        const primaryQuery = cleaned.searchQuery || cleaned.title;
        if (primaryQuery) {
          const candidates = await this.fetchSearch(primaryQuery, signal);
          if (signal.aborted || this.activeTrackKey !== cleaned.trackKey) return;

          const picked = pickBestCandidate(candidates, matchTarget);
          if (picked && (picked.syncedLyrics?.trim() || !bestRecord)) {
            bestRecord = picked;
          }
        }

        // Secondary fallback query without feat./ft. tags if still not synced
        if (
          (!bestRecord || (!bestRecord.syncedLyrics?.trim() && !bestRecord.instrumental)) &&
          cleaned.fallbackSearchQuery &&
          cleaned.fallbackSearchQuery !== cleaned.searchQuery
        ) {
          const fallbackCandidates = await this.fetchSearch(cleaned.fallbackSearchQuery, signal);
          if (signal.aborted || this.activeTrackKey !== cleaned.trackKey) return;

          const pickedFallback = pickBestCandidate(fallbackCandidates, matchTarget);
          if (pickedFallback && (pickedFallback.syncedLyrics?.trim() || !bestRecord)) {
            bestRecord = pickedFallback;
          }
        }
      }

      // Prefer real word-synced (NetEase YRC / Kugou KRC) over line-only LRCLIB
      const wordSyncedRecord = await wordSyncedPromise;
      if (signal.aborted || this.activeTrackKey !== cleaned.trackKey) return;

      const lrclibHasWordTags = Boolean(
        bestRecord?.syncedLyrics && /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/.test(bestRecord.syncedLyrics)
      );
      if (wordSyncedRecord && !lrclibHasWordTags && !bestRecord?.instrumental) {
        bestRecord = wordSyncedRecord;
      }

      if (signal.aborted || this.activeTrackKey !== cleaned.trackKey) return;

      const cacheKey = this.buildCacheKey(cleaned);
      this.setCacheEntry(cacheKey, bestRecord);

      const offsetMs = this.overrides[cleaned.trackKey]?.offsetMs ?? 0;
      if (bestRecord) {
        const next = this.buildStateFromRecord(cleaned, bestRecord, offsetMs, false);
        this.setState(next);
        void this.enrichCurrentLyrics(next);
      } else {
        this.setState(this.buildNotFoundState(cleaned, offsetMs));
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || signal.aborted) {
        return;
      }
      if (this.activeTrackKey !== cleaned.trackKey) return;

      const offsetMs = this.overrides[cleaned.trackKey]?.offsetMs ?? 0;
      this.setState({
        ...IDLE_LYRICS_STATE,
        trackKey: cleaned.trackKey,
        cleanTitle: cleaned.title,
        cleanArtist: cleaned.artist,
        status: 'error',
        offsetMs,
        errorMessage:
          (err as Error)?.name === 'TimeoutError'
            ? 'Koneksi LRCLIB timeout'
            : err instanceof Error
              ? err.message
              : 'Gagal mengambil lirik',
      });
    } finally {
      if (this.fetchAbortController === controller) {
        this.fetchAbortController = null;
      }
    }
  }

  private async fetchWithTimeout(
    url: string,
    callerSignal: AbortSignal
  ): Promise<Response> {
    const timeoutController = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      timeoutController.abort();
    }, FETCH_TIMEOUT_MS);

    const onCallerAbort = () => timeoutController.abort();
    if (callerSignal.aborted) {
      clearTimeout(timer);
      throw new DOMException('Aborted', 'AbortError');
    }
    callerSignal.addEventListener('abort', onCallerAbort, { once: true });

    try {
      return await fetch(url, {
        method: 'GET',
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/json',
        },
        signal: timeoutController.signal,
      });
    } catch (err) {
      if (timedOut && !callerSignal.aborted) {
        const timeoutErr = new Error('Request timed out');
        timeoutErr.name = 'TimeoutError';
        throw timeoutErr;
      }
      throw err;
    } finally {
      clearTimeout(timer);
      callerSignal.removeEventListener('abort', onCallerAbort);
    }
  }

  private async fetchExactGet(
    cleaned: CleanedTrackMetadata,
    signal: AbortSignal
  ): Promise<LrcLibRecord | null> {
    const params = new URLSearchParams();
    params.set('track_name', cleaned.title);
    params.set('artist_name', cleaned.artist);
    if (cleaned.album) {
      params.set('album_name', cleaned.album);
    }
    if (cleaned.durationSec > 0) {
      params.set('duration', String(cleaned.durationSec));
    }

    const url = `${LRCLIB_BASE}/api/get?${params.toString()}`;
    const res = await this.fetchWithTimeout(url, signal);

    if (res.status === 404) {
      return null;
    }
    if (!res.ok) {
      throw new Error(`LRCLIB /api/get HTTP ${res.status}`);
    }

    const data = (await res.json()) as LrcLibRecord;
    return data && typeof data.id === 'number' ? data : null;
  }

  private async fetchSearch(query: string, signal: AbortSignal): Promise<LrcLibRecord[]> {
    const params = new URLSearchParams();
    params.set('q', query);

    const url = `${LRCLIB_BASE}/api/search?${params.toString()}`;
    const res = await this.fetchWithTimeout(url, signal);

    if (res.status === 404) {
      return [];
    }
    if (!res.ok) {
      throw new Error(`LRCLIB /api/search HTTP ${res.status}`);
    }

    const data = (await res.json()) as unknown;
    return Array.isArray(data) ? (data as LrcLibRecord[]) : [];
  }

  private setCacheEntry(key: string, record: LrcLibRecord | null): void {
    this.cache[key] = {
      fetchedAt: Date.now(),
      record,
    };

    const keys = Object.keys(this.cache);
    if (keys.length > MAX_CACHE_ENTRIES) {
      keys.sort((a, b) => (this.cache[a]?.fetchedAt ?? 0) - (this.cache[b]?.fetchedAt ?? 0));
      const toRemove = keys.length - MAX_CACHE_ENTRIES;
      for (let i = 0; i < toRemove; i++) {
        delete this.cache[keys[i]];
      }
    }

    this.persistJson(this.cachePath, this.cache);
  }

  private buildStateFromRecord(
    cleaned: Pick<CleanedTrackMetadata, 'trackKey' | 'title' | 'artist'>,
    record: LrcLibRecord,
    offsetMs: number,
    isManualOverride: boolean
  ): LyricsState {
    let status: LyricsStatus = 'not-found';
    const synced = record.syncedLyrics?.trim() ? record.syncedLyrics : null;
    const plain = record.plainLyrics?.trim() ? record.plainLyrics : null;

    if (synced) {
      status = 'synced';
    } else if (record.instrumental) {
      status = 'instrumental';
    } else if (plain) {
      status = 'plain';
    }

    const sampleText = synced || plain || '';
    return {
      trackKey: cleaned.trackKey,
      cleanTitle: cleaned.title,
      cleanArtist: cleaned.artist,
      status,
      syncedLyrics: synced,
      plainLyrics: plain,
      instrumental: Boolean(record.instrumental),
      offsetMs,
      isManualOverride,
      matchedRecord: record,
      isJapanese: isJapaneseText(sampleText),
      japaneseLines: {},
      translations: {},
      translationLang: null,
      translationLoading: false,
    };
  }

  private buildNotFoundState(
    cleaned: Pick<CleanedTrackMetadata, 'trackKey' | 'title' | 'artist'>,
    offsetMs: number
  ): LyricsState {
    return {
      ...IDLE_LYRICS_STATE,
      trackKey: cleaned.trackKey,
      cleanTitle: cleaned.title,
      cleanArtist: cleaned.artist,
      status: 'not-found',
      offsetMs,
    };
  }

  private buildCacheKey(cleaned: CleanedTrackMetadata): string {
    return `v3::${cleaned.trackKey}::${cleaned.durationSec}`;
  }

  private isCacheValid(entry: CacheEntry): boolean {
    if (entry.record !== null) return true;
    return Date.now() - entry.fetchedAt < NOT_FOUND_TTL_MS;
  }

  private setState(next: LyricsState): void {
    this.currentState = next;
    this.emit('state', next);
  }

  private readJsonSync<T>(filePath: string, fallback: T): T {
    try {
      if (!fs.existsSync(filePath)) return fallback;
      const raw = fs.readFileSync(filePath, 'utf8');
      if (!raw.trim()) return fallback;
      return JSON.parse(raw) as T;
    } catch (err) {
      console.warn(`[LyricsService] Failed reading ${filePath}:`, err);
      return fallback;
    }
  }

  private persistJson(filePath: string, data: unknown): void {
    const snapshot = JSON.stringify(data, null, 2);
    this.writeQueue = this.writeQueue
      .then(async () => {
        await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
        await fs.promises.writeFile(filePath, snapshot, 'utf8');
      })
      .catch((err) => {
        console.warn(`[LyricsService] Failed writing ${filePath}:`, err);
      });
  }
}
