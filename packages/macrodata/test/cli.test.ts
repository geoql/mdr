/**
 * Tests for the `mdr` command, including the built binary as an MCP client
 * starts it.
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { mkdtempSync, rmSync, symlinkSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { runCli, USAGE } from '~/cli';

const { connect, runDaemon, indexConversations } = vi.hoisted(() => ({
  connect: vi.fn(),
  runDaemon: vi.fn(),
  indexConversations: vi.fn(async () => 3),
}));
vi.mock('../src/index.js', () => ({ main: connect }));
vi.mock('../src/daemon.js', () => ({ runDaemon }));
vi.mock('../bin/index-conversations.js', () => ({ main: indexConversations }));

afterEach(() => vi.restoreAllMocks());

describe('runCli', () => {
  test('mcp starts the memory server', async () => {
    expect(await runCli(['mcp'])).toBe(0);
    expect(connect).toHaveBeenCalledTimes(1);
  });

  test('daemon starts the daemon', async () => {
    expect(await runCli(['daemon'])).toBe(0);
    expect(runDaemon).toHaveBeenCalledTimes(1);
  });

  test('index-conversations returns the exit code of the indexer', async () => {
    expect(await runCli(['index-conversations'])).toBe(3);
  });

  test.each([[[]], [['--help']], [['-h']]])('%j prints the usage', async (args) => {
    const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    expect(await runCli(args)).toBe(0);
    expect(out).toHaveBeenCalledWith(USAGE);
  });

  test('an unknown command fails and names it', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(await runCli(['nope'])).toBe(1);
    expect(String(err.mock.calls[0][0])).toContain('Unknown command: nope');
  });
});

describe('built mdr binary', () => {
  test('serves memory over stdio through a symlink, as npx runs it', async () => {
    const root = mkdtempSync(join(tmpdir(), 'macrodata-cli-'));
    const link = join(root, 'mdr');
    symlinkSync(fileURLToPath(new URL('../dist/bin/mdr.js', import.meta.url)), link);
    const errors: Error[] = [];
    const client = new Client({ name: 'test', version: '1.0.0' });
    client.onerror = (error) => errors.push(error);
    try {
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [link, 'mcp'],
          env: { MACRODATA_ROOT: root },
        }),
      );
      await client.callTool({ name: 'log_journal', arguments: { topic: 'cli', content: 'hello' } });
      const found = await client.callTool({ name: 'search_memory', arguments: { query: 'hello' } });
      expect(JSON.stringify(found)).toContain('[cli] hello');
      // Anything but MCP messages on stdout reaches the client as an error.
      expect(errors).toEqual([]);
    } finally {
      await client.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
