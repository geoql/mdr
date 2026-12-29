/**
 * Claude Code installs the plugin from git: no dist/ and no node_modules/.
 * These tests run it from such a copy, with a stand-in for npx.
 */

import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { spawnSync } from 'child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';

const PACKAGE = fileURLToPath(new URL('..', import.meta.url));
const { version } = JSON.parse(readFileSync(join(PACKAGE, 'package.json'), 'utf-8'));

describe('plugin copy without a build', () => {
  let root: string;
  let plugin: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'macrodata-claude-'));
    plugin = join(root, 'plugin');
    mkdirSync(join(root, 'path'), { recursive: true });
    for (const part of ['bin', '.claude-plugin', 'package.json']) {
      cpSync(join(PACKAGE, part), join(plugin, part), { recursive: true });
    }
    writeFileSync(
      join(root, 'mdr.js'),
      'console.log("ran", process.argv.slice(2).join(" ")); process.exitCode = 4;',
    );
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function fakeNpx(script: string) {
    const npx = join(root, 'path', 'npx');
    writeFileSync(npx, `#!/bin/bash\n${script}\n`);
    chmodSync(npx, 0o755);
  }

  function run(command: string, args: string[]) {
    return spawnSync(command, args, {
      encoding: 'utf-8',
      env: { ...process.env, PATH: `${join(root, 'path')}:${process.env.PATH}` },
    });
  }

  test('every command it starts exists in the copy', () => {
    const manifest = readFileSync(join(plugin, '.claude-plugin', 'plugin.json'), 'utf-8');
    const files = [...manifest.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([^\s"]+)/g)].map((m) => m[1]);
    expect(files).toContain('bin/mdr.sh');
    for (const file of files) expect(() => readFileSync(join(plugin, file))).not.toThrow();
  });

  test('runs the npm package at the version of the plugin', () => {
    fakeNpx(`echo "$@" > "${root}/npx-args"; echo "npm notice"; echo "${root}/mdr.js"`);
    const result = run(join(plugin, 'bin', 'mdr.sh'), ['mcp', '--flag']);
    expect(result.stdout).toBe('ran mcp --flag\n');
    expect(result.status).toBe(4);
    expect(readFileSync(join(root, 'npx-args'), 'utf-8')).toContain(`-p @geoql/mdr@${version} `);
  });

  test('asks npm when its saved version list is older than the plugin', () => {
    fakeNpx(`[[ "$*" == *--prefer-offline* ]] && exit 1; echo "${root}/mdr.js"`);
    const result = run(join(plugin, 'bin', 'mdr.sh'), ['mcp']);
    expect(result.stdout).toBe('ran mcp\n');
  });

  test('says so when the package cannot be downloaded', () => {
    fakeNpx('exit 1');
    const result = run(join(plugin, 'bin', 'mdr.sh'), ['mcp']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`could not download @geoql/mdr@${version}`);
  });
});
