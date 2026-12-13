// Run after npm run build:electron with Node.js 24+: node scripts/check.cjs
const assert = require('node:assert/strict');
const { normalizeSettings } = require('../dist-electron/settings-schema');
const { pickBestCandidate } = require('../dist-electron/lyrics-matcher');
const { parseLrc, buildLineWords } = require('../src/utils/lrc-parser.ts');

for (const [saved, expected] of [[undefined, 'auto'], ['always', 'auto'], ['real', 'real'], ['off', 'off']]) {
  assert.equal(normalizeSettings({ general: { karaokeMode: saved } }).general.karaokeMode, expected);
}

const target = { title: 'Tes', artist: 'Band', durationSec: 120 };
const line = { trackName: 'Tes', artistName: 'Band', duration: 120, syncedLyrics: '[00:01]dua kata' };
const words = { ...line, duration: 121, syncedLyrics: '[00:01]<00:01.10>dua <00:01.90>kata' };
assert.equal(pickBestCandidate([line, words], target), words);
assert.equal(pickBestCandidate([line, { ...words, duration: 180 }], target), line);
for (const record of [words, line]) {
  const [parsed] = parseLrc(record.syncedLyrics);
  const result = buildLineWords(parsed.text, parsed.timeMs, 3000, parsed.words);
  assert.equal(result.length, 2);
  if (record === words) assert.deepEqual(result.map(w => w.startMs), [1100, 1900]);
  else assert.ok(result[0].startMs < result[1].startMs && result[1].endMs <= 3000);
}

// Stub Electron and GitHub so the check never opens a window or uses the network.
let prompts = 0;
let choice = 1;
let opened;
require.cache[require.resolve('electron')] = { exports: {
  app: { getVersion: () => '0.2.0' },
  dialog: { showMessageBox: async () => { prompts++; return { response: choice }; } },
  shell: { openExternal: async url => { opened = url; } },
} };
const { suggestUpdate } = require('../dist-electron/update-check');

async function checkUpdates() {
  for (const release of [
    null, { tag_name: 'v0.1.9' }, { tag_name: '0.2.0' },
    { tag_name: 'v0.3.0', prerelease: true }, { tag_name: 'v1.0.0', draft: true },
    { tag_name: 'v1.0.0/other' },
  ]) {
    global.fetch = async () => Response.json(release, { status: release ? 200 : 404 });
    await suggestUpdate();
  }
  assert.equal(prompts, 0);

  global.fetch = async () => Response.json({ tag_name: 'v0.10.0' });
  await suggestUpdate();
  assert.equal(prompts, 1);
  assert.equal(opened, undefined);
  choice = 0;
  await suggestUpdate();
  assert.equal(opened, 'https://github.com/NabilAzdian/Floating_Lyrics/releases/tag/v0.10.0');
  console.log('Karaoke and update checks passed.');
}
checkUpdates().catch(err => { console.error(err); process.exitCode = 1; });
