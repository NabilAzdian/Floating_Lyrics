import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const csprojPath = path.join(rootDir, 'bridge', 'SmtcBridge.csproj');
const isPublish = process.argv.includes('--publish');
const outDir = path.join(rootDir, 'bridge', isPublish ? 'publish' : 'dist');

function findDotnet() {
  const candidates = [
    'dotnet',
    'C:\\Program Files\\dotnet\\dotnet.exe',
    path.join(process.env.USERPROFILE || '', '.dotnet', 'dotnet.exe'),
  ];

  for (const candidate of candidates) {
    if (candidate !== 'dotnet' && !fs.existsSync(candidate)) {
      continue;
    }
    try {
      execFileSync(candidate, ['--version'], { stdio: 'ignore' });
      return candidate;
    } catch {
      // try next candidate
    }
  }
  throw new Error('dotnet CLI not found. Ensure .NET SDK 8+ is installed.');
}

const dotnet = findDotnet();

if (isPublish) {
  fs.rmSync(outDir, { recursive: true, force: true });
  console.log(`[publish:bridge] Publishing self-contained win-x64 SMTC bridge using ${dotnet}...`);
  execFileSync(
    dotnet,
    [
      'publish',
      csprojPath,
      '-c',
      'Release',
      '-r',
      'win-x64',
      '--self-contained',
      'true',
      '-p:PublishSingleFile=true',
      '-p:IncludeNativeLibrariesForSelfExtract=true',
      '-p:EnableCompressionInSingleFile=true',
      '-p:DebugType=None',
      '-p:DebugSymbols=false',
      '-o',
      outDir,
    ],
    {
      cwd: rootDir,
      stdio: 'inherit',
    }
  );
  console.log(`[publish:bridge] Published to ${outDir}`);
} else {
  console.log(`[build:bridge] Building SMTC bridge using ${dotnet}...`);
  execFileSync(dotnet, ['build', csprojPath, '-c', 'Release', '-o', outDir], {
    cwd: rootDir,
    stdio: 'inherit',
  });
  console.log(`[build:bridge] Built to ${outDir}`);
}
