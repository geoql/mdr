import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { HistoryRecorder } from '../src/history-recorder.js';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

test('waits for 5 quiet seconds, but never longer than 60', () => {
  const take = vi.fn(() => undefined);
  const recorder = new HistoryRecorder(take, vi.fn());
  recorder.touch();
  vi.advanceTimersByTime(4_999);
  expect(take).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(take).toHaveBeenCalledTimes(1);

  for (let second = 0; second < 60; second++) {
    recorder.touch();
    vi.advanceTimersByTime(1_000);
  }
  expect(take).toHaveBeenCalledTimes(2);
});

test('reports a failure once, and again after it recovers', () => {
  const report = vi.fn();
  const results = ['broken', 'broken', undefined, 'broken'];
  const recorder = new HistoryRecorder(() => results.shift(), report);
  for (let i = 0; i < 4; i++) recorder.record('x');
  expect(report.mock.calls).toEqual([['Memory history: broken'], ['Memory history: broken']]);
});

test('stop cancels a pending snapshot', () => {
  const take = vi.fn(() => undefined);
  const recorder = new HistoryRecorder(take, vi.fn());
  recorder.touch();
  recorder.stop();
  vi.advanceTimersByTime(60_000);
  expect(take).not.toHaveBeenCalled();
});
