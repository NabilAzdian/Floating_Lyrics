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
const SMALL_KANA_OR_CHOON_RE = /^[ぁぃぅぇぉゃゅょっゎァィゥェォャュョッヮー]+$/;
const ENHANCED_TAG_RE = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;

// IPADIC has archaic or ambiguous default readings for several common J-pop/anime words
const MODERN_READING_OVERRIDES: Record<string, string> = {
  獣: 'ケモノ',
  一人: 'ヒトリ',
  一人きり: 'ヒトリキリ',
  二人: 'フタリ',
  二人きり: 'フタリキリ',
  明日: 'アシタ',
  今日: 'キョウ',
  昨日: 'キノウ',
  今: 'イマ',
  大人: 'オトナ',
  子供: 'コドモ',
  私: 'ワタシ',
  僕: 'ボク',
  君: 'キミ',
  誰: 'ダレ',
  何: 'ナニ',
  何処: 'ドコ',
  何故: 'ナゼ',
  何時: 'イツ',
  体: 'カラダ',
  身体: 'カラダ',
  心: 'ココロ',
  瞳: 'ヒトミ',
  涙: 'ナミダ',
  声: 'コエ',
  手: 'テ',
  目: 'メ',
  指: 'ユビ',
  胸: 'ムネ',
  息: 'イキ',
  命: 'イノチ',
  傷: 'キズ',
  空: 'ソラ',
  海: 'ウミ',
  星: 'ホシ',
  月: 'ツキ',
  風: 'カゼ',
  雨: 'アメ',
  雪: 'ユキ',
  花: 'ハナ',
  夢: 'ユメ',
  愛: 'アイ',
  恋: 'コイ',
  歌: 'ウタ',
  唄: 'ウタ',
  闇: 'ヤミ',
  光: 'ヒカリ',
  影: 'カゲ',
  色: 'イロ',
  音: 'オト',
  時: 'トキ',
  日々: 'ヒビ',
  人々: 'ヒトビト',
  時々: 'トキドキ',
};

const MAX_CACHE_ENTRIES = 300;
const IDLE_UNLOAD_MS = 120_000;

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
  if (SMALL_KANA_OR_CHOON_RE.test(token.surface_form)) return true;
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

function getEffectiveReading(token: IpadicFeatures): string | undefined {
  const override = MODERN_READING_OVERRIDES[token.surface_form];
  if (override) return override;
  if (token.reading && token.reading !== '*') return token.reading;
  return undefined;
}

function mergeCompoundTokens(tokens: IpadicFeatures[]): IpadicFeatures[] {
  const merged: IpadicFeatures[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const curr = tokens[i];
    const next = i + 1 < tokens.length ? tokens[i + 1] : undefined;
    if (next) {
      const combined = curr.surface_form + next.surface_form;
      if (combined === '一人' || combined === '二人') {
        merged.push({
          ...curr,
          surface_form: combined,
          basic_form: combined,
          reading: combined === '一人' ? 'ヒトリ' : 'フタリ',
          pos: '名詞',
        });
        i++;
        continue;
      }
    }
    merged.push(curr);
  }
  return merged;
}

function tokenToKanaPiece(token: IpadicFeatures): string {
  const surface = token.surface_form;
  if (!surface) return '';

  const reading = getEffectiveReading(token);
  if (KANJI_RE.test(surface) && reading) {
    return wanakana.toHiragana(reading, { convertLongVowelMark: false });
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
    const source = getEffectiveReading(token) ?? surface;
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
  private idleUnloadTimer: NodeJS.Timeout | null = null;
  private cachePath = '';
  private cache: JapaneseCacheStore = {};
  private initialized = false;
  private writeQueue: Promise<void> = Promise.resolve();

  public dispose(): void {
    if (this.idleUnloadTimer) {
      clearTimeout(this.idleUnloadTimer);
      this.idleUnloadTimer = null;
    }
    this.tokenizerPromise = null;
  }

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

    const fullKey = `v2::${cacheKey}`;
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
    // Prevent kuromoji unknown-word merger from swallowing text after vowel-echo small kana (e.g. あぁどう...)
    const preSegmented = text.replace(
      /([あいうえおアイウエオ])([ぁぃぅぇぉァィゥェォ]+)(?=[^\s、。！？,.!?）」』】\)])/g,
      '$1$2 '
    );
    const tokens = mergeCompoundTokens(tokenizer.tokenize(preSegmented));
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
    this.scheduleIdleUnload();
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

  private scheduleIdleUnload(): void {
    if (this.idleUnloadTimer) {
      clearTimeout(this.idleUnloadTimer);
    }
    this.idleUnloadTimer = setTimeout(() => {
      this.idleUnloadTimer = null;
      this.tokenizerPromise = null;
    }, IDLE_UNLOAD_MS);
    this.idleUnloadTimer.unref();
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
