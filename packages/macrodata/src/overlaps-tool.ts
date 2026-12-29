/** The overlap tool, shared by the MCP server and the OpenCode plugin. */

import { findOverlaps } from './indexer.js';

const MAX_SECTION_CHARS = 600;

export const OVERLAPS_DESCRIPTION =
  'List pairs of sections in people, project and topic files that say nearly the same, most similar first. Use it to find repeated facts, and facts that disagree. Read both files before changing either.';

export async function overlapsTool(args: { since?: string; limit?: number }): Promise<string> {
  try {
    const overlaps = (await findOverlaps(args)).map(({ similarity, sections }) => ({
      similarity: Math.round(similarity * 100) / 100,
      sections: sections.map((s) => ({ ...s, content: s.content.slice(0, MAX_SECTION_CHARS) })),
    }));
    return JSON.stringify({ success: true, overlaps });
  } catch (err) {
    return JSON.stringify({ success: false, error: (err as Error).message });
  }
}
