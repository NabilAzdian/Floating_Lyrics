import fs from 'node:fs';
import path from 'node:path';
import { app, Rectangle, screen } from 'electron';
import { AppSettings, DEFAULT_SETTINGS, normalizeSettings } from './settings-schema';

export const DEFAULT_WINDOW_WIDTH = DEFAULT_SETTINGS.layout.overlayWidth;
export const DEFAULT_WINDOW_HEIGHT = DEFAULT_SETTINGS.layout.overlayHeight;
export const MIN_WINDOW_WIDTH = 280;
export const MIN_WINDOW_HEIGHT = 140;

export interface AppConfig {
  bounds?: Rectangle;
  settings?: AppSettings;
}

export class ConfigStore {
  private configPath = '';
  private config: AppConfig = {};
  private settings: AppSettings = normalizeSettings(DEFAULT_SETTINGS);
  private initialized = false;
  private saveTimer: NodeJS.Timeout | null = null;

  public init(): void {
    if (this.initialized) return;
    this.initialized = true;
    this.configPath = path.join(app.getPath('userData'), 'config.json');
    this.config = this.readConfigSync();
    this.settings = normalizeSettings(this.config.settings);

    // Sync layout dimensions if valid bounds exist
    if (this.config.bounds && this.isValidBounds(this.config.bounds)) {
      this.settings.layout.overlayWidth = Math.round(this.config.bounds.width);
      this.settings.layout.overlayHeight = Math.round(this.config.bounds.height);
    }
  }

  public getSettings(): AppSettings {
    this.init();
    return this.settings;
  }

  public updateSettings(nextRaw: unknown, immediate = false): AppSettings {
    this.init();
    this.settings = normalizeSettings(nextRaw);
    this.config = {
      ...this.config,
      settings: this.settings,
    };

    if (immediate) {
      this.flushNow();
    } else {
      this.scheduleSave();
    }

    return this.settings;
  }

  public resetSettings(): AppSettings {
    this.init();
    this.settings = normalizeSettings(DEFAULT_SETTINGS);
    const centered = this.getCenteredPrimaryBounds(
      this.settings.layout.overlayWidth,
      this.settings.layout.overlayHeight
    );
    this.config = {
      bounds: centered,
      settings: this.settings,
    };
    this.flushNow();
    return this.settings;
  }

  public getInitialBounds(): Rectangle {
    this.init();
    const saved = this.config.bounds;
    if (saved && this.isValidBounds(saved) && this.isVisibleOnAnyDisplay(saved)) {
      return {
        x: Math.round(saved.x),
        y: Math.round(saved.y),
        width: Math.round(saved.width),
        height: Math.round(saved.height),
      };
    }

    const centered = this.getCenteredPrimaryBounds(
      this.settings.layout.overlayWidth,
      this.settings.layout.overlayHeight
    );
    this.saveBounds(centered);
    return centered;
  }

  public getCenteredPrimaryBounds(
    preferredWidth = DEFAULT_WINDOW_WIDTH,
    preferredHeight = DEFAULT_WINDOW_HEIGHT
  ): Rectangle {
    const workArea = screen.getPrimaryDisplay().workArea;
    const width = Math.min(
      Math.max(MIN_WINDOW_WIDTH, Math.round(preferredWidth)),
      Math.max(MIN_WINDOW_WIDTH, workArea.width)
    );
    const height = Math.min(
      Math.max(MIN_WINDOW_HEIGHT, Math.round(preferredHeight)),
      Math.max(MIN_WINDOW_HEIGHT, workArea.height)
    );

    return {
      x: Math.round(workArea.x + (workArea.width - width) / 2),
      y: Math.round(workArea.y + (workArea.height - height) / 2),
      width,
      height,
    };
  }

  public saveBounds(bounds: Rectangle): void {
    this.init();
    if (!this.isValidBounds(bounds)) return;

    const normalized: Rectangle = {
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.max(MIN_WINDOW_WIDTH, Math.round(bounds.width)),
      height: Math.max(MIN_WINDOW_HEIGHT, Math.round(bounds.height)),
    };

    this.settings = {
      ...this.settings,
      layout: {
        ...this.settings.layout,
        overlayWidth: normalized.width,
        overlayHeight: normalized.height,
      },
    };

    this.config = {
      ...this.config,
      bounds: normalized,
      settings: this.settings,
    };

    this.flushNow();
  }

  public flushNow(): void {
    this.init();
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }

    try {
      fs.mkdirSync(path.dirname(this.configPath), { recursive: true });
      fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2), 'utf8');
    } catch (err) {
      console.warn('[ConfigStore] Failed writing config.json:', err);
    }
  }

  private scheduleSave(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
    }
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flushNow();
    }, 250);
  }

  private isValidBounds(b: Rectangle): boolean {
    return (
      typeof b.x === 'number' &&
      typeof b.y === 'number' &&
      typeof b.width === 'number' &&
      typeof b.height === 'number' &&
      Number.isFinite(b.x) &&
      Number.isFinite(b.y) &&
      Number.isFinite(b.width) &&
      Number.isFinite(b.height) &&
      b.width >= MIN_WINDOW_WIDTH &&
      b.height >= MIN_WINDOW_HEIGHT
    );
  }

  private isVisibleOnAnyDisplay(bounds: Rectangle): boolean {
    const displays = screen.getAllDisplays();
    if (displays.length === 0) return false;

    const minOverlapX = Math.min(60, bounds.width);
    const minOverlapY = Math.min(40, bounds.height);

    for (const display of displays) {
      const area = display.workArea;
      const overlapX =
        Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x);
      const overlapY =
        Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y);

      if (overlapX >= minOverlapX && overlapY >= minOverlapY) {
        return true;
      }
    }

    return false;
  }

  private readConfigSync(): AppConfig {
    try {
      if (!fs.existsSync(this.configPath)) return {};
      const raw = fs.readFileSync(this.configPath, 'utf8');
      if (!raw.trim()) return {};
      return JSON.parse(raw) as AppConfig;
    } catch (err) {
      console.warn('[ConfigStore] Failed reading config.json:', err);
      return {};
    }
  }
}
