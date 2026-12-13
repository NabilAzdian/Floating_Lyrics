import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import kuromoji, { IpadicFeatures, Tokenizer } from 'kuromoji';
import * as wanakana from 'wanakana';
import type { JapaneseLineData } from './lyrics-types';

const KANA_RE = /[\u3040-\u309F\u30A0-\u30FF]/;
const KANJI_RE = /[\u4E00-\u9FFF\u3400-\u4DBF\u3005]/;
const JP_CHAR_RE = /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF\u3400-\u4DBF\u3005]/;
const OPENING_PUNCT_RE = /^[(\[{\u300c\u300e\u3010\uff08\u201c\u2018\u300a\u3008]$/;
const ENHANCED_TAG_RE = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;

const MAX_CACHE_ENTRIES = 500;

interface JapaneseCacheEntry {
  updatedAt: number;
  lines: Record<number, JapaneseLineData>;
}

type JapaneseCacheStore = Record<string, JapaneseCacheEntry>;

export function isJapaneseText(text: string): boolean {
  if (!text) return false;
  return KANA_RE.test(text);
}

function resolveDicPath(): string {
  const pkgPath = require.resolve('kuromoji/package.json');
  let dicPath = path.join(path.dirname(pkgPath), 'dict');
  if (app?.isPackaged && dicPath.includes('app.asar')) {
    dicPath = dicPath.replace('app.asar', 'app.asar.unpacked');
  }
  return dicPath;
}

function shouldAttachToPrevious(
  token: IpadicFeatures,
  prevToken: IpadicFeatures | undefined
): boolean {
  if (!prevToken) return false;
  if (token.pos === '記号') {
    return !OPENING_PUNCT_RE.test(token.surface_form);
  }
  if (token.pos_detail_1 === '接尾' || token.pos_detail_1 === '非自立') return true;
  if (token.pos === '助詞' && token.pos_detail_1 === '接続助詞') return true;
  if (token.pos === '動詞' && token.pos_detail_1 === '接尾') return true;
  if (token.pos === '助動詞') {
    // Keep copula (だ / です / なら / でしょう) cleanly separated after nouns & adjectives
    if (
      (token.basic_form === 'だ' || token.basic_form === 'です') &&
      prevToken.pos !== '助動詞'
    ) {
      return false;
    }
    return true;
  }
  return false;
}

function tokenToKanaPiece(token: IpadicFeatures): string {
  const surface = token.surface_form;
  if (!surface) return '';

  if (KANJI_RE.test(surface) && token.reading && token.reading !== '*') {
    return wanakana.toHiragana(token.reading, { convertLongVowelMark: false });
  }
  return surface;
}

function tokenToRomajiSource(token: IpadicFeatures): { isJp: boolean; text: string } {
  const surface = token.surface_form;
  if (!surface) return { isJp: false, text: '' };

  if (token.pos === '助詞') {
    if (surface === 'は') return { isJp: true, text: 'ワ' };
    if (surface === 'へ') return { isJp: true, text: 'エ' };
    if (surface === 'を') return { isJp: true, text: 'オ' };
  }

  if (JP_CHAR_RE.test(surface)) {
    const source =
      token.reading && token.reading !== '*'
        ? token.reading
        : surface;
    return { isJp: true, text: source };
  }

  return { isJp: false, text: surface };
}

function groupToRomaji(group: IpadicFeatures[]): string {
  let out = '';
  let jpBuffer = '';

  const flushJp = () => {
    if (!jpBuffer) return;
    out += wanakana.toRomaji(jpBuffer, { upcaseKatakana: false });
    jpBuffer = '';
  };

  for (const token of group) {
    const piece = tokenToRomajiSource(token);
    if (piece.isJp) {
      jpBuffer += piece.text;
    } else {
      flushJp();
      out += piece.text;
    }
  }
  flushJp();

  return normalizePunctuationForRomaji(out).trim();
}

function normalizePunctuationForRomaji(text: string): string {
  return text
    .replace(/。/g, '.')
    .replace(/、/g, ',')
    .replace(/！/g, '!')
    .replace(/？/g, '?')
    .replace(/「|」/g, '"')
    .replace(/『|』/g, "'")
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/〜|～/g, '~')
    .replace(/・/g, ' ');
}

export class JapaneseService {
  private tokenizerPromise: Promise<Tokenizer<IpadicFeatures>> | null = null;
  private cachePath = '';
  private cache: JapaneseCacheStore = {};
  private initialized = false;
  private writeQueue: Promise<void> = Promise.resolve();

  public init(): void {
    if (this.initialized) return;
    this.initialized = true;
    try {
      const userDataDir = app?.getPath ? app.getPath('userData') : '';
      if (userDataDir) {
        this.cachePath = path.join(userDataDir, 'japanese-cache.json');
        this.cache = this.readJsonSync<JapaneseCacheStore>(this.cachePath, {});
      }
    } catch {
      // Allow standalone test execution without Electron app
    }
  }

  public async warmUp(): Promise<void> {
    try {
      await this.getTokenizer();
    } catch (err) {
      console.warn('[JapaneseService] Warm-up failed:', err);
    }
  }

  public async convertLines(
    cacheKey: string,
    lines: string[]
  ): Promise<Record<number, JapaneseLineData>> {
    this.init();

    const fullKey = `v1::${cacheKey}`;
    const cached = this.cache[fullKey];
    if (cached && cached.lines) {
      cached.updatedAt = Date.now();
      return cached.lines;
    }

    const tokenizer = await this.getTokenizer();
    const result: Record<number, JapaneseLineData> = {};

    for (let i = 0; i < lines.length; i++) {
      const cleaned = lines[i].replace(ENHANCED_TAG_RE, '').trim();
      if (!cleaned) continue;
      if (!JP_CHAR_RE.test(cleaned)) continue;

      result[i] = this.convertSingleLine(tokenizer, cleaned);
    }

    this.setCacheEntry(fullKey, result);
    return result;
  }

  public convertSingleLine(
    tokenizer: Tokenizer<IpadicFeatures>,
    text: string
  ): JapaneseLineData {
    const tokens = tokenizer.tokenize(text);
    const groups: IpadicFeatures[][] = [];

    for (const token of tokens) {
      const surface = token.surface_form;
      if (!surface || /^\s+$/.test(surface)) {
        continue;
      }

      const prevGroup = groups.length > 0 ? groups[groups.length - 1] : undefined;
      const prevToken = prevGroup && prevGroup.length > 0 ? prevGroup[prevGroup.length - 1] : undefined;

      if (prevGroup && shouldAttachToPrevious(token, prevToken)) {
        prevGroup.push(token);
      } else {
        groups.push([token]);
      }
    }

    const kanaWords: string[] = [];
    const romajiWords: string[] = [];

    for (const group of groups) {
      const kanaWord = group.map(tokenToKanaPiece).join('');
      const romajiWord = groupToRomaji(group);

      if (!kanaWord && !romajiWord) continue;
      kanaWords.push(kanaWord || romajiWord);
      romajiWords.push(romajiWord || kanaWord);
    }

    return {
      kana: kanaWords.join(' ').trim(),
      romaji: romajiWords.join(' ').trim(),
      kanaWords,
      romajiWords,
    };
  }

  private getTokenizer(): Promise<Tokenizer<IpadicFeatures>> {
    if (!this.tokenizerPromise) {
      const dicPath = resolveDicPath();
      this.tokenizerPromise = new Promise<Tokenizer<IpadicFeatures>>((resolve, reject) => {
        kuromoji.builder({ dicPath }).build((err, tokenizer) => {
          if (err) {
            this.tokenizerPromise = null;
            reject(err);
            return;
          }
          resolve(tokenizer);
        });
      });
    }
    return this.tokenizerPromise;
  }

  private setCacheEntry(key: string, lines: Record<number, JapaneseLineData>): void {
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
        console.warn(`[JapaneseService] Failed writing ${filePath}:`, err);
      });
  }
}
