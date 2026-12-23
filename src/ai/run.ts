import { spawn } from 'node:child_process';
import { constants, promises as fs } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { AI_LIMITS, AiFailure } from './types.js';

export interface RunResult { code: number | null; stdout: string; stderr: string; timedOut: boolean; tooLong: boolean }
export interface RunOptions {
  env: Record<string, string>; stdin?: string; timeoutMs: number; signal?: AbortSignal;
  /** The program's own model list is larger than any answer. */
  wide?: boolean;
  /** Sees output as it arrives (the sign-in code is needed before the program ends). */
  onOutput?: (text: string) => void;
}

/** Folders a program may be in: this process's own path, and the installers' usual places
 * under this account's own home. Another account's home is never searched. */
export function searchPath(env: NodeJS.ProcessEnv = process.env) {
  const home = homedir();
  return [...new Set([...(env.PATH ?? '').split(delimiter), dirname(process.execPath), '/usr/local/bin', '/usr/bin', '/bin',
    ...['.local/bin', '.opencode/bin', '.npm-global/bin', '.bun/bin'].map(p => join(home, p))].filter(p => p.startsWith('/') || /^[a-z]:/i.test(p)))];
}
export async function findProgram(name: string, folders = searchPath()): Promise<string | undefined> {
  // On Windows only a real program: a .cmd file would need a shell.
  const file = process.platform === 'win32' ? name + '.exe' : name;
  for (const folder of folders) {
    const path = join(folder, file);
    try { await fs.access(path, constants.X_OK); if ((await fs.stat(path)).isFile()) return path; } catch { /* Not here. */ }
  }
}
/** Changes whenever the installed program does. */
export async function programStamp(path: string) {
  const real = await fs.realpath(path), s = await fs.stat(real);
  return [real, s.ino, s.size, s.mtimeMs, s.ctimeMs].join(':');
}

/** Runs one program: an argument array (no shell), only the given environment, an empty
 * folder that is removed afterwards, a hard time limit for it and everything it started,
 * and a cap on output. Resolves; rejects only when it could not start. */
export async function run(file: string, args: string[], options: RunOptions): Promise<RunResult> {
  const root = await fs.mkdtemp(join(tmpdir(), 'yahad-ai-'));
  try {
    const cwd = join(root, 'empty'), tmp = join(root, 'tmp');
    await fs.mkdir(cwd); await fs.mkdir(tmp);
    return await new Promise<RunResult>((resolve, reject) => {
      const own = process.platform !== 'win32';
      const child = spawn(file, args, { cwd, env: { ...options.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp }, shell: false, windowsHide: true,
        detached: own, stdio: ['pipe', 'pipe', 'pipe'] });
      const out: Buffer[] = [], err: Buffer[] = [];
      let size = 0, timedOut = false, tooLong = false, grace: ReturnType<typeof setTimeout> | undefined;
      const kill = () => {
        try { if (own && child.pid) process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); } catch { /* Already gone. */ }
      };
      const stop = () => {
        kill();
        // A helper that escaped the group could hold the pipes open; do not wait for it.
        grace ??= setTimeout(() => { child.stdout.destroy(); child.stderr.destroy(); }, 1000);
      };
      const timer = setTimeout(() => { timedOut = true; stop(); }, options.timeoutMs);
      const take = (into: Buffer[]) => (chunk: Buffer) => {
        if (tooLong) return;
        if ((size += chunk.length) > AI_LIMITS.outputBytes * (options.wide ? 32 : 1)) { tooLong = true; stop(); return; }
        into.push(chunk);
        options.onOutput?.(chunk.toString('utf8'));
      };
      child.stdout.on('data', take(out)); child.stderr.on('data', take(err));
      child.stdin.on('error', () => { /* It ended without reading everything. */ });
      const done = () => { clearTimeout(timer); clearTimeout(grace); options.signal?.removeEventListener('abort', stop); };
      child.once('error', () => { done(); reject(new AiFailure('not_installed')); });
      child.once('close', code => {
        done(); kill(); // Anything it left running goes with it.
        resolve({ code, timedOut, tooLong, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') });
      });
      if (options.signal?.aborted) stop(); else options.signal?.addEventListener('abort', stop, { once: true });
      child.stdin.end(options.stdin ?? '');
    });
  } finally { await fs.rm(root, { recursive: true, force: true, maxRetries: 3 }).catch(() => {}); }
}
