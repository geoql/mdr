/** Display formatters for the TUI. Pure, no host dependencies. */

const BARS = '▁▂▃▄▅▆▇█';

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** Rough token count (bytes ÷ 4), always marked approximate. */
export function approxTokens(bytes: number): string {
  const tokens = Math.ceil(bytes / 4);
  if (tokens < 1000) return `≈${tokens}`;
  if (tokens < 1_000_000) return `≈${(tokens / 1000).toFixed(1)}k`;
  return `≈${(tokens / 1_000_000).toFixed(1)}M`;
}

export function formatAge(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86_400)}d`;
}

export function sparkline(values: number[]): string {
  if (values.length === 0) return '';
  const min = Math.min(...values);
  const max = Math.max(...values);
  return values
    .map((v) => BARS[max === min ? 3 : Math.floor(((v - min) / (max - min)) * 7)])
    .join('');
}
