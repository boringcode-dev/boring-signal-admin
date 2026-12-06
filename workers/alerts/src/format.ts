/** `Title (feed:42)` for a titled feed; the bare key when they match. */
export function formatSource(source: string, label: string): string {
  return label === source ? source : `${label} (${source})`;
}

export function formatDuration(ms: number): string {
  const hours = ms / (60 * 60 * 1000);
  return Number.isInteger(hours) ? `${hours}h` : `${hours.toFixed(1)}h`;
}

export function formatTimestamp(
  value: string | undefined,
  nowMs: number,
): string {
  if (!value) return "never";
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return value;
  const minutes = Math.max(0, Math.round((nowMs - parsed) / (60 * 1000)));
  if (minutes < 60) return `${value} (${minutes}m ago)`;
  return `${value} (${Math.round(minutes / 60)}h ago)`;
}
