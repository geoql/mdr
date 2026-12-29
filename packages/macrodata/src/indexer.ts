/**
 * Memory Indexer
 *
 * Manages the vector index for semantic search over the journal and the
 * people, project and topic files. Shared by both hosts and the daemon.
 *
 * The index is opened fresh for every operation: the daemon and each agent
 * session write to it from separate processes, so a cached copy would bring
 * back entries another process already removed.
 */

import { LocalFileStorage, LocalIndex } from 'vectra';
import { basename, dirname, join } from 'path';
import { existsSync, readFileSync, readdirSync, statSync } from 'fs';
import { rename } from 'fs/promises';
import { embedBatch, embedQuery, preloadModel as preloadEmbeddings } from './embeddings.js';
import { keywordScores } from './keywords.js';
import { getEntitiesDir, getIndexDir, getJournalDir, getTopicsDir } from './config.js';

// Item types for filtering
export type MemoryItemType = 'journal' | 'person' | 'project' | 'topic';

export interface MemoryItem {
  id: string;
  type: MemoryItemType;
  content: string;
  source: string;
  section?: string;
  timestamp?: string;
}

export interface SearchResult {
  content: string;
  source: string;
  section?: string;
  timestamp?: string;
  type: MemoryItemType;
  score: number;
}

interface MemoryFolder {
  type: MemoryItemType;
  /** Prefix of the `source` shown in search results. */
  source: string;
  dir: () => string;
}

const MEMORY_FOLDERS: readonly MemoryFolder[] = [
  { type: 'person', source: 'people', dir: () => join(getEntitiesDir(), 'people') },
  { type: 'project', source: 'projects', dir: () => join(getEntitiesDir(), 'projects') },
  { type: 'topic', source: 'entities/topics', dir: () => join(getEntitiesDir(), 'topics') },
  // Where topics lived before they moved under entities/.
  { type: 'topic', source: 'topics', dir: getTopicsDir },
];

/** Replaces the index file in one step, so a reader never sees half a write. */
class AtomicFileStorage extends LocalFileStorage {
  override async upsertFile(filePath: string, content: Buffer | string): Promise<void> {
    const partial = `${filePath}.${process.pid}.tmp`;
    await super.upsertFile(partial, content);
    await rename(partial, filePath);
  }
}

async function openIndex(): Promise<LocalIndex> {
  const index = new LocalIndex(join(getIndexDir(), 'vectors'), undefined, new AtomicFileStorage());
  if (!(await index.isIndexCreated())) await index.createIndex();
  return index;
}

// Writes from this process run one at a time, so none is lost.
let lastWrite: Promise<unknown> = Promise.resolve();

function inWriteOrder<T>(write: () => Promise<T>): Promise<T> {
  const result = lastWrite.then(write);
  lastWrite = result.catch(() => undefined);
  return result;
}

function toMetadata(item: MemoryItem): Record<string, string> {
  return {
    type: item.type,
    content: item.content,
    source: item.source,
    ...(item.section && { section: item.section }),
    ...(item.timestamp && { timestamp: item.timestamp }),
  };
}

/**
 * Store `items` and remove every other entry that `isReplaced` matches.
 * Unchanged text keeps its vector unless `reembed` is set.
 */
function replaceItems(
  items: MemoryItem[],
  isReplaced: (metadata: Record<string, unknown>) => boolean,
  reembed = false,
): Promise<void> {
  return inWriteOrder(async () => {
    const vectors = new Map<unknown, number[]>();
    if (!reembed) {
      for (const stored of await (await openIndex()).listItems()) {
        vectors.set(stored.metadata.content, stored.vector);
      }
    }
    const newTexts = [...new Set(items.map((item) => item.content))].filter(
      (text) => !vectors.has(text),
    );
    if (newTexts.length > 0) {
      const embedded = await embedBatch(newTexts);
      newTexts.forEach((text, i) => vectors.set(text, embedded[i]));
    }

    // Open again: another process may have written while the text was embedded.
    const index = await openIndex();
    const replaced = (await index.listItems()).filter((stored) => isReplaced(stored.metadata));
    await index.beginUpdate();
    await index.deleteItems([...replaced, ...items].map((item) => item.id));
    for (const item of items) {
      await index.insertItem({
        id: item.id,
        vector: vectors.get(item.content) as number[],
        metadata: toMetadata(item),
      });
    }
    await index.endUpdate();
  });
}

/**
 * Add or update items
 */
export async function indexItems(items: MemoryItem[]): Promise<void> {
  if (items.length === 0) return;
  await replaceItems(items, () => false);
}

// Chosen by measuring on a real memory of 668 entries: an exact word has to
// outweigh a similar meaning, and age only decides between near-equal entries.
const KEYWORD_WEIGHT = 2;
const AGE_WEIGHT = 0.05;
const AGE_DAYS = 90;

/** 0 for a new entry, towards 1 as it ages. Files hold current facts, so they do not age. */
function age(timestamp: unknown): number {
  const written = Date.parse(String(timestamp));
  if (Number.isNaN(written)) return 0;
  return 1 - Math.exp(-Math.max(0, Date.now() - written) / (AGE_DAYS * 86_400_000));
}

/**
 * Search the index by meaning and by exact words
 */
export async function searchMemory(
  query: string,
  options: {
    limit?: number;
    type?: MemoryItemType;
    since?: string;
  } = {},
): Promise<SearchResult[]> {
  const { limit = 5, type, since } = options;
  const index = await openIndex();
  const itemCount = (await index.listItems()).length;
  if (itemCount === 0) return [];

  const similar = await index.queryItems(await embedQuery(query), query, itemCount);
  const keywords = keywordScores(
    query,
    similar.map(({ item }) => item.metadata.content as string),
  );

  const shown = new Set<string>();
  return similar
    .map(({ item, score }, i) => ({
      content: item.metadata.content as string,
      source: item.metadata.source as string,
      section: item.metadata.section as string | undefined,
      timestamp: item.metadata.timestamp as string | undefined,
      type: item.metadata.type as MemoryItemType,
      score:
        (score + KEYWORD_WEIGHT * keywords[i] - AGE_WEIGHT * age(item.metadata.timestamp)) /
        (1 + KEYWORD_WEIGHT),
    }))
    .filter((result) => !type || result.type === type)
    .filter((result) => !since || !result.timestamp || result.timestamp >= since)
    .sort((a, b) => b.score - a.score)
    .filter(({ content }) => !shown.has(content) && shown.add(content))
    .slice(0, limit);
}

export interface Overlap {
  similarity: number;
  sections: Array<{ source: string; section: string; content: string }>;
}

const OVERLAP_SIMILARITY = 0.75;

function changedSince(source: string, since: string): boolean {
  const folder = MEMORY_FOLDERS.find((f) => f.source === dirname(source)) as MemoryFolder;
  const file = join(folder.dir(), basename(source));
  return existsSync(file) && statSync(file).mtime >= new Date(since);
}

/**
 * Pairs of file sections that say nearly the same, most similar first. They
 * repeat a fact or disagree about it. Journal entries are a record of their
 * day, so they are left out. `since` keeps pairs with a file changed after it.
 */
export async function findOverlaps(
  options: { since?: string; limit?: number } = {},
): Promise<Overlap[]> {
  const { since, limit = 10 } = options;
  const sections = (await (await openIndex()).listItems()).filter(
    ({ metadata }) => metadata.type !== 'journal' && metadata.section !== 'preamble',
  );
  const isChanged = sections.map(
    ({ metadata }) => !since || changedSince(metadata.source as string, since),
  );

  const overlaps: Overlap[] = [];
  sections.forEach((a, i) => {
    for (let j = i + 1; j < sections.length; j++) {
      if (!isChanged[i] && !isChanged[j]) continue;
      const b = sections[j];
      const dot = a.vector.reduce((sum, x, k) => sum + x * b.vector[k], 0);
      const similarity = dot / (a.norm * b.norm);
      if (similarity < OVERLAP_SIMILARITY) continue;
      overlaps.push({
        similarity,
        sections: [a, b].map(({ metadata }) => ({
          source: metadata.source as string,
          section: metadata.section as string,
          content: metadata.content as string,
        })),
      });
    }
  });
  return overlaps.sort((a, b) => b.similarity - a.similarity).slice(0, limit);
}

function listFiles(dir: string, extension: string): string[] {
  return existsSync(dir) ? readdirSync(dir).filter((file) => file.endsWith(extension)) : [];
}

function parseJournal(): MemoryItem[] {
  const items: MemoryItem[] = [];
  const seen = new Set<string>();

  for (const file of listFiles(getJournalDir(), '.jsonl')) {
    const lines = readFileSync(join(getJournalDir(), file), 'utf-8').split('\n');
    lines.forEach((line, i) => {
      try {
        const entry = JSON.parse(line);
        // Same id as indexJournalEntry(), so an entry is never stored twice.
        const byTime = `journal-${entry.timestamp}`;
        const id = entry.timestamp && !seen.has(byTime) ? byTime : `journal-${file}-${i}`;
        seen.add(id);
        items.push({
          id,
          type: 'journal',
          content: `[${entry.topic}] ${entry.content}`,
          source: file,
          timestamp: entry.timestamp,
        });
      } catch {
        // Skip blank and malformed lines
      }
    });
  }

  return items;
}

/** One item per `##` section, plus the text before the first one. */
function parseMemoryFile(folder: MemoryFolder, file: string): MemoryItem[] {
  const source = `${folder.source}/${file}`;
  const [preamble, ...sections] = readFileSync(join(folder.dir(), file), 'utf-8').split(/^## /m);
  const items: MemoryItem[] = [];

  if (preamble.trim()) {
    items.push({
      id: `${source}#preamble`,
      type: folder.type,
      content: preamble.trim(),
      source,
      section: 'preamble',
    });
  }

  sections.forEach((text, i) => {
    const heading = text.split('\n')[0];
    const body = text.slice(heading.length).trim();
    if (!body) return;
    items.push({
      id: `${source}#${i + 1}`,
      type: folder.type,
      content: `## ${heading.trim()}\n\n${body}`,
      source,
      section: heading.trim(),
    });
  });

  return items;
}

async function indexAllFiles(reembed: boolean): Promise<{ itemCount: number }> {
  const startedAt = new Date().toISOString();
  const items = [
    ...parseJournal(),
    ...MEMORY_FOLDERS.flatMap((folder) =>
      listFiles(folder.dir(), '.md').flatMap((file) => parseMemoryFile(folder, file)),
    ),
  ];
  // Keep journal entries that another process logged after the files were read.
  const isNewer = ({ timestamp }: Record<string, unknown>) =>
    typeof timestamp === 'string' && timestamp >= startedAt;
  await replaceItems(items, (metadata) => !isNewer(metadata), reembed);
  return { itemCount: items.length };
}

/**
 * Rebuild the entire index from scratch
 */
export function rebuildIndex(): Promise<{ itemCount: number }> {
  return indexAllFiles(true);
}

/**
 * Match the index to the files on disk, embedding only text that is new.
 * Picks up edits and deletions made while the daemon was not running.
 */
export function syncIndex(): Promise<{ itemCount: number }> {
  return indexAllFiles(false);
}

/**
 * Index a single journal entry (for incremental updates)
 */
export async function indexJournalEntry(entry: {
  timestamp: string;
  topic: string;
  content: string;
}): Promise<void> {
  await indexItems([
    {
      id: `journal-${entry.timestamp}`,
      type: 'journal',
      content: `[${entry.topic}] ${entry.content}`,
      source: 'journal',
      timestamp: entry.timestamp,
    },
  ]);
}

/**
 * Get index stats
 */
export async function getIndexStats(): Promise<{ itemCount: number }> {
  return { itemCount: (await (await openIndex()).listItems()).length };
}

/**
 * Match the index to one person, project or topic file, which may be deleted.
 * Called by the daemon when files change.
 */
export async function indexEntityFile(filePath: string): Promise<void> {
  const folder = MEMORY_FOLDERS.find(({ dir }) => dir() === dirname(filePath));
  if (!folder) throw new Error(`Not a person, project or topic file: ${filePath}`);

  const file = basename(filePath);
  const items = existsSync(filePath) ? parseMemoryFile(folder, file) : [];
  await replaceItems(items, (metadata) => metadata.source === `${folder.source}/${file}`);
}

/**
 * Preload the embedding model (call during startup)
 */
export async function preloadModel(): Promise<void> {
  await preloadEmbeddings();
}
