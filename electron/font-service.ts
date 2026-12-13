import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const FALLBACK_WINDOWS_FONTS = [
  'Arial',
  'Bahnschrift',
  'Calibri',
  'Cambria',
  'Candara',
  'Consolas',
  'Corbel',
  'Courier New',
  'Georgia',
  'Impact',
  'Malgun Gothic',
  'Microsoft YaHei UI',
  'Segoe UI',
  'Segoe UI Semibold',
  'Tahoma',
  'Times New Roman',
  'Trebuchet MS',
  'Verdana',
  'Yu Gothic UI',
];

let cachedFonts: string[] | null = null;
let inflightPromise: Promise<string[]> | null = null;

export async function getInstalledWindowsFonts(): Promise<string[]> {
  if (cachedFonts) {
    return cachedFonts;
  }

  if (inflightPromise) {
    return inflightPromise;
  }

  inflightPromise = (async () => {
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Add-Type -AssemblyName System.Drawing; (New-Object System.Drawing.Text.InstalledFontCollection).Families.Name',
        ],
        {
          encoding: 'utf8',
          windowsHide: true,
          timeout: 8000,
          maxBuffer: 1024 * 1024,
        }
      );

      const unique = new Set<string>(FALLBACK_WINDOWS_FONTS);
      for (const line of stdout.split(/\r?\n/)) {
        const name = line.trim();
        if (name) unique.add(name);
      }

      cachedFonts = Array.from(unique).sort((a, b) => a.localeCompare(b));
      return cachedFonts;
    } catch (err) {
      console.warn('[FontService] Failed to enumerate Windows fonts:', err);
      cachedFonts = [...FALLBACK_WINDOWS_FONTS];
      return cachedFonts;
    } finally {
      inflightPromise = null;
    }
  })();

  return inflightPromise;
}
