/**
 * Starts several built daemons at the same moment, as two agent sessions
 * opening together do. Only one may stay, or every reminder fires twice.
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { spawn, type ChildProcess } from 'child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';

const DAEMON = fileURLToPath(new URL('../dist/bin/macrodata-daemon.js', import.meta.url));
const STARTED_TOGETHER = 5;

describe('daemons started at the same moment', () => {
  let root: string;
  let daemons: ChildProcess[];

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'macrodata-single-'));
    daemons = [];
  });

  afterEach(async () => {
    await Promise.all(
      daemons
        .filter((daemon) => daemon.exitCode === null)
        .map((daemon) => {
          const exited = new Promise((resolve) => daemon.once('exit', resolve));
          daemon.kill('SIGKILL');
          return exited;
        }),
    );
    rmSync(root, { recursive: true, force: true });
  });

  test.each([
    ['no PID file', undefined],
    ['a PID file left by a dead daemon', '2147483646'],
  ])(
    'leave one running with %s',
    async (_name, leftoverPid) => {
      const pidFile = join(root, '.daemon.pid');
      const logFile = join(root, '.daemon.log');
      if (leftoverPid) writeFileSync(pidFile, leftoverPid);

      daemons = Array.from({ length: STARTED_TOGETHER }, () =>
        spawn(process.execPath, [DAEMON], {
          env: { PATH: process.env.PATH, HOME: root, MACRODATA_ROOT: root },
          stdio: 'ignore',
        }),
      );

      const alive = () => daemons.filter((daemon) => daemon.exitCode === null);
      await vi.waitFor(
        () => {
          const log = existsSync(logFile) ? readFileSync(logFile, 'utf-8') : '';
          const running = log.split('Daemon running').length - 1;
          expect(running + STARTED_TOGETHER - alive().length).toBe(STARTED_TOGETHER);
        },
        { timeout: 20_000, interval: 50 },
      );

      expect(alive()).toHaveLength(1);
      expect(readFileSync(pidFile, 'utf-8')).toBe(String(alive()[0].pid));
    },
    30_000,
  );
});
