import fs from 'node:fs';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  Rectangle,
  screen,
  session,
  Tray,
} from 'electron';
import {
  ConfigStore,
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
} from './config-store';
import { getInstalledWindowsFonts } from './font-service';
import { LyricsService } from './lyrics-service';
import type { LrcLibRecord, LyricsState } from './lyrics-types';
import type { AppSettings } from './settings-schema';
import { SmtcSidecar } from './smtc-sidecar';
import { suggestUpdate } from './update-check';
import type { BridgeStatus, MediaState, OverlayModeState, ResizeDirection, SmtcCommand } from './types';

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
  process.exit(0);
}

// Cap Chromium cache sizes & V8 heap to keep idle RAM & userData disk usage lean
app.commandLine.appendSwitch('disk-cache-size', String(8 * 1024 * 1024));
app.commandLine.appendSwitch('media-cache-size', String(4 * 1024 * 1024));
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=160');

let mainWindow: BrowserWindow | null = null;
let settingsWindow: BrowserWindow | null = null;
let tray: Tray | null = null;

const configStore = new ConfigStore();
const sidecar = new SmtcSidecar();
const lyricsService = new LyricsService();

let didCleanup = false;
let cspConfigured = false;
let lastIgnoreMode: 'hard' | 'forward' | 'capture' | null = null;
let pointerInsideInteractive = false;
let pointerInsideOverlay = false;
let cursorExitTimer: NodeJS.Timeout | null = null;
let activeInteraction: 'drag' | 'resize' | null = null;
let lastLaunchOnStartup: boolean | null = null;

function stopCursorExitWatcher(): void {
  if (cursorExitTimer) {
    clearInterval(cursorExitTimer);
    cursorExitTimer = null;
  }
}

function startCursorExitWatcher(): void {
  if (cursorExitTimer) return;
  cursorExitTimer = setInterval(() => {
    if (
      !mainWindow ||
      mainWindow.isDestroyed() ||
      overlayMode.hardLocked ||
      !overlayMode.overlayVisible
    ) {
      pointerInsideOverlay = false;
      stopCursorExitWatcher();
      return;
    }

    if (activeInteraction !== null) {
      return;
    }

    const pt = screen.getCursorScreenPoint();
    const b = mainWindow.getBounds();
    const inside =
      pt.x >= b.x && pt.x < b.x + b.width && pt.y >= b.y && pt.y < b.y + b.height;

    if (!inside) {
      pointerInsideOverlay = false;
      pointerInsideInteractive = false;
      stopCursorExitWatcher();
      syncMouseIgnoreState();
      mainWindow.webContents.send('overlay:cursor-left');
    }
  }, 100);
}

let dragSession: { cursorX: number; cursorY: number; bounds: Rectangle } | null = null;
let resizeSession: {
  cursorX: number;
  cursorY: number;
  bounds: Rectangle;
  direction: ResizeDirection;
} | null = null;

let overlayMode: OverlayModeState = {
  editMode: false,
  hardLocked: false,
  settingsOpen: false,
  overlayVisible: true,
  toastMessage: null,
  toastNonce: 0,
};

function cleanup(): void {
  if (didCleanup) return;
  didCleanup = true;
  pointerInsideOverlay = false;
  stopCursorExitWatcher();

  try {
    globalShortcut.unregisterAll();
  } catch {
    // ignore if app already tearing down
  }

  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      configStore.saveBounds(mainWindow.getBounds());
    } catch {
      // ignore
    }
  }

  try {
    configStore.flushNow();
  } catch {
    // ignore
  }

  if (tray) {
    try {
      tray.destroy();
    } catch {
      // ignore
    }
    tray = null;
  }

  lyricsService.dispose();
  sidecar.stop();
}

function setupProductionCsp(): void {
  if (cspConfigured || process.env.VITE_DEV_SERVER_URL) return;
  cspConfigured = true;
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [
          "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self';",
        ],
      },
    });
  });
}

function syncMouseIgnoreState(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;

  if (overlayMode.hardLocked) {
    if (lastIgnoreMode !== 'hard') {
      lastIgnoreMode = 'hard';
      mainWindow.setIgnoreMouseEvents(true);
    }
    return;
  }

  if (activeInteraction !== null || pointerInsideInteractive) {
    if (lastIgnoreMode !== 'capture') {
      lastIgnoreMode = 'capture';
      mainWindow.setIgnoreMouseEvents(false);
    }
  } else {
    if (lastIgnoreMode !== 'forward') {
      lastIgnoreMode = 'forward';
      mainWindow.setIgnoreMouseEvents(true, { forward: true });
    }
  }
}

function emitOverlayMode(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('overlay:mode', overlayMode);
  }
  updateTrayMenu();
}

function broadcastSettings(settings: AppSettings): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('settings:changed', settings);
  }
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send('settings:changed', settings);
  }
}

function applyLaunchOnStartup(enabled: boolean): void {
  if (lastLaunchOnStartup === enabled) return;
  lastLaunchOnStartup = enabled;
  try {
    app.setLoginItemSettings({ openAtLogin: enabled });
  } catch (err) {
    console.warn('[Main] Failed setting login item:', err);
  }
}

function setMode(patch: Partial<OverlayModeState>, toastMessage?: string): OverlayModeState {
  overlayMode = {
    ...overlayMode,
    ...patch,
    toastMessage: toastMessage !== undefined ? toastMessage : overlayMode.toastMessage,
    toastNonce: toastMessage !== undefined ? overlayMode.toastNonce + 1 : overlayMode.toastNonce,
  };
  syncMouseIgnoreState();
  emitOverlayMode();
  return overlayMode;
}

function toggleEditMode(): OverlayModeState {
  const nextEdit = !overlayMode.editMode;
  if (nextEdit) {
    const wasLocked = overlayMode.hardLocked;
    return setMode(
      { editMode: true, hardLocked: false },
      wasLocked ? 'Unlocked — Edit Mode aktif (Ctrl+Shift+E)' : 'Edit Mode aktif'
    );
  }

  activeInteraction = null;
  dragSession = null;
  resizeSession = null;
  if (mainWindow && !mainWindow.isDestroyed()) {
    configStore.saveBounds(mainWindow.getBounds());
    broadcastSettings(configStore.getSettings());
  }
  return setMode({ editMode: false }, 'Edit Mode selesai');
}

function toggleHardLock(): OverlayModeState {
  const nextLocked = !overlayMode.hardLocked;
  if (nextLocked) {
    pointerInsideOverlay = false;
    pointerInsideInteractive = false;
    stopCursorExitWatcher();
    activeInteraction = null;
    dragSession = null;
    resizeSession = null;
    if (overlayMode.editMode && mainWindow && !mainWindow.isDestroyed()) {
      configStore.saveBounds(mainWindow.getBounds());
      broadcastSettings(configStore.getSettings());
    }
    return setMode(
      { hardLocked: true, editMode: false },
      'Locked — tekan Ctrl+Shift+L untuk membuka'
    );
  }

  return setMode({ hardLocked: false }, 'Unlocked — mode normal aktif');
}

function openSettingsWindow(): void {
  // Exit Edit Mode when opening Settings so the overlay frame doesn't block Settings clicks
  if (overlayMode.editMode) {
    activeInteraction = null;
    dragSession = null;
    resizeSession = null;
    if (mainWindow && !mainWindow.isDestroyed()) {
      configStore.saveBounds(mainWindow.getBounds());
      broadcastSettings(configStore.getSettings());
    }
    setMode({ editMode: false });
  }

  if (settingsWindow && !settingsWindow.isDestroyed()) {
    if (settingsWindow.isMinimized()) {
      settingsWindow.restore();
    }
    settingsWindow.show();
    settingsWindow.focus();
    setMode({ settingsOpen: true });
    return;
  }

  const iconPath = resolveTrayIconPath();
  const win = new BrowserWindow({
    width: 760,
    height: 600,
    minWidth: 640,
    minHeight: 500,
    title: 'Floating Lyrics — Settings',
    backgroundColor: '#09090b',
    autoHideMenuBar: true,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  settingsWindow = win;
  setMode({ settingsOpen: true });

  win.once('ready-to-show', () => {
    win.show();
    win.focus();
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void win.loadURL(`${devServerUrl}?window=settings`);
  } else {
    setupProductionCsp();
    void win.loadFile(path.join(app.getAppPath(), 'dist', 'index.html'), {
      query: { window: 'settings' },
    });
  }

  win.on('closed', () => {
    if (settingsWindow === win) {
      settingsWindow = null;
    }
    setMode({ settingsOpen: false });
  });
}

function toggleOverlayVisibility(): OverlayModeState {
  const nextVisible = !overlayMode.overlayVisible;
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (nextVisible) {
      mainWindow.showInactive();
    } else {
      pointerInsideOverlay = false;
      pointerInsideInteractive = false;
      stopCursorExitWatcher();
      activeInteraction = null;
      dragSession = null;
      resizeSession = null;
      mainWindow.hide();
    }
  }
  return setMode(
    { overlayVisible: nextVisible },
    nextVisible ? 'Overlay ditampilkan' : 'Overlay disembunyikan (Ctrl+Shift+H)'
  );
}

function resetWindowPosition(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const current = mainWindow.getBounds();
  const target = configStore.getCenteredPrimaryBounds(
    current.width || DEFAULT_WINDOW_WIDTH,
    current.height || DEFAULT_WINDOW_HEIGHT
  );
  mainWindow.setBounds(target);
  configStore.saveBounds(target);
  broadcastSettings(configStore.getSettings());
  setMode({}, 'Posisi direset ke tengah monitor utama');
}

function resolveTrayIconPath(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'assets', 'tray-icon.png');
  }
  return path.join(app.getAppPath(), 'assets', 'tray-icon.png');
}

function updateTrayMenu(): void {
  if (!tray) return;

  const menu = Menu.buildFromTemplate([
    {
      label: 'Settings',
      click: () => {
        openSettingsWindow();
      },
    },
    {
      label: 'Toggle Edit Mode',
      type: 'checkbox',
      checked: overlayMode.editMode,
      accelerator: 'CommandOrControl+Shift+E',
      click: () => {
        toggleEditMode();
      },
    },
    {
      label: 'Toggle Hard Lock',
      type: 'checkbox',
      checked: overlayMode.hardLocked,
      accelerator: 'CommandOrControl+Shift+L',
      click: () => {
        toggleHardLock();
      },
    },
    {
      label: 'Show/Hide Overlay',
      type: 'checkbox',
      checked: overlayMode.overlayVisible,
      accelerator: 'CommandOrControl+Shift+H',
      click: () => {
        toggleOverlayVisibility();
      },
    },
    { type: 'separator' },
    {
      label: 'Reset Position',
      click: () => {
        resetWindowPosition();
      },
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(menu);
}

function createTray(): void {
  if (tray) return;
  const iconPath = resolveTrayIconPath();
  const icon = nativeImage.createFromPath(iconPath);
  tray = new Tray(icon);
  tray.setToolTip(`Floating Lyrics v${app.getVersion()}`);
  updateTrayMenu();

  tray.on('click', () => {
    tray?.popUpContextMenu();
  });
}

function createOverlayWindow(): BrowserWindow {
  const initialBounds = configStore.getInitialBounds();

  const win = new BrowserWindow({
    width: initialBounds.width,
    height: initialBounds.height,
    x: initialBounds.x,
    y: initialBounds.y,
    transparent: true,
    frame: false,
    resizable: false,
    hasShadow: false,
    skipTaskbar: true,
    backgroundColor: '#00000000',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  lastIgnoreMode = null;

  win.once('ready-to-show', () => {
    win.showInactive();
    syncMouseIgnoreState();
  });

  win.on('blur', () => {
    pointerInsideOverlay = false;
    pointerInsideInteractive = false;
    stopCursorExitWatcher();
    activeInteraction = null;
    dragSession = null;
    resizeSession = null;
    syncMouseIgnoreState();
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void win.loadURL(devServerUrl);
  } else {
    setupProductionCsp();
    void win.loadFile(path.join(app.getAppPath(), 'dist', 'index.html'));
  }

  win.on('closed', () => {
    pointerInsideOverlay = false;
    stopCursorExitWatcher();
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  return win;
}

function registerGlobalShortcuts(): void {
  globalShortcut.register('CommandOrControl+Shift+E', () => {
    toggleEditMode();
  });

  globalShortcut.register('CommandOrControl+Shift+L', () => {
    toggleHardLock();
  });

  globalShortcut.register('CommandOrControl+Shift+H', () => {
    toggleOverlayVisibility();
  });
}

function isValidResizeDirection(value: unknown): value is ResizeDirection {
  return (
    value === 'n' ||
    value === 's' ||
    value === 'e' ||
    value === 'w' ||
    value === 'ne' ||
    value === 'nw' ||
    value === 'se' ||
    value === 'sw'
  );
}

function registerIpcHandlers(): void {
  ipcMain.handle('smtc:get-state', () => sidecar.getState());
  ipcMain.handle('bridge:get-status', () => sidecar.getStatus());
  ipcMain.handle('lyrics:get-state', () => lyricsService.getState());
  ipcMain.handle('overlay:get-mode', () => overlayMode);
  ipcMain.handle('settings:get', () => configStore.getSettings());
  ipcMain.handle('settings:get-fonts', () => getInstalledWindowsFonts());

  ipcMain.on('bridge:restart', () => {
    sidecar.restart();
  });

  ipcMain.on('overlay:toggle-visibility', () => {
    toggleOverlayVisibility();
  });

  ipcMain.on('settings:update', (_event, nextRaw: unknown) => {
    const normalized = configStore.updateSettings(nextRaw, false);

    if (mainWindow && !mainWindow.isDestroyed()) {
      const current = mainWindow.getBounds();
      if (
        current.width !== normalized.layout.overlayWidth ||
        current.height !== normalized.layout.overlayHeight
      ) {
        const nextBounds: Rectangle = {
          x: current.x,
          y: current.y,
          width: normalized.layout.overlayWidth,
          height: normalized.layout.overlayHeight,
        };
        mainWindow.setBounds(nextBounds);
        configStore.saveBounds(nextBounds);
      }
    }

    lyricsService.updateLanguageConfig(normalized.language);
    applyLaunchOnStartup(normalized.general.launchOnStartup);
    broadcastSettings(normalized);
  });

  ipcMain.handle('settings:reset', () => {
    const reset = configStore.resetSettings();
    lyricsService.updateLanguageConfig(reset.language);
    applyLaunchOnStartup(reset.general.launchOnStartup);

    if (mainWindow && !mainWindow.isDestroyed()) {
      const bounds = configStore.getInitialBounds();
      mainWindow.setBounds(bounds);
    }

    broadcastSettings(reset);
    setMode({}, 'Pengaturan direset ke default');
    return reset;
  });

  ipcMain.handle('lyrics:adjust-offset', (_event, deltaMs: number) => {
    if (typeof deltaMs !== 'number' || !Number.isFinite(deltaMs)) {
      return lyricsService.getState();
    }
    return lyricsService.adjustOffset(deltaMs);
  });

  ipcMain.handle('lyrics:reset-offset', () => lyricsService.resetOffset());

  ipcMain.handle('lyrics:search', async (_event, query: string) => {
    if (typeof query !== 'string') return [];
    return lyricsService.searchManual(query);
  });

  ipcMain.handle('lyrics:select-manual', (_event, record: LrcLibRecord) => {
    if (!record || typeof record.id !== 'number') {
      return lyricsService.getState();
    }
    return lyricsService.selectManualLyric(record);
  });

  ipcMain.on('smtc:command', (_event, command: SmtcCommand) => {
    if (!command || typeof command.type !== 'string') return;
    sidecar.sendCommand(command);
  });

  ipcMain.on('overlay:set-interactive-hover', (_event, inside: boolean) => {
    pointerInsideInteractive = Boolean(inside);
    syncMouseIgnoreState();
  });

  ipcMain.on('overlay:set-overlay-hover', (_event, inside: boolean) => {
    if (Boolean(inside) && !overlayMode.hardLocked && overlayMode.overlayVisible) {
      pointerInsideOverlay = true;
      startCursorExitWatcher();
    } else {
      pointerInsideOverlay = false;
      stopCursorExitWatcher();
    }
  });

  ipcMain.on('overlay:toggle-edit', () => {
    toggleEditMode();
  });

  ipcMain.on('overlay:toggle-lock', () => {
    toggleHardLock();
  });

  ipcMain.on('overlay:toggle-settings', (_event, open?: boolean) => {
    if (open === false && settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.close();
      return;
    }
    openSettingsWindow();
  });

  ipcMain.on('overlay:reset-position', () => {
    resetWindowPosition();
  });

  ipcMain.on('window:drag-start', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (!overlayMode.editMode || overlayMode.hardLocked) return;

    const cursor = screen.getCursorScreenPoint();
    dragSession = {
      cursorX: cursor.x,
      cursorY: cursor.y,
      bounds: mainWindow.getBounds(),
    };
    activeInteraction = 'drag';
    syncMouseIgnoreState();
  });

  ipcMain.on('window:drag-move', () => {
    if (!mainWindow || mainWindow.isDestroyed() || !dragSession) return;
    const cursor = screen.getCursorScreenPoint();
    const dx = cursor.x - dragSession.cursorX;
    const dy = cursor.y - dragSession.cursorY;

    mainWindow.setBounds({
      x: Math.round(dragSession.bounds.x + dx),
      y: Math.round(dragSession.bounds.y + dy),
      width: dragSession.bounds.width,
      height: dragSession.bounds.height,
    });
  });

  ipcMain.on('window:drag-end', () => {
    dragSession = null;
    if (activeInteraction === 'drag') {
      activeInteraction = null;
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      configStore.saveBounds(mainWindow.getBounds());
    }
    syncMouseIgnoreState();
  });

  ipcMain.on('window:resize-start', (_event, direction: unknown) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (!overlayMode.editMode || overlayMode.hardLocked) return;
    if (!isValidResizeDirection(direction)) return;

    const cursor = screen.getCursorScreenPoint();
    resizeSession = {
      cursorX: cursor.x,
      cursorY: cursor.y,
      bounds: mainWindow.getBounds(),
      direction,
    };
    activeInteraction = 'resize';
    syncMouseIgnoreState();
  });

  ipcMain.on('window:resize-move', () => {
    if (!mainWindow || mainWindow.isDestroyed() || !resizeSession) return;
    const cursor = screen.getCursorScreenPoint();
    const dx = cursor.x - resizeSession.cursorX;
    const dy = cursor.y - resizeSession.cursorY;
    const { bounds, direction } = resizeSession;

    let x = bounds.x;
    let y = bounds.y;
    let width = bounds.width;
    let height = bounds.height;

    if (direction.includes('e')) {
      width = Math.max(MIN_WINDOW_WIDTH, bounds.width + dx);
    } else if (direction.includes('w')) {
      const nextWidth = Math.max(MIN_WINDOW_WIDTH, bounds.width - dx);
      x = bounds.x + (bounds.width - nextWidth);
      width = nextWidth;
    }

    if (direction.includes('s')) {
      height = Math.max(MIN_WINDOW_HEIGHT, bounds.height + dy);
    } else if (direction.includes('n')) {
      const nextHeight = Math.max(MIN_WINDOW_HEIGHT, bounds.height - dy);
      y = bounds.y + (bounds.height - nextHeight);
      height = nextHeight;
    }

    mainWindow.setBounds({
      x: Math.round(x),
      y: Math.round(y),
      width: Math.round(width),
      height: Math.round(height),
    });
  });

  ipcMain.on('window:resize-end', () => {
    resizeSession = null;
    if (activeInteraction === 'resize') {
      activeInteraction = null;
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      configStore.saveBounds(mainWindow.getBounds());
      broadcastSettings(configStore.getSettings());
    }
    syncMouseIgnoreState();
  });

  ipcMain.on('window:close', () => {
    app.quit();
  });
}

app.on('second-instance', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (!overlayMode.overlayVisible) {
      toggleOverlayVisibility();
    } else {
      mainWindow.showInactive();
    }
  }
});

app.whenReady().then(async () => {
  await suggestUpdate().catch((err) => console.warn('[Main] Update check failed:', err));
  if (didCleanup) return;

  configStore.init();
  const initialSettings = configStore.getSettings();
  lastLaunchOnStartup = initialSettings.general.launchOnStartup;
  lyricsService.init();
  lyricsService.updateLanguageConfig(initialSettings.language);
  registerIpcHandlers();
  registerGlobalShortcuts();
  createTray();

  sidecar.on('state', (state: MediaState) => {
    lyricsService.handleMediaState(state);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('smtc:state', state);
    }
  });

  sidecar.on('status', (status: BridgeStatus) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('bridge:status', status);
    }
  });

  lyricsService.on('state', (lyricsState: LyricsState) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('lyrics:state', lyricsState);
    }
  });

  sidecar.start();
  mainWindow = createOverlayWindow();

  // Pre-warm Windows installed fonts in background; kuromoji loads lazily when a Japanese track plays
  setTimeout(() => {
    void getInstalledWindowsFonts();
  }, 800);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createOverlayWindow();
    }
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('before-quit', () => {
  cleanup();
});

app.on('window-all-closed', () => {
  cleanup();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

process.on('exit', () => {
  cleanup();
});

process.on('SIGINT', () => {
  cleanup();
  app.quit();
});

process.on('SIGTERM', () => {
  cleanup();
  app.quit();
});
