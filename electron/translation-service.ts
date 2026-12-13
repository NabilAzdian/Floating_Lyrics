import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import * as wanakana from 'wanakana';

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const TRANSLATE_TIMEOUT_MS = 10_000;
const MAX_CHUNK_CHARS = 4000;
const MAX_CHUNK_LINES = 60;
const COOLDOWN_429_MS = 60_000;
const MAX_CACHE_ENTRIES = 300;
const ENHANCED_TAG_RE = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;
const JP_KANA_RE = /[\u3040-\u309F\u30A0-\u30FF]/;
const JP_OR_CJK_RE = /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF\u3400-\u4DBF]/;
const ROMAJI_PARTICLES_RE =
  /\b(wa|no|ga|wo|ni|de|mo|ne|yo|kara|kedo|kimi|boku|watashi|sono|kono|ano|nai|desu|masu|da|na|te|to)\b/i;

interface TranslationCacheEntry {
  updatedAt: number;
  lines: Record<number, string>;
}

type TranslationCacheStore = Record<string, TranslationCacheEntry>;

interface UniqueLineGroup {
  uniqueIndex: number;
  text: string;
  targetIndices: number[];
}

interface TranslateProviderResponse {
  text: string;
  detectedLang: string | null;
}

class Http429Error extends Error {
  constructor(provider: string) {
    super(`Translation HTTP 429 (${provider})`);
    this.name = 'Http429Error';
  }
}

function normalizeLangCode(code: string | null | undefined): string {
  if (!code) return '';
  const base = code.trim().toLowerCase().split(/[-_]/)[0];
  if (base === 'in') return 'id';
  return base;
}

function ratioConvertedToHiragana(sample: string): number {
  const letters = sample.replace(/[^a-zA-Z]/g, '');
  if (!letters) return 0;
  const converted = wanakana.toHiragana(letters);
  let kanaCount = 0;
  for (const ch of converted) {
    if (/[\u3040-\u309F]/.test(ch)) {
      kanaCount++;
    }
  }
  return kanaCount / Math.max(1, converted.length);
}

function looksLikeJapaneseRomaji(lines: string[]): boolean {
  const joined = lines.join(' ');
  if (!joined || JP_OR_CJK_RE.test(joined)) return false;
  if (!ROMAJI_PARTICLES_RE.test(joined)) return false;
  return ratioConvertedToHiragana(joined) >= 0.7;
}

export class TranslationService {
  private cachePath = '';
  private cache: TranslationCacheStore = {};
  private initialized = false;
  private writeQueue: Promise<void> = Promise.resolve();

  public gtxCooldownUntil = 0;
  public clients5CooldownUntil = 0;

  public init(): void {
    if (this.initialized) return;
    this.initialized = true;
    try {
      const userDataDir = app?.getPath ? app.getPath('userData') : '';
      if (userDataDir) {
        this.cachePath = path.join(userDataDir, 'translations-cache.json');
        this.cache = this.readJsonSync<TranslationCacheStore>(this.cachePath, {});
      }
    } catch {
      // Allow standalone test execution without Electron app
    }
  }

  public hasCache(cacheKey: string, targetLang: string): boolean {
    this.init();
    const fullKey = `v3::${cacheKey}::${targetLang}`;
    return Boolean(this.cache[fullKey]?.lines);
  }

  public async translateLines(
    cacheKey: string,
    lines: string[],
    targetLang: string,
    signal?: AbortSignal
  ): Promise<Record<number, string>> {
    this.init();

    const fullKey = `v3::${cacheKey}::${targetLang}`;
    const cached = this.cache[fullKey];
    if (cached && cached.lines) {
      cached.updatedAt = Date.now();
      return cached.lines;
    }

    // Deduplicate identical lines so repeated chorus/refrain lines only get translated once
    const groupByText = new Map<string, UniqueLineGroup>();
    const uniqueGroups: UniqueLineGroup[] = [];

    for (let i = 0; i < lines.length; i++) {
      const clean = lines[i].replace(ENHANCED_TAG_RE, '').replace(/\r?\n/g, ' ').trim();
      if (!clean || /^[•\s♪♫\-~.]+$/.test(clean)) continue;

      const existing = groupByText.get(clean);
      if (existing) {
        existing.targetIndices.push(i);
      } else {
        const group: UniqueLineGroup = {
          uniqueIndex: uniqueGroups.length,
          text: clean,
          targetIndices: [i],
        };
        groupByText.set(clean, group);
        uniqueGroups.push(group);
      }
    }

    if (uniqueGroups.length === 0) {
      return {};
    }

    const normTarget = normalizeLangCode(targetLang);
    const sampleTexts = uniqueGroups.slice(0, 12).map((g) => g.text);
    const isRomaji = looksLikeJapaneseRomaji(sampleTexts);
    const isJapaneseScript = JP_KANA_RE.test(sampleTexts.join(' '));

    // Skip immediately (0 HTTP calls) when target is Japanese and lyrics are already Japanese
    if (normTarget === 'ja' && (isJapaneseScript || isRomaji)) {
      this.setCacheEntry(fullKey, {});
      return {};
    }

    let sourceLang = isRomaji ? 'ja' : 'auto';
    let payloadGroups: UniqueLineGroup[] = isRomaji
      ? uniqueGroups.map((g) => ({ ...g, text: wanakana.toHiragana(g.text) }))
      : uniqueGroups;

    const firstPass = await this.translateAllChunks(
      payloadGroups,
      sourceLang,
      targetLang,
      signal
    );

    if (
      sourceLang === 'auto' &&
      firstPass.detectedLang &&
      normalizeLangCode(firstPass.detectedLang) === normTarget
    ) {
      this.setCacheEntry(fullKey, {});
      return {};
    }

    let translatedByUnique = firstPass.out;

    // Fallback: if sl=auto returned >=70% identical text and it converts cleanly via wanakana, retry as sl=ja
    if (!isRomaji && normTarget !== 'ja') {
      let unchangedCount = 0;
      for (const g of uniqueGroups) {
        const out = translatedByUnique[g.uniqueIndex];
        if (!out || out.toLowerCase().trim() === g.text.toLowerCase().trim()) {
          unchangedCount++;
        }
      }

      if (
        unchangedCount / uniqueGroups.length >= 0.7 &&
        !JP_OR_CJK_RE.test(sampleTexts.join(' ')) &&
        ratioConvertedToHiragana(sampleTexts.join(' ')) >= 0.65
      ) {
        sourceLang = 'ja';
        payloadGroups = uniqueGroups.map((g) => ({
          ...g,
          text: wanakana.toHiragana(g.text),
        }));
        const secondPass = await this.translateAllChunks(
          payloadGroups,
          sourceLang,
          targetLang,
          signal
        );
        translatedByUnique = secondPass.out;
      }
    }

    // Map unique results back to all original line indices, filtering identical/kana echoes
    const cleanResult: Record<number, string> = {};
    for (const g of uniqueGroups) {
      const tr = translatedByUnique[g.uniqueIndex];
      if (!tr) continue;
      if (tr.toLowerCase().trim() === g.text.toLowerCase().trim()) continue;
      if (sourceLang === 'ja' && normTarget !== 'ja' && JP_KANA_RE.test(tr)) {
        continue;
      }
      for (const origIdx of g.targetIndices) {
        cleanResult[origIdx] = tr;
      }
    }

    if (Object.keys(cleanResult).length > 0) {
      this.setCacheEntry(fullKey, cleanResult);
    }

    return cleanResult;
  }

  private async translateAllChunks(
    groups: UniqueLineGroup[],
    sourceLang: string,
    targetLang: string,
    signal?: AbortSignal
  ): Promise<{ out: Record<number, string>; detectedLang: string | null }> {
    const chunks: UniqueLineGroup[][] = [];
    let currentChunk: UniqueLineGroup[] = [];
    let currentCharLen = 0;

    for (const group of groups) {
      const len = group.text.length + 1;
      if (
        currentChunk.length > 0 &&
        (currentChunk.length >= MAX_CHUNK_LINES || currentCharLen + len > MAX_CHUNK_CHARS)
      ) {
        chunks.push(currentChunk);
        currentChunk = [];
        currentCharLen = 0;
      }
      currentChunk.push(group);
      currentCharLen += len;
    }
    if (currentChunk.length > 0) {
      chunks.push(currentChunk);
    }

    const out: Record<number, string> = {};
    let detectedLang: string | null = null;
    const normTarget = normalizeLangCode(targetLang);

    for (const chunk of chunks) {
      const chunkDetected = await this.translateChunkSafe(
        chunk,
        sourceLang,
        targetLang,
        out,
        signal
      );
      if (!detectedLang && chunkDetected) {
        detectedLang = chunkDetected;
        if (sourceLang === 'auto' && normalizeLangCode(detectedLang) === normTarget) {
          break;
        }
      }
    }
    return { out, detectedLang };
  }

  private async translateChunkSafe(
    chunk: UniqueLineGroup[],
    sourceLang: string,
    targetLang: string,
    out: Record<number, string>,
    signal?: AbortSignal
  ): Promise<string | null> {
    if (chunk.length === 0) return null;
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const payloadText = chunk.map((c) => c.text).join('\n');
    const response = await this.requestTranslate(
      payloadText,
      sourceLang,
      targetLang,
      signal
    );

    if (
      sourceLang === 'auto' &&
      response.detectedLang &&
      normalizeLangCode(response.detectedLang) === normalizeLangCode(targetLang)
    ) {
      return response.detectedLang;
    }

    const splitLines = response.text.split(/\r?\n/);

    if (splitLines.length === chunk.length) {
      for (let i = 0; i < chunk.length; i++) {
        const line = splitLines[i].trim();
        if (line) {
          out[chunk[i].uniqueIndex] = line;
        }
      }
      return response.detectedLang;
    }

    if (chunk.length === 1) {
      const single = response.text.replace(/\r?\n/g, ' ').trim();
      if (single) {
        out[chunk[0].uniqueIndex] = single;
      }
      return response.detectedLang;
    }

    const mid = Math.ceil(chunk.length / 2);
    const d1 = await this.translateChunkSafe(
      chunk.slice(0, mid),
      sourceLang,
      targetLang,
      out,
      signal
    );
    const d2 = await this.translateChunkSafe(
      chunk.slice(mid),
      sourceLang,
      targetLang,
      out,
      signal
    );
    return d1 ?? d2;
  }

  private async requestTranslate(
    text: string,
    sourceLang: string,
    targetLang: string,
    callerSignal?: AbortSignal
  ): Promise<TranslateProviderResponse> {
    const now = Date.now();
    const providers: ('gtx' | 'clients5')[] = [];

    if (now >= this.gtxCooldownUntil) providers.push('gtx');
    if (now >= this.clients5CooldownUntil) providers.push('clients5');

    if (providers.length === 0) {
      providers.push(this.gtxCooldownUntil <= this.clients5CooldownUntil ? 'gtx' : 'clients5');
    }

    let lastError: unknown = null;

    for (const provider of providers) {
      if (callerSignal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      try {
        if (provider === 'gtx') {
          return await this.requestGtxPost(text, sourceLang, targetLang, callerSignal);
        }
        return await this.requestClients5Post(text, sourceLang, targetLang, callerSignal);
      } catch (err) {
        if ((err as Error)?.name === 'AbortError' && callerSignal?.aborted) {
          throw err;
        }
        lastError = err;
        if (err instanceof Http429Error) {
          if (provider === 'gtx') {
            this.gtxCooldownUntil = Date.now() + COOLDOWN_429_MS;
          } else {
            this.clients5CooldownUntil = Date.now() + COOLDOWN_429_MS;
          }
        }
      }
    }

    throw lastError instanceof Error ? lastError : new Error('All translation providers failed');
  }

  private async requestGtxPost(
    text: string,
    sourceLang: string,
    targetLang: string,
    callerSignal?: AbortSignal
  ): Promise<TranslateProviderResponse> {
    const urlParams = new URLSearchParams({
      client: 'gtx',
      sl: sourceLang,
      tl: targetLang,
      dt: 't',
    });
    const url = `https://translate.googleapis.com/translate_a/single?${urlParams.toString()}`;
    const body = new URLSearchParams({ q: text }).toString();

    const data = await this.postFormJson('gtx', url, body, callerSignal);
    if (!Array.isArray(data) || !Array.isArray(data[0])) {
      return { text: '', detectedLang: null };
    }

    let joined = '';
    for (const seg of data[0] as unknown[]) {
      if (Array.isArray(seg) && typeof seg[0] === 'string') {
        joined += seg[0];
      }
    }
    const detectedLang = typeof data[2] === 'string' ? data[2] : null;
    return { text: joined, detectedLang };
  }

  private async requestClients5Post(
    text: string,
    sourceLang: string,
    targetLang: string,
    callerSignal?: AbortSignal
  ): Promise<TranslateProviderResponse> {
    const urlParams = new URLSearchParams({
      client: 'dict-chrome-ex',
      sl: sourceLang,
      tl: targetLang,
    });
    const url = `https://clients5.google.com/translate_a/t?${urlParams.toString()}`;
    const body = new URLSearchParams({ q: text }).toString();

    const data = await this.postFormJson('clients5', url, body, callerSignal);
    if (!Array.isArray(data) || data.length === 0) {
      return { text: '', detectedLang: null };
    }

    const first = data[0];
    if (Array.isArray(first) && typeof first[0] === 'string') {
      const detectedLang = typeof first[1] === 'string' ? first[1] : null;
      return { text: first[0], detectedLang };
    }
    if (typeof first === 'string') {
      return { text: first, detectedLang: null };
    }
    return { text: '', detectedLang: null };
  }

  private async postFormJson(
    provider: string,
    url: string,
    body: string,
    callerSignal?: AbortSignal
  ): Promise<unknown> {
    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort(), TRANSLATE_TIMEOUT_MS);

    const onCallerAbort = () => timeoutController.abort();
    if (callerSignal) {
      if (callerSignal.aborted) {
        clearTimeout(timer);
        throw new DOMException('Aborted', 'AbortError');
      }
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'application/json',
        },
        body,
        signal: timeoutController.signal,
      });

      if (res.status === 429) {
        throw new Http429Error(provider);
      }
      if (!res.ok) {
        throw new Error(`Translation HTTP ${res.status} (${provider})`);
      }

      return (await res.json()) as unknown;
    } finally {
      clearTimeout(timer);
      if (callerSignal) {
        callerSignal.removeEventListener('abort', onCallerAbort);
      }
    }
  }

  private setCacheEntry(key: string, lines: Record<number, string>): void {
    this.cache[key] = {
      updatedAt: Date.now(),
      lines,
    };

    const keys = Object.keys(this.cache);
    if (keys.length > MAX_CACHE_ENTRIES) {
      keys.sort((a, b) => (this.cache[a]?.updatedAt ?? 0) - (this.cache[b]?.updatedAt ?? 0));
      const toRemove = keys.length - MAX_CACHE_ENTRIES;
      for (let i = 0; i < toRemove; i++) {
        delete this.cache[keys[i]];
      }
    }

    if (this.cachePath) {
      this.persistJson(this.cachePath, this.cache);
    }
  }

  private readJsonSync<T>(filePath: string, fallback: T): T {
    try {
      if (!fs.existsSync(filePath)) return fallback;
      const raw = fs.readFileSync(filePath, 'utf8');
      if (!raw.trim()) return fallback;
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  private persistJson(filePath: string, data: unknown): void {
    const snapshot = JSON.stringify(data);
    this.writeQueue = this.writeQueue
      .then(async () => {
        await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
        await fs.promises.writeFile(filePath, snapshot, 'utf8');
      })
      .catch((err) => {
        console.warn(`[TranslationService] Failed writing ${filePath}:`, err);
      });
  }
}
