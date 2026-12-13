import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const viteUrl = 'http://localhost:5173';

function runStep(cmd, args) {
  execFileSync(cmd, args, { cwd: rootDir, stdio: 'inherit' });
}

function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', () => {
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Timed out waiting for ${url}`));
        } else {
          setTimeout(check, 200);
        }
      });
    };
    check();
  });
}

runStep(process.execPath, [path.join(rootDir, 'scripts', 'build-bridge.mjs')]);

const tscBin = path.join(rootDir, 'node_modules', 'typescript', 'bin', 'tsc');
runStep(process.execPath, [tscBin, '-p', 'tsconfig.electron.json']);

const viteBin = path.join(rootDir, 'node_modules', 'vite', 'bin', 'vite.js');
const viteProc = spawn(process.execPath, [viteBin, '--port', '5173', '--strictPort'], {
  cwd: rootDir,
  stdio: 'inherit',
});

let electronProc = null;
let exiting = false;

function cleanup(code = 0) {
  if (exiting) return;
  exiting = true;
  if (electronProc && !electronProc.killed) {
    electronProc.kill();
  }
  if (!viteProc.killed) {
    viteProc.kill();
  }
  process.exit(code);
}

process.on('SIGINT', () => cleanup(0));
process.on('SIGTERM', () => cleanup(0));

viteProc.on('exit', (code) => {
  if (!exiting) cleanup(code ?? 0);
});

try {
  await waitForServer(viteUrl);
  const electronExe = path.join(rootDir, 'node_modules', 'electron', 'dist', 'electron.exe');
  electronProc = spawn(electronExe, ['.'], {
    cwd: rootDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      VITE_DEV_SERVER_URL: viteUrl,
    },
  });

  electronProc.on('exit', (code) => {
    cleanup(code ?? 0);
  });
} catch (err) {
  console.error('[dev] Failed to start dev environment:', err);
  cleanup(1);
}
