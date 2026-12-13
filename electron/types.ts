export type PlaybackStatus = 'playing' | 'paused' | 'stopped';

export interface MediaSessionOption {
  id: string;
  name: string;
}

export interface MediaState {
  title: string;
  artist: string;
  album: string;
  sourceAppId: string;
  availableSessions: MediaSessionOption[];
  thumbnailBase64: string | null;
  thumbnailKey: string;
  status: PlaybackStatus;
  positionMs: number;
  durationMs: number;
  lastUpdatedUnixMs: number;
  playbackRate: number;
  isAutoSelected: boolean;
  canSeek: boolean;
  canPrev: boolean;
  canNext: boolean;
}

export type SmtcCommand =
  | { type: 'toggle' }
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'next' }
  | { type: 'prev' }
  | { type: 'seek'; positionMs: number }
  | { type: 'selectSession'; sourceAppId: string }
  | { type: 'setIgnoredApps'; sourceAppIds: string[] }
  | { type: 'refresh' };

export type BridgeStatus = 'starting' | 'connected' | 'restarting' | 'failed' | 'missing';

export type ResizeDirection = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export interface OverlayModeState {
  editMode: boolean;
  hardLocked: boolean;
  settingsOpen: boolean;
  overlayVisible: boolean;
  toastMessage: string | null;
  toastNonce: number;
}

export interface ShortcutInfo {
  id: string;
  accelerator: string;
  label: string;
  registered: boolean;
}

export const DEFAULT_MEDIA_STATE: MediaState = {
  title: '',
  artist: '',
  album: '',
  sourceAppId: '',
  availableSessions: [],
  thumbnailBase64: null,
  thumbnailKey: '',
  status: 'stopped',
  positionMs: 0,
  durationMs: 0,
  lastUpdatedUnixMs: 0,
  playbackRate: 1,
  isAutoSelected: true,
  canSeek: false,
  canPrev: false,
  canNext: false,
};
