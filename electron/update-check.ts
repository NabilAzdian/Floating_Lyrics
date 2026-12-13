import { app, dialog, shell } from 'electron';

const REPO = 'NabilAzdian/Floating_Lyrics';

export async function suggestUpdate(): Promise<void> {
  const current = app.getVersion();
  const response = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { 'User-Agent': `FloatingLyricsApp/${current}` },
    signal: AbortSignal.timeout(2500),
  });
  if (!response.ok) return;

  const release = await response.json();
  if (release?.draft || release?.prerelease || typeof release?.tag_name !== 'string') return;

  // ponytail: stable vX.Y.Z tags only; use SemVer if preview channels are added.
  const latest = /^v?(\d+\.\d+\.\d+)$/i.exec(release.tag_name)?.[1];
  if (!latest || latest.localeCompare(current, 'en', { numeric: true }) <= 0) return;

  const { response: choice } = await dialog.showMessageBox({
    type: 'info',
    title: 'Pembaruan Floating Lyrics',
    message: `Floating Lyrics v${latest} tersedia`,
    detail: `Versi kamu: v${current}. Buka GitHub untuk mengunduh versi baru atau pilih Nanti untuk langsung menampilkan lirik.`,
    buttons: ['Buka GitHub', 'Nanti'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  if (choice === 0) {
    await shell.openExternal(`https://github.com/${REPO}/releases/tag/${release.tag_name}`);
  }
}
