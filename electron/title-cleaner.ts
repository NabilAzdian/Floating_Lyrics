export interface CleanedTrackMetadata {
  trackKey: string;
  artist: string;
  title: string;
  album: string;
  durationSec: number;
  fallbackArtist: string;
  fallbackTitle: string;
  searchQuery: string;
  fallbackSearchQuery: string;
}

const BRACKETED_NOISE_RE =
  /\s*[\(\[\【\（][^\)\]\】\）]*\b(?:official\s*(?:music\s*)?(?:video|mv|m\/v|audio|lyric\s*video|lyrics|visualizer)|lyric\s*video|lyrics?\s*video|lyrics|audio\s*only|official|hd|4k|8k|hq|sub\s*indo|indo\s*sub|color\s*coded|remaster(?:ed)?(?:\s*\d{4})?|full\s*ver(?:sion)?|mv|m\/v)\b[^\)\]\】\）]*[\)\]\】\）]/gi;

const TRAILING_NOISE_RE =
  /\s*(?:[-–—|•/]+|\b)\s*(?:official\s*(?:music\s*)?(?:video|mv|m\/v|audio|lyric\s*video|visualizer)|lyric\s*video|lyrics\s*video|lyrics|audio\s*only|sub\s*indo|color\s*coded|remaster(?:ed)?(?:\s*\d{4})?|hd|4k)\s*$/gi;

const FEAT_BRACKET_RE = /\s*[\(\[\【\（]\s*(?:feat\.?|ft\.?|featuring)\s+[^\)\]\】\）]+[\)\]\】\）]/gi;
const FEAT_INLINE_RE = /\s+(?:feat\.?|ft\.?|featuring)\s+.+$/i;

const TOPIC_SUFFIX_RE = /\s*[-–—]\s*Topic\s*$/i;
const OFFICIAL_CHANNEL_RE = /\s+(?:Official\s*(?:YouTube\s*)?Channel|VEVO)\s*$/i;
const SEPARATOR_RE = /\s+(?:-|–|—)\s+/;

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function stripVideoNoise(value: string): string {
  let result = value;
  let prev: string;
  do {
    prev = result;
    result = result.replace(BRACKETED_NOISE_RE, ' ');
    result = result.replace(TRAILING_NOISE_RE, ' ');
    result = normalizeWhitespace(result);
  } while (result !== prev);

  return result;
}

function stripFeat(value: string): string {
  return normalizeWhitespace(
    value.replace(FEAT_BRACKET_RE, ' ').replace(FEAT_INLINE_RE, ' ')
  );
}

function cleanArtistName(rawArtist: string): string {
  return normalizeWhitespace(
    rawArtist
      .replace(TOPIC_SUFFIX_RE, '')
      .replace(OFFICIAL_CHANNEL_RE, '')
  );
}

const BROWSER_APP_ID_RE =
  /(?:^|[\\!._-])(?:chrome|chromium|msedge|microsoftedge|firefox|brave|opera|vivaldi|zen|waterfox|floorp|arc)(?:\.exe)?(?:$|[!._-])|thebrowsercompany\.arc/i;

function isLikelyBrowser(sourceAppId: string): boolean {
  if (!sourceAppId) return false;
  return BROWSER_APP_ID_RE.test(sourceAppId);
}

export function cleanTrackMetadata(input: {
  title: string;
  artist: string;
  album: string;
  sourceAppId: string;
  durationMs: number;
}): CleanedTrackMetadata {
  const rawTitle = normalizeWhitespace(input.title || '');
  const rawArtist = cleanArtistName(input.artist || '');
  const cleanAlbum = stripVideoNoise(input.album || '');
  const durationSec = input.durationMs > 0 ? Math.round(input.durationMs / 1000) : 0;

  let cleanedTitle = stripVideoNoise(rawTitle);
  let cleanedArtist = rawArtist;

  const sepMatch = cleanedTitle.match(SEPARATOR_RE);
  if (sepMatch && sepMatch.index !== undefined) {
    const left = normalizeWhitespace(cleanedTitle.slice(0, sepMatch.index));
    const right = normalizeWhitespace(cleanedTitle.slice(sepMatch.index + sepMatch[0].length));

    const shouldSplit =
      Boolean(left && right) &&
      (isLikelyBrowser(input.sourceAppId) ||
        !cleanedArtist ||
        cleanedArtist.toLowerCase() === 'youtube' ||
        cleanedArtist.toLowerCase() === 'unknown');

    if (shouldSplit) {
      cleanedArtist = cleanArtistName(left);
      cleanedTitle = right;
    }
  }

  const fallbackArtist = stripFeat(cleanedArtist);
  const fallbackTitle = stripFeat(cleanedTitle);

  const searchQuery = normalizeWhitespace(`${cleanedArtist} ${cleanedTitle}`);
  const fallbackSearchQuery = normalizeWhitespace(`${fallbackArtist} ${fallbackTitle}`);

  const keyArtist = (fallbackArtist || cleanedArtist).toLowerCase();
  const keyTitle = (fallbackTitle || cleanedTitle).toLowerCase();
  const trackKey = `${keyArtist}::${keyTitle}`;

  return {
    trackKey,
    artist: cleanedArtist,
    title: cleanedTitle || rawTitle,
    album: cleanAlbum,
    durationSec,
    fallbackArtist,
    fallbackTitle: fallbackTitle || cleanedTitle || rawTitle,
    searchQuery,
    fallbackSearchQuery: fallbackSearchQuery || searchQuery,
  };
}
