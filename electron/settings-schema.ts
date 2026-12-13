export interface ColorAlpha {
  color: string;
  alpha: number;
}

export type LyricTransitionStyle = 'fade' | 'slide' | 'scale' | 'none';
export type TextAlignOption = 'left' | 'center' | 'right';
export type ControlsVisibility = 'always' | 'hover';
export type ControlsPosition = 'top' | 'bottom';
export type VisibleLinesCount = 1 | 3 | 5 | 7;
export type FontWeightOption = '400' | '500' | '600' | '700' | '800';
export type JapaneseTopLineOption = 'kana' | 'original' | 'none';
export type KaraokeMode = 'auto' | 'real' | 'off';
export type TranslateTargetLang = 'id' | 'en' | 'ms' | 'ja' | 'ko';

export interface VisibleControlsConfig {
  prev: boolean;
  playPause: boolean;
  next: boolean;
  offset: boolean;
  search: boolean;
  edit: boolean;
  lock: boolean;
  settings: boolean;
}

export interface AppSettings {
  typography: {
    fontFamily: string;
    activeFontSize: number;
    passiveFontSize: number;
    fontWeight: FontWeightOption;
    lineHeight: number;
    letterSpacing: number;
    textAlign: TextAlignOption;
    visibleLines: VisibleLinesCount;
  };
  appearance: {
    activeTextColor: ColorAlpha;
    upcomingTextColor: ColorAlpha;
    passedTextColor: ColorAlpha;
    progressAccentColor: ColorAlpha;
    textShadowIntensity: number;
    textStrokeEnabled: boolean;
    textStrokeWidth: number;
    activeGlowEnabled: boolean;
    backgroundColor: ColorAlpha;
    borderRadius: number;
    backdropBlur: number;
  };
  layout: {
    showCoverArt: boolean;
    coverArtSize: number;
    coverArtRadius: number;
    showTrackInfo: boolean;
    showProgressBar: boolean;
    showSourceSelector: boolean;
    controlsVisibility: ControlsVisibility;
    controlsPosition: ControlsPosition;
    visibleControls: VisibleControlsConfig;
    overlayWidth: number;
    overlayHeight: number;
    scale: number;
  };
  general: {
    lyricTransition: LyricTransitionStyle;
    karaokeMode: KaraokeMode;
    autoHideOnPause: boolean;
    autoHideWhenNoMedia: boolean;
    autoHideDelaySec: number;
    launchOnStartup: boolean;
  };
  language: {
    autoRomaji: boolean;
    japaneseTopLine: JapaneseTopLineOption;
    translateEnabled: boolean;
    translateTargetLang: TranslateTargetLang;
  };
}

export const DEFAULT_SETTINGS: AppSettings = {
  typography: {
    fontFamily: 'Segoe UI',
    activeFontSize: 17,
    passiveFontSize: 13,
    fontWeight: '600',
    lineHeight: 1.4,
    letterSpacing: 0,
    textAlign: 'center',
    visibleLines: 5,
  },
  appearance: {
    activeTextColor: { color: '#ffffff', alpha: 1 },
    upcomingTextColor: { color: '#e4e4e7', alpha: 0.72 },
    passedTextColor: { color: '#a1a1aa', alpha: 0.48 },
    progressAccentColor: { color: '#ffffff', alpha: 0.95 },
    textShadowIntensity: 85,
    textStrokeEnabled: false,
    textStrokeWidth: 1,
    activeGlowEnabled: true,
    backgroundColor: { color: '#09090b', alpha: 0 },
    borderRadius: 16,
    backdropBlur: 12,
  },
  layout: {
    showCoverArt: true,
    coverArtSize: 36,
    coverArtRadius: 8,
    showTrackInfo: true,
    showProgressBar: true,
    showSourceSelector: true,
    controlsVisibility: 'always',
    controlsPosition: 'bottom',
    visibleControls: {
      prev: true,
      playPause: true,
      next: true,
      offset: true,
      search: true,
      edit: true,
      lock: true,
      settings: true,
    },
    overlayWidth: 520,
    overlayHeight: 360,
    scale: 1,
  },
  general: {
    lyricTransition: 'scale',
    karaokeMode: 'auto',
    autoHideOnPause: false,
    autoHideWhenNoMedia: false,
    autoHideDelaySec: 10,
    launchOnStartup: false,
  },
  language: {
    autoRomaji: true,
    japaneseTopLine: 'kana',
    translateEnabled: false,
    translateTargetLang: 'id',
  },
};

function clamp(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.min(max, Math.max(min, val));
}

function asBool(val: unknown, fallback: boolean): boolean {
  return typeof val === 'boolean' ? val : fallback;
}

function asHexColor(val: unknown, fallback: string): string {
  if (typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val.trim())) {
    return val.trim().toLowerCase();
  }
  return fallback;
}

function normalizeColorAlpha(raw: unknown, fallback: ColorAlpha): ColorAlpha {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Partial<ColorAlpha>;
  return {
    color: asHexColor(obj.color, fallback.color),
    alpha: Math.round(clamp(obj.alpha, 0, 1, fallback.alpha) * 100) / 100,
  };
}

function asEnum<T extends string>(val: unknown, allowed: readonly T[], fallback: T): T {
  return typeof val === 'string' && (allowed as readonly string[]).includes(val)
    ? (val as T)
    : fallback;
}

export function normalizeSettings(raw: unknown): AppSettings {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawTypo = (obj.typography && typeof obj.typography === 'object'
    ? obj.typography
    : {}) as Record<string, unknown>;
  const rawApp = (obj.appearance && typeof obj.appearance === 'object'
    ? obj.appearance
    : {}) as Record<string, unknown>;
  const rawLayout = (obj.layout && typeof obj.layout === 'object'
    ? obj.layout
    : {}) as Record<string, unknown>;
  const rawVisCtrl = (rawLayout.visibleControls && typeof rawLayout.visibleControls === 'object'
    ? rawLayout.visibleControls
    : {}) as Record<string, unknown>;
  const rawGen = (obj.general && typeof obj.general === 'object'
    ? obj.general
    : {}) as Record<string, unknown>;
  const rawLang = (obj.language && typeof obj.language === 'object'
    ? obj.language
    : {}) as Record<string, unknown>;

  const rawVisibleLines = rawTypo.visibleLines;
  const visibleLines: VisibleLinesCount =
    rawVisibleLines === 1 || rawVisibleLines === 3 || rawVisibleLines === 5 || rawVisibleLines === 7
      ? rawVisibleLines
      : DEFAULT_SETTINGS.typography.visibleLines;

  const legacyKaraokeDefault: KaraokeMode =
    rawGen.wordByWordKaraoke === false ? 'off' : DEFAULT_SETTINGS.general.karaokeMode;

  return {
    typography: {
      fontFamily:
        typeof rawTypo.fontFamily === 'string' && rawTypo.fontFamily.trim()
          ? rawTypo.fontFamily.trim()
          : DEFAULT_SETTINGS.typography.fontFamily,
      activeFontSize: Math.round(
        clamp(rawTypo.activeFontSize, 12, 48, DEFAULT_SETTINGS.typography.activeFontSize)
      ),
      passiveFontSize: Math.round(
        clamp(rawTypo.passiveFontSize, 10, 36, DEFAULT_SETTINGS.typography.passiveFontSize)
      ),
      fontWeight: asEnum(
        rawTypo.fontWeight,
        ['400', '500', '600', '700', '800'] as const,
        DEFAULT_SETTINGS.typography.fontWeight
      ),
      lineHeight:
        Math.round(clamp(rawTypo.lineHeight, 1.05, 2.4, DEFAULT_SETTINGS.typography.lineHeight) * 20) /
        20,
      letterSpacing:
        Math.round(
          clamp(rawTypo.letterSpacing, -1.5, 8, DEFAULT_SETTINGS.typography.letterSpacing) * 4
        ) / 4,
      textAlign: asEnum(
        rawTypo.textAlign,
        ['left', 'center', 'right'] as const,
        DEFAULT_SETTINGS.typography.textAlign
      ),
      visibleLines,
    },
    appearance: {
      activeTextColor: normalizeColorAlpha(
        rawApp.activeTextColor,
        DEFAULT_SETTINGS.appearance.activeTextColor
      ),
      upcomingTextColor: normalizeColorAlpha(
        rawApp.upcomingTextColor,
        DEFAULT_SETTINGS.appearance.upcomingTextColor
      ),
      passedTextColor: normalizeColorAlpha(
        rawApp.passedTextColor,
        DEFAULT_SETTINGS.appearance.passedTextColor
      ),
      progressAccentColor: normalizeColorAlpha(
        rawApp.progressAccentColor,
        DEFAULT_SETTINGS.appearance.progressAccentColor
      ),
      textShadowIntensity: Math.round(
        clamp(rawApp.textShadowIntensity, 0, 100, DEFAULT_SETTINGS.appearance.textShadowIntensity)
      ),
      textStrokeEnabled: asBool(
        rawApp.textStrokeEnabled,
        DEFAULT_SETTINGS.appearance.textStrokeEnabled
      ),
      textStrokeWidth:
        Math.round(
          clamp(rawApp.textStrokeWidth, 0.5, 3, DEFAULT_SETTINGS.appearance.textStrokeWidth) * 4
        ) / 4,
      activeGlowEnabled: asBool(
        rawApp.activeGlowEnabled,
        DEFAULT_SETTINGS.appearance.activeGlowEnabled
      ),
      backgroundColor: normalizeColorAlpha(
        rawApp.backgroundColor,
        DEFAULT_SETTINGS.appearance.backgroundColor
      ),
      borderRadius: Math.round(
        clamp(rawApp.borderRadius, 0, 32, DEFAULT_SETTINGS.appearance.borderRadius)
      ),
      backdropBlur: Math.round(
        clamp(rawApp.backdropBlur, 0, 32, DEFAULT_SETTINGS.appearance.backdropBlur)
      ),
    },
    layout: {
      showCoverArt: asBool(rawLayout.showCoverArt, DEFAULT_SETTINGS.layout.showCoverArt),
      coverArtSize: Math.round(
        clamp(rawLayout.coverArtSize, 24, 72, DEFAULT_SETTINGS.layout.coverArtSize)
      ),
      coverArtRadius: Math.round(
        clamp(rawLayout.coverArtRadius, 0, 36, DEFAULT_SETTINGS.layout.coverArtRadius)
      ),
      showTrackInfo: asBool(rawLayout.showTrackInfo, DEFAULT_SETTINGS.layout.showTrackInfo),
      showProgressBar: asBool(rawLayout.showProgressBar, DEFAULT_SETTINGS.layout.showProgressBar),
      showSourceSelector: asBool(
        rawLayout.showSourceSelector,
        DEFAULT_SETTINGS.layout.showSourceSelector
      ),
      controlsVisibility: asEnum(
        rawLayout.controlsVisibility,
        ['always', 'hover'] as const,
        DEFAULT_SETTINGS.layout.controlsVisibility
      ),
      controlsPosition: asEnum(
        rawLayout.controlsPosition,
        ['top', 'bottom'] as const,
        DEFAULT_SETTINGS.layout.controlsPosition
      ),
      visibleControls: {
        prev: asBool(rawVisCtrl.prev, DEFAULT_SETTINGS.layout.visibleControls.prev),
        playPause: asBool(rawVisCtrl.playPause, DEFAULT_SETTINGS.layout.visibleControls.playPause),
        next: asBool(rawVisCtrl.next, DEFAULT_SETTINGS.layout.visibleControls.next),
        offset: asBool(rawVisCtrl.offset, DEFAULT_SETTINGS.layout.visibleControls.offset),
        search: asBool(rawVisCtrl.search, DEFAULT_SETTINGS.layout.visibleControls.search),
        edit: asBool(rawVisCtrl.edit, DEFAULT_SETTINGS.layout.visibleControls.edit),
        lock: asBool(rawVisCtrl.lock, DEFAULT_SETTINGS.layout.visibleControls.lock),
        settings: asBool(rawVisCtrl.settings, DEFAULT_SETTINGS.layout.visibleControls.settings),
      },
      overlayWidth: Math.round(
        clamp(rawLayout.overlayWidth, 280, 1400, DEFAULT_SETTINGS.layout.overlayWidth)
      ),
      overlayHeight: Math.round(
        clamp(rawLayout.overlayHeight, 140, 900, DEFAULT_SETTINGS.layout.overlayHeight)
      ),
      scale:
        Math.round(clamp(rawLayout.scale, 0.7, 1.5, DEFAULT_SETTINGS.layout.scale) * 20) / 20,
    },
    general: {
      lyricTransition: asEnum(
        rawGen.lyricTransition,
        ['fade', 'slide', 'scale', 'none'] as const,
        DEFAULT_SETTINGS.general.lyricTransition
      ),
      karaokeMode: asEnum(
        rawGen.karaokeMode === 'always' ? 'auto' : rawGen.karaokeMode,
        ['auto', 'real', 'off'] as const,
        legacyKaraokeDefault
      ),
      autoHideOnPause: asBool(rawGen.autoHideOnPause, DEFAULT_SETTINGS.general.autoHideOnPause),
      autoHideWhenNoMedia: asBool(
        rawGen.autoHideWhenNoMedia,
        DEFAULT_SETTINGS.general.autoHideWhenNoMedia
      ),
      autoHideDelaySec: Math.round(
        clamp(rawGen.autoHideDelaySec, 1, 120, DEFAULT_SETTINGS.general.autoHideDelaySec)
      ),
      launchOnStartup: asBool(rawGen.launchOnStartup, DEFAULT_SETTINGS.general.launchOnStartup),
    },
    language: {
      autoRomaji: asBool(rawLang.autoRomaji, DEFAULT_SETTINGS.language.autoRomaji),
      japaneseTopLine: asEnum(
        rawLang.japaneseTopLine,
        ['kana', 'original', 'none'] as const,
        DEFAULT_SETTINGS.language.japaneseTopLine
      ),
      translateEnabled: asBool(
        rawLang.translateEnabled,
        DEFAULT_SETTINGS.language.translateEnabled
      ),
      translateTargetLang: asEnum(
        rawLang.translateTargetLang,
        ['id', 'en', 'ms', 'ja', 'ko'] as const,
        DEFAULT_SETTINGS.language.translateTargetLang
      ),
    },
  };
}
