import { ChildProcessWithoutNullStreams, execFileSync, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { BridgeStatus, DEFAULT_MEDIA_STATE, MediaState, SmtcCommand } from './types';

export class SmtcSidecar extends EventEmitter {
  private child: ChildProcessWithoutNullStreams | null = null;
  private stdoutBuffer = '';
  private shuttingDown = false;
  private latestState: MediaState = DEFAULT_MEDIA_STATE;
  private status: BridgeStatus = 'starting';
  private restartTimer: NodeJS.Timeout | null = null;
  private restartCount = 0;

  public getState(): MediaState {
    return this.latestState;
  }

  public getStatus(): BridgeStatus {
    return this.status;
  }

  private setStatus(next: BridgeStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.emit('status', next);
  }

  public start(): void {
    if (this.child || this.shuttingDown) return;

    const exePath = this.resolveBridgePath();
    if (!fs.existsSync(exePath)) {
      console.error(`[SmtcSidecar] Bridge executable not found at: ${exePath}`);
      this.setStatus('missing');
      return;
    }

    this.setStatus('starting');
    this.stdoutBuffer = '';
    const child = spawn(exePath, [], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    this.child = child;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdin.setDefaultEncoding('utf8');

    child.stdout.on('data', (chunk: string) => {
      this.handleStdoutChunk(chunk);
    });

    child.stderr.on('data', (chunk: string) => {
      const msg = chunk.trim();
      if (msg) {
        console.warn(`[SmtcBridge stderr] ${msg}`);
      }
    });

    child.on('error', (err) => {
      console.error('[SmtcSidecar] Process error:', err);
    });

    child.on('exit', (code, signal) => {
      if (this.child === child) {
        this.child = null;
      }
      if (!this.shuttingDown) {
        console.warn(`[SmtcSidecar] Exited unexpectedly (code=${code}, signal=${signal})`);
        this.scheduleRestart();
      }
    });
  }

  public sendCommand(command: SmtcCommand): void {
    if (this.shuttingDown || !this.child || !this.child.stdin.writable) {
      return;
    }
    const line = `${JSON.stringify(command)}\n`;
    this.child.stdin.write(line, 'utf8');
  }

  public stop(): void {
    this.shuttingDown = true;

    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }

    const proc = this.child;
    this.child = null;

    if (!proc) return;

    const pid = proc.pid;

    try {
      if (proc.stdin.writable) {
        proc.stdin.end();
      }
    } catch {
      // ignore
    }

    try {
      proc.removeAllListeners();
      proc.stdout.removeAllListeners();
      proc.stderr.removeAllListeners();
    } catch {
      // ignore
    }

    if (!proc.killed) {
      try {
        proc.kill();
      } catch {
        // ignore
      }
    }

    if (process.platform === 'win32' && pid) {
      try {
        execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true,
        });
      } catch {
        // Process already exited
      }
    }
  }

  public restart(): void {
    this.stop();
    this.shuttingDown = false;
    this.restartCount = 0;
    this.start();
  }

  private resolveBridgePath(): string {
    if (app.isPackaged) {
      return path.join(process.resourcesPath, 'bridge', 'SmtcBridge.exe');
    }

    const distPath = path.join(app.getAppPath(), 'bridge', 'dist', 'SmtcBridge.exe');
    if (fs.existsSync(distPath)) {
      return distPath;
    }

    return path.join(app.getAppPath(), 'bridge', 'publish', 'SmtcBridge.exe');
  }

  private handleStdoutChunk(chunk: string): void {
    this.stdoutBuffer += chunk;
    const lines = this.stdoutBuffer.split(/\r?\n/);
    this.stdoutBuffer = lines.pop() ?? '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;

      try {
        const parsed = JSON.parse(line) as MediaState;
        let resolvedThumbnail: string | null;
        if (parsed.thumbnailBase64 !== null) {
          resolvedThumbnail = parsed.thumbnailBase64;
        } else if (parsed.thumbnailKey && parsed.thumbnailKey === this.latestState.thumbnailKey) {
          resolvedThumbnail = this.latestState.thumbnailBase64;
        } else {
          resolvedThumbnail = null;
        }

        const merged: MediaState = {
          ...parsed,
          thumbnailBase64: resolvedThumbnail,
          playbackRate:
            typeof parsed.playbackRate === 'number' &&
            Number.isFinite(parsed.playbackRate) &&
            parsed.playbackRate > 0
              ? parsed.playbackRate
              : 1,
          isAutoSelected:
            typeof parsed.isAutoSelected === 'boolean' ? parsed.isAutoSelected : true,
        };

        this.restartCount = 0;
        this.setStatus('connected');
        this.latestState = merged;
        this.emit('state', merged);
      } catch (err) {
        console.warn('[SmtcSidecar] Failed to parse NDJSON line:', err);
      }
    }
  }

  private scheduleRestart(): void {
    if (this.shuttingDown) return;
    if (this.restartCount >= 5) {
      this.setStatus('failed');
      return;
    }
    this.restartCount += 1;
    this.setStatus('restarting');
    const delayMs = Math.min(1000 * this.restartCount, 5000);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.start();
    }, delayMs);
  }
}
