/**
 * Integration tests for indexer module
 *
 * Tests semantic search indexing with isolated temp directories
 *
 * NOTE: These tests require the @huggingface/transformers embeddings to work,
 * which no longer require a sharp postinstall build step.
 * these tests will be skipped.
 */

import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createTestContext,
  setupMinimalState,
  addJournalEntry,
  addEntityFile,
  type TestContext,
} from './helpers';
import { join } from 'path';
import { tmpdir } from 'os';
import { writeFileSync, mkdtempSync, rmSync, mkdirSync, utimesSync } from 'fs';

// Check if embeddings are available by trying to load the pipeline
let embeddingsAvailable = false;
try {
  // Quick check - just see if transformers loads
  await import('@huggingface/transformers');
  embeddingsAvailable = true;
} catch {
  console.warn('[Test] Embeddings not available - skipping indexer tests');
}

// Only import indexer if embeddings work
const indexer = embeddingsAvailable ? await import('../src/indexer') : null;

describe.skipIf(!embeddingsAvailable)('indexer', () => {
  let ctx: TestContext;

  beforeEach(() => {
    ctx = createTestContext();
    setupMinimalState(ctx);
  });

  afterEach(() => {
    ctx.cleanup();
  });

  describe('indexJournalEntry', () => {
    test('indexes a single journal entry', { timeout: 30000 }, async () => {
      const entry = {
        timestamp: new Date().toISOString(),
        topic: 'test-topic',
        content: 'This is a test journal entry about integration testing',
      };

      await indexer!.indexJournalEntry(entry);

      const stats = await indexer!.getIndexStats();
      expect(stats.itemCount).toBe(1);
    });

    test('indexed entries are searchable', async () => {
      const entry = {
        timestamp: new Date().toISOString(),
        topic: 'cooking',
        content: 'Made a delicious pasta carbonara with fresh eggs',
      };

      await indexer!.indexJournalEntry(entry);

      // Search for related content
      const results = await indexer!.searchMemory('italian food pasta', { limit: 5 });
      expect(results.length).toBeGreaterThan(0);
      expect(results[0].content).toContain('carbonara');
    });
  });

  describe('rebuildIndex', () => {
    test('indexes journal files from disk', async () => {
      // Add some journal entries to disk
      addJournalEntry(ctx, 'topic1', 'First journal entry about TypeScript');
      addJournalEntry(ctx, 'topic2', 'Second journal entry about React');
      addJournalEntry(ctx, 'topic3', 'Third journal entry about testing');

      const result = await indexer!.rebuildIndex();
      expect(result.itemCount).toBeGreaterThanOrEqual(3);
    });

    test('indexes entity files', async () => {
      // Add entity files
      addEntityFile(
        ctx,
        'people',
        'alice',
        `# Alice

## About

Software engineer at Acme Corp.

## Notes

Works on frontend development.
`,
      );

      addEntityFile(
        ctx,
        'projects',
        'widget',
        `# Widget Project

## Description

A widget for managing widgets.

## Status

In progress.
`,
      );

      const result = await indexer!.rebuildIndex();
      // Should have entity sections (2+ per file due to section splitting)
      expect(result.itemCount).toBeGreaterThanOrEqual(4);
    });

    test('entity files are searchable after rebuild', async () => {
      addEntityFile(
        ctx,
        'people',
        'bob',
        `# Bob

## About

Backend developer specializing in Rust and Go.

## Notes

Loves systems programming and performance optimization.
`,
      );

      await indexer!.rebuildIndex();

      const results = await indexer!.searchMemory('systems programming rust', {
        limit: 5,
      });
      expect(results.length).toBeGreaterThan(0);
      expect(results[0].type).toBe('person');
    });
  });

  describe('searchMemory', () => {
    test('filters by type', async () => {
      addJournalEntry(ctx, 'work', 'Fixed a bug in the authentication system');
      addEntityFile(ctx, 'projects', 'auth', '# Auth\n\n## Description\n\nAuthentication service.');

      await indexer!.rebuildIndex();

      const journalOnly = await indexer!.searchMemory('authentication', {
        type: 'journal',
        limit: 5,
      });

      const projectOnly = await indexer!.searchMemory('authentication', {
        type: 'project',
        limit: 5,
      });

      // Results should be filtered by type
      for (const result of journalOnly) {
        expect(result.type).toBe('journal');
      }
      for (const result of projectOnly) {
        expect(result.type).toBe('project');
      }
    });

    test('filters by since date', async () => {
      const oldDate = new Date('2024-01-01');
      const newDate = new Date('2025-06-01');

      addJournalEntry(ctx, 'old', 'Old entry from last year', oldDate);
      addJournalEntry(ctx, 'new', 'New entry from this year', newDate);

      await indexer!.rebuildIndex();

      const results = await indexer!.searchMemory('entry', {
        since: '2025-01-01',
        limit: 10,
      });

      // Should only get the new entry
      for (const result of results) {
        if (result.timestamp) {
          expect(result.timestamp >= '2025-01-01').toBe(true);
        }
      }
    });

    test('returns empty array for empty index', async () => {
      const results = await indexer!.searchMemory('anything', { limit: 5 });
      expect(results).toEqual([]);
    });
  });

  describe('indexEntityFile', () => {
    test('indexes a single entity file', async () => {
      const filePath = join(ctx.entitiesDir, 'people', 'charlie.md');
      addEntityFile(
        ctx,
        'people',
        'charlie',
        `# Charlie

## Role

DevOps engineer.

## Skills

Kubernetes, Docker, CI/CD pipelines.
`,
      );

      await indexer!.indexEntityFile(filePath);

      const stats = await indexer!.getIndexStats();
      expect(stats.itemCount).toBeGreaterThan(0);

      const results = await indexer!.searchMemory('kubernetes docker', { limit: 5 });
      expect(results.length).toBeGreaterThan(0);
    });

    test('indexes a project file (projects branch)', async () => {
      const filePath = join(ctx.entitiesDir, 'projects', 'proj.md');
      addEntityFile(ctx, 'projects', 'proj', '# Proj\n\n## Goal\n\nship it');
      await indexer!.indexEntityFile(filePath);
      const results = await indexer!.searchMemory('ship goal', { limit: 5, type: 'project' });
      expect(results.length).toBeGreaterThan(0);
    });

    test('rejects a file outside the memory folders', async () => {
      await expect(indexer!.indexEntityFile(join(ctx.root, 'loose', 'x.md'))).rejects.toThrow(
        'Not a person, project or topic file',
      );
    });

    test('removes the entries of a deleted section and a deleted file', async () => {
      const filePath = join(ctx.entitiesDir, 'projects', 'shop.md');
      addEntityFile(ctx, 'projects', 'shop', '## Keep\n\nstays\n\n## Drop\n\ngoes away');
      addEntityFile(ctx, 'projects', 'other', '## Other\n\nuntouched');
      await indexer!.rebuildIndex();
      const sections = async () =>
        (await indexer!.searchMemory('shop', { limit: 10 })).map((r) => r.section).sort();
      expect(await sections()).toEqual(['Drop', 'Keep', 'Other']);

      writeFileSync(filePath, '## Keep\n\nstays');
      await indexer!.indexEntityFile(filePath);
      expect(await sections()).toEqual(['Keep', 'Other']);

      rmSync(filePath);
      await indexer!.indexEntityFile(filePath);
      expect(await sections()).toEqual(['Other']);
    });

    test('indexes only sections with content, skipping empty ones', async () => {
      const filePath = join(ctx.entitiesDir, 'people', 'sparse.md');
      // A heading with no body, plus a real section: the empty one is skipped.
      addEntityFile(ctx, 'people', 'sparse', '## Empty\n\n## Real\n\nactual content here');
      await indexer!.indexEntityFile(filePath);
      const results = await indexer!.searchMemory('actual content', { limit: 5 });
      expect(results.some((r) => r.section === 'Real')).toBe(true);
    });
  });

  describe('indexItems / getIndex edge cases', () => {
    test('indexItems is a no-op for an empty list', async () => {
      await indexer!.indexItems([]);
      const stats = await indexer!.getIndexStats();
      expect(stats.itemCount).toBe(0);
    });

    test('getIndex rebuilds against a new root when the path changes', async () => {
      addJournalEntry(ctx, 'one', 'first root entry');
      await indexer!.rebuildIndex();
      expect((await indexer!.getIndexStats()).itemCount).toBeGreaterThan(0);

      // Switching MACRODATA_ROOT invalidates the cached index instance.
      const ctx2 = createTestContext('macrodata-idx2-');
      setupMinimalState(ctx2);
      expect((await indexer!.getIndexStats()).itemCount).toBe(0);
      ctx2.cleanup();
      process.env.MACRODATA_ROOT = ctx.root;
    });
  });

  describe('rebuildIndex parsing edge cases', () => {
    test('skips malformed journal lines and still indexes valid ones', async () => {
      const file = join(ctx.journalDir, '2025-01-01.jsonl');
      const valid = JSON.stringify({
        timestamp: '2025-01-01T00:00:00Z',
        topic: 'ok',
        content: 'valid entry',
      });
      writeFileSync(file, `${valid}\n{ not json\n\n`);
      const result = await indexer!.rebuildIndex();
      expect(result.itemCount).toBe(1);
    });

    test('indexes a preamble before the first heading', async () => {
      addEntityFile(
        ctx,
        'people',
        'pre',
        'Intro paragraph before any heading.\n\n## Later\n\nmore',
      );
      const result = await indexer!.rebuildIndex();
      expect(result.itemCount).toBeGreaterThanOrEqual(2);
      const results = await indexer!.searchMemory('intro paragraph', { limit: 5 });
      expect(results.some((r) => r.section === 'preamble')).toBe(true);
    });

    test('returns nothing from a journal directory that does not exist', async () => {
      // Fresh root with no journal dir at all.
      const bare = createTestContext('macrodata-idx-bare-');
      const result = await indexer!.rebuildIndex();
      expect(result.itemCount).toBe(0);
      bare.cleanup();
      process.env.MACRODATA_ROOT = ctx.root;
    });
  });

  describe('preloadModel + index bootstrapping', () => {
    test('preloadModel resolves', async () => {
      await expect(indexer!.preloadModel()).resolves.toBeUndefined();
    }, 60000);

    test('getIndex creates the index dir when it is missing', async () => {
      // A root whose .index directory does not exist yet.
      const raw = mkdtempSync(join(tmpdir(), 'macrodata-noidx-'));
      const prev = process.env.MACRODATA_ROOT;
      process.env.MACRODATA_ROOT = raw;
      await indexer!.indexItems([
        {
          id: 'solo',
          type: 'journal',
          content: 'a lonely item with no section or timestamp',
          source: 'test',
        },
      ]);
      expect((await indexer!.getIndexStats()).itemCount).toBe(1);
      rmSync(raw, { recursive: true, force: true });
      process.env.MACRODATA_ROOT = prev;
    }, 30000);

    test('indexItems handles items without section or timestamp', async () => {
      await indexer!.indexItems([
        { id: 'a', type: 'project', content: 'no extras here', source: 's' },
      ]);
      expect((await indexer!.getIndexStats()).itemCount).toBe(1);
    });
  });

  describe('parse functions with absent directories and empty sections', () => {
    function bareRoot(): { root: string; restore: () => void } {
      const root = mkdtempSync(join(tmpdir(), 'macrodata-empty-'));
      mkdirSync(join(root, '.index'), { recursive: true });
      const prev = process.env.MACRODATA_ROOT;
      process.env.MACRODATA_ROOT = root;
      return {
        root,
        restore: () => {
          rmSync(root, { recursive: true, force: true });
          process.env.MACRODATA_ROOT = prev;
        },
      };
    }

    test('rebuild is empty when journal and entity dirs are all absent', async () => {
      const b = bareRoot();
      const result = await indexer!.rebuildIndex();
      expect(result.itemCount).toBe(0);
      b.restore();
    });

    test('reuses an existing on-disk index instead of recreating it', async () => {
      const b = bareRoot();
      // First build creates the index on disk.
      mkdirSync(join(b.root, 'journal'), { recursive: true });
      writeFileSync(
        join(b.root, 'journal', '2025-02-02.jsonl'),
        JSON.stringify({ timestamp: '2025-02-02T00:00:00Z', topic: 't', content: 'first' }) + '\n',
      );
      await indexer!.rebuildIndex();

      // Switch away and back so the cached instance is dropped but the index
      // files already exist → getIndex must NOT recreate the index.
      const other = createTestContext('macrodata-idx-flip-');
      await indexer!.getIndexStats();
      other.cleanup();
      process.env.MACRODATA_ROOT = b.root;
      const stats = await indexer!.getIndexStats();
      expect(stats.itemCount).toBeGreaterThan(0);
      b.restore();
    });

    test('indexes an entity that starts with a heading (no preamble) and skips empty sections', async () => {
      const b = bareRoot();
      mkdirSync(join(b.root, 'entities', 'people'), { recursive: true });
      writeFileSync(
        join(b.root, 'entities', 'people', 'head.md'),
        '## Empty\n\n## Filled\n\nreal words here',
      );
      const result = await indexer!.rebuildIndex();
      expect(result.itemCount).toBe(1);
      b.restore();
    });
  });

  describe('indexItems with section metadata', () => {
    test('stores the section field on the indexed item', async () => {
      await indexer!.indexItems([
        {
          id: 'sec',
          type: 'project',
          content: 'content that mentions kubernetes clusters',
          source: 's',
          section: 'Infra',
          timestamp: '2025-03-03T00:00:00Z',
        },
      ]);
      const results = await indexer!.searchMemory('kubernetes clusters', { limit: 5 });
      expect(results[0].section).toBe('Infra');
    });
  });

  describe('searchMemory since-filter with undated results', () => {
    test('keeps results that have no timestamp when filtering by since', async () => {
      addEntityFile(ctx, 'people', 'dan', '# Dan\n\n## Bio\n\ntimeless profile of dan');
      await indexer!.rebuildIndex();
      const results = await indexer!.searchMemory('timeless profile', {
        since: '2025-01-01',
        limit: 5,
      });
      // Entity results carry no timestamp, so the since filter must keep them.
      expect(results.length).toBeGreaterThan(0);
    });
  });

  describe('topics', () => {
    const writeTopic = (dir: string, name: string, body: string) => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${name}.md`), body);
    };

    test('finds topics in entities/topics and in the older topics folder', async () => {
      writeTopic(join(ctx.entitiesDir, 'topics'), 'rust', '## Rust\n\nsystems language');
      writeTopic(join(ctx.root, 'topics'), 'rust', 'older notes on the borrow checker');
      await indexer!.rebuildIndex();
      const results = await indexer!.searchMemory('rust', { type: 'topic' });
      expect(results.map((r) => r.source).sort()).toEqual([
        'entities/topics/rust.md',
        'topics/rust.md',
      ]);
    });

    test('a type filter finds a topic that ranks below many journal entries', async () => {
      for (let i = 0; i < 12; i++) {
        addJournalEntry(
          ctx,
          'sourdough',
          `sourdough bread baking note ${i}`,
          new Date(2025, 0, i + 1),
        );
      }
      writeTopic(join(ctx.entitiesDir, 'topics'), 'tax', 'income tax filing deadlines');
      await indexer!.rebuildIndex();
      const results = await indexer!.searchMemory('sourdough bread', { type: 'topic', limit: 1 });
      expect(results.map((r) => r.source)).toEqual(['entities/topics/tax.md']);
    });
  });

  describe('exact words', () => {
    test('finds the entry that holds an exact name', async () => {
      const day = (i: number) => new Date(2025, 0, i + 1);
      for (let i = 0; i < 12; i++) {
        addJournalEntry(ctx, 'git', `which commit changed the build, note ${i}`, day(i));
      }
      addJournalEntry(ctx, 'garden', 'tomatoes planted, see 8626b1f', day(20));
      await indexer!.rebuildIndex();
      const [first] = await indexer!.searchMemory('which commit is 8626b1f', { limit: 1 });
      expect(first.content).toContain('tomatoes');
    });

    test('puts the newer of two near-equal entries first', async () => {
      addJournalEntry(ctx, 'api', 'staging port is 8443', new Date(2024, 0, 1));
      addJournalEntry(ctx, 'api', 'staging port is 9000', new Date());
      await indexer!.rebuildIndex();
      const [first] = await indexer!.searchMemory('staging port');
      expect(first.content).toContain('9000');
    });

    test('shows the same text once', async () => {
      addJournalEntry(ctx, 'git', 'released the parser', new Date(2025, 0, 1));
      addJournalEntry(ctx, 'git', 'released the parser', new Date(2025, 0, 2));
      await indexer!.rebuildIndex();
      expect(await indexer!.searchMemory('parser')).toHaveLength(1);
    });
  });

  describe('findOverlaps', () => {
    const port = (n: number) => `## Port\n\nThe staging API server listens on port ${n}.`;

    beforeEach(async () => {
      addEntityFile(ctx, 'projects', 'api', `intro\n\n${port(8443)}`);
      addEntityFile(ctx, 'projects', 'web', `intro\n\n${port(9000)}`);
      addEntityFile(ctx, 'people', 'sam', '## Food\n\nSam likes ripe mangoes.');
      addJournalEntry(ctx, 'api', 'The staging API server listens on port 8443.', new Date());
      await indexer!.rebuildIndex();
    });

    test('pairs sections that say nearly the same, not journal entries or intros', async () => {
      const overlaps = await indexer!.findOverlaps();
      expect(overlaps).toHaveLength(1);
      expect(overlaps[0].sections.map((s) => [s.source, s.section])).toEqual([
        ['projects/api.md', 'Port'],
        ['projects/web.md', 'Port'],
      ]);
      expect(overlaps[0].sections[1].content).toContain('9000');
      expect(overlaps[0].similarity).toBeGreaterThan(0.75);
      expect(await indexer!.findOverlaps({ limit: 0 })).toEqual([]);
    });

    test('lists the most similar pair first', async () => {
      addEntityFile(ctx, 'projects', 'zoo', `intro\n\n${port(9000)}`);
      await indexer!.rebuildIndex();
      const overlaps = await indexer!.findOverlaps();
      expect(overlaps).toHaveLength(3);
      expect(overlaps[0].sections.map((s) => s.source)).toEqual([
        'projects/web.md',
        'projects/zoo.md',
      ]);
    });

    test('since keeps only pairs with a file changed after that date', async () => {
      const file = (name: string) => join(ctx.entitiesDir, 'projects', `${name}.md`);
      const old = new Date('2025-01-01');
      utimesSync(file('api'), old, old);
      utimesSync(file('web'), old, old);
      expect(await indexer!.findOverlaps({ since: '2025-06-01' })).toEqual([]);
      utimesSync(file('web'), new Date('2025-07-01'), new Date('2025-07-01'));
      expect(await indexer!.findOverlaps({ since: '2025-06-01' })).toHaveLength(1);
      rmSync(file('web'));
      expect(await indexer!.findOverlaps({ since: '2025-06-01' })).toEqual([]);
    });
  });

  describe('matching the index to the files', () => {
    const entry = (content: string, timestamp?: string) => ({ topic: 't', content, timestamp });
    const writeJournal = (...entries: object[]) =>
      writeFileSync(
        join(ctx.journalDir, '2025-05-05.jsonl'),
        entries.map((e) => JSON.stringify(e)).join('\n') + '\n',
      );

    test.each(['rebuildIndex', 'syncIndex'] as const)(
      '%s drops entries whose file is gone',
      async (method) => {
        addEntityFile(ctx, 'people', 'gone', 'left the team');
        await indexer!.rebuildIndex();
        rmSync(join(ctx.entitiesDir, 'people', 'gone.md'));
        expect(await indexer![method]()).toEqual({ itemCount: 0 });
        expect(await indexer!.getIndexStats()).toEqual({ itemCount: 0 });
      },
    );

    test('a journal entry indexed when logged is not stored twice by a rebuild', async () => {
      const logged = { topic: 't', content: 'once', timestamp: '2025-05-05T00:00:00.000Z' };
      await indexer!.indexJournalEntry(logged);
      writeJournal(logged);
      await indexer!.rebuildIndex();
      expect(await indexer!.getIndexStats()).toEqual({ itemCount: 1 });
    });

    test('keeps journal entries that share a timestamp or have none', async () => {
      const time = '2025-05-05T00:00:00.000Z';
      writeJournal(entry('a', time), entry('b', time), entry('c'), entry('d'));
      await indexer!.syncIndex();
      await indexer!.syncIndex();
      expect(await indexer!.getIndexStats()).toEqual({ itemCount: 4 });
    });

    test('keeps an entry logged while the files were being read', async () => {
      await indexer!.indexJournalEntry({
        topic: 't',
        content: 'from another process',
        timestamp: '2999-01-01T00:00:00.000Z',
      });
      await indexer!.syncIndex();
      expect(await indexer!.getIndexStats()).toEqual({ itemCount: 1 });
    });

    test('keeps every entry when several are logged at once', async () => {
      await Promise.all(
        [1, 2, 3, 4].map((n) =>
          indexer!.indexJournalEntry({
            topic: 't',
            content: `entry ${n}`,
            timestamp: `2025-05-05T00:00:0${n}.000Z`,
          }),
        ),
      );
      expect(await indexer!.getIndexStats()).toEqual({ itemCount: 4 });
    });
  });
});
