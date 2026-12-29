/**
 * Loading the local model: it is kept outside the package folder, so an update
 * does not download it again, and a dropped connection is retried.
 */

import { homedir } from 'os';
import { join } from 'path';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const { pipeline, sleep } = vi.hoisted(() => ({ pipeline: vi.fn(), sleep: vi.fn() }));
vi.mock('@huggingface/transformers', () => ({ pipeline }));
vi.mock('timers/promises', () => ({ setTimeout: sleep }));

const { embed, resetLocalPipelineForTests } = await import('../src/embeddings');

const model = async () => ({ dims: [1, 384], data: new Float32Array(384).fill(0.5) });

beforeEach(() => {
  resetLocalPipelineForTests();
  pipeline.mockReset();
  sleep.mockReset();
});

describe('local model loading', () => {
  test('keeps the model in the user cache folder', async () => {
    pipeline.mockResolvedValue(model);
    await embed('anything');
    expect(pipeline.mock.calls[0][2]).toMatchObject({
      cache_dir: join(homedir(), '.cache', 'macrodata', 'models'),
    });
  });

  test('tries again after a dropped connection', async () => {
    pipeline.mockRejectedValueOnce(new TypeError('fetch failed')).mockResolvedValue(model);
    await expect(embed('anything')).resolves.toHaveLength(384);
    expect(pipeline).toHaveBeenCalledTimes(2);
  });

  test('gives up after three attempts, and a later call starts over', async () => {
    pipeline.mockRejectedValue(new TypeError('fetch failed'));
    await expect(embed('anything')).rejects.toThrow('fetch failed');
    expect(pipeline).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([1000, 3000]);

    pipeline.mockResolvedValue(model);
    await expect(embed('anything')).resolves.toHaveLength(384);
  });
});
