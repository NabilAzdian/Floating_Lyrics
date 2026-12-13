export type LyricsStatus =
  | 'idle'
  | 'loading'
  | 'synced'
  | 'plain'
  | 'instrumental'
  | 'not-found'
  | 'error';

export interface LrcLibRecord {
  id: number;
  trackName: string;
  artistName: string;
  albumName: string;
  duration: number;
  instrumental: boolean;
  plainLyrics: string | null;
  syncedLyrics: string | null;
}

export interface JapaneseLineData {
  kana: string;
  romaji: string;
  kanaWords: string[];
  romajiWords: string[];
}

export interface LyricsState {
  trackKey: string;
  cleanTitle: string;
  cleanArtist: string;
  status: LyricsStatus;
  syncedLyrics: string | null;
  plainLyrics: string | null;
  instrumental: boolean;
  offsetMs: number;
  isManualOverride: boolean;
  matchedRecord: LrcLibRecord | null;
  isJapanese: boolean;
  japaneseLines: Record<number, JapaneseLineData>;
  translations: Record<number, string>;
  translationLang: string | null;
  translationLoading: boolean;
  errorMessage?: string;
}

export const IDLE_LYRICS_STATE: LyricsState = {
  trackKey: '',
  cleanTitle: '',
  cleanArtist: '',
  status: 'idle',
  syncedLyrics: null,
  plainLyrics: null,
  instrumental: false,
  offsetMs: 0,
  isManualOverride: false,
  matchedRecord: null,
  isJapanese: false,
  japaneseLines: {},
  translations: {},
  translationLang: null,
  translationLoading: false,
};
