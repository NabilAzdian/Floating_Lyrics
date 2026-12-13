import { contextBridge, ipcRenderer } from 'electron';
import type { LrcLibRecord, LyricsState } from './lyrics-types';
import type { AppSettings } from './settings-schema';
import type { BridgeStatus, MediaState, OverlayModeState, ResizeDirection, SmtcCommand } from './types';

export interface SmtcApi {
  getState: () => Promise<MediaState>;
  sendCommand: (command: SmtcCommand) => void;
  onStateChange: (callback: (state: MediaState) => void) => () => void;
  getBridgeStatus: () => Promise<BridgeStatus>;
  onBridgeStatusChange: (callback: (status: BridgeStatus) => void) => () => void;
  restartBridge: () => void;
  getLyricsState: () => Promise<LyricsState>;
  onLyricsStateChange: (callback: (state: LyricsState) => void) => () => void;
  adjustLyricsOffset: (deltaMs: number) => Promise<LyricsState>;
  resetLyricsOffset: () => Promise<LyricsState>;
  searchLyrics: (query: string) => Promise<LrcLibRecord[]>;
  selectManualLyric: (record: LrcLibRecord) => Promise<LyricsState>;
  getOverlayMode: () => Promise<OverlayModeState>;
  onOverlayModeChange: (callback: (mode: OverlayModeState) => void) => () => void;
  setInteractiveHover: (inside: boolean) => void;
  setOverlayHover: (inside: boolean) => void;
  onCursorLeft: (callback: () => void) => () => void;
  toggleEditMode: () => void;
  toggleHardLock: () => void;
  toggleOverlayVisibility: () => void;
  toggleSettings: (open?: boolean) => void;
  resetWindowPosition: () => void;
  getSettings: () => Promise<AppSettings>;
  updateSettings: (settings: AppSettings) => void;
  resetSettings: () => Promise<AppSettings>;
  onSettingsChange: (callback: (settings: AppSettings) => void) => () => void;
  getInstalledFonts: () => Promise<string[]>;
  startDrag: () => void;
  updateDrag: () => void;
  endDrag: () => void;
  startResize: (direction: ResizeDirection) => void;
  updateResize: () => void;
  endResize: () => void;
  closeWindow: () => void;
}

const api: SmtcApi = {
  getState: () => ipcRenderer.invoke('smtc:get-state'),
  sendCommand: (command: SmtcCommand) => {
    ipcRenderer.send('smtc:command', command);
  },
  onStateChange: (callback: (state: MediaState) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: MediaState) => {
      callback(state);
    };
    ipcRenderer.on('smtc:state', listener);
    return () => {
      ipcRenderer.removeListener('smtc:state', listener);
    };
  },
  getBridgeStatus: () => ipcRenderer.invoke('bridge:get-status'),
  onBridgeStatusChange: (callback: (status: BridgeStatus) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, status: BridgeStatus) => {
      callback(status);
    };
    ipcRenderer.on('bridge:status', listener);
    return () => {
      ipcRenderer.removeListener('bridge:status', listener);
    };
  },
  restartBridge: () => {
    ipcRenderer.send('bridge:restart');
  },
  getLyricsState: () => ipcRenderer.invoke('lyrics:get-state'),
  onLyricsStateChange: (callback: (state: LyricsState) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: LyricsState) => {
      callback(state);
    };
    ipcRenderer.on('lyrics:state', listener);
    return () => {
      ipcRenderer.removeListener('lyrics:state', listener);
    };
  },
  adjustLyricsOffset: (deltaMs: number) => ipcRenderer.invoke('lyrics:adjust-offset', deltaMs),
  resetLyricsOffset: () => ipcRenderer.invoke('lyrics:reset-offset'),
  searchLyrics: (query: string) => ipcRenderer.invoke('lyrics:search', query),
  selectManualLyric: (record: LrcLibRecord) => ipcRenderer.invoke('lyrics:select-manual', record),
  getOverlayMode: () => ipcRenderer.invoke('overlay:get-mode'),
  onOverlayModeChange: (callback: (mode: OverlayModeState) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, mode: OverlayModeState) => {
      callback(mode);
    };
    ipcRenderer.on('overlay:mode', listener);
    return () => {
      ipcRenderer.removeListener('overlay:mode', listener);
    };
  },
  setInteractiveHover: (inside: boolean) => {
    ipcRenderer.send('overlay:set-interactive-hover', inside);
  },
  setOverlayHover: (inside: boolean) => {
    ipcRenderer.send('overlay:set-overlay-hover', inside);
  },
  onCursorLeft: (callback: () => void) => {
    const listener = () => {
      callback();
    };
    ipcRenderer.on('overlay:cursor-left', listener);
    return () => {
      ipcRenderer.removeListener('overlay:cursor-left', listener);
    };
  },
  toggleEditMode: () => {
    ipcRenderer.send('overlay:toggle-edit');
  },
  toggleHardLock: () => {
    ipcRenderer.send('overlay:toggle-lock');
  },
  toggleOverlayVisibility: () => {
    ipcRenderer.send('overlay:toggle-visibility');
  },
  toggleSettings: (open?: boolean) => {
    ipcRenderer.send('overlay:toggle-settings', open);
  },
  resetWindowPosition: () => {
    ipcRenderer.send('overlay:reset-position');
  },
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (settings: AppSettings) => {
    ipcRenderer.send('settings:update', settings);
  },
  resetSettings: () => ipcRenderer.invoke('settings:reset'),
  onSettingsChange: (callback: (settings: AppSettings) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, settings: AppSettings) => {
      callback(settings);
    };
    ipcRenderer.on('settings:changed', listener);
    return () => {
      ipcRenderer.removeListener('settings:changed', listener);
    };
  },
  getInstalledFonts: () => ipcRenderer.invoke('settings:get-fonts'),
  startDrag: () => {
    ipcRenderer.send('window:drag-start');
  },
  updateDrag: () => {
    ipcRenderer.send('window:drag-move');
  },
  endDrag: () => {
    ipcRenderer.send('window:drag-end');
  },
  startResize: (direction: ResizeDirection) => {
    ipcRenderer.send('window:resize-start', direction);
  },
  updateResize: () => {
    ipcRenderer.send('window:resize-move');
  },
  endResize: () => {
    ipcRenderer.send('window:resize-end');
  },
  closeWindow: () => {
    ipcRenderer.send('window:close');
  },
};

contextBridge.exposeInMainWorld('smtcApi', api);
