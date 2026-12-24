const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** The local calendar day of `date`, `YYYY-MM-DD`. */
export function localDay(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Midnight that starts, or the last millisecond that ends, the local day
 * `YYYY-MM-DD`, as an ISO date-time. Null for anything else.
 */
export function localDayBound(value: string, edge: 'start' | 'end'): string | null {
  const match = DAY_PATTERN.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  const date = edge === 'start'
    ? new Date(year, month, day)
    : new Date(new Date(year, month, day + 1).getTime() - 1);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * A time as `YYYY-MM-DD HH:mm`, or `YYYY-MM-DD HH:mm:ss` with `seconds`, in the
 * viewer's time zone, the same in every browser language. A value that is not
 * a date comes back as text.
 */
export function formatDateTime(value: string | number, options: { seconds?: boolean } = {}): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const clock = options.seconds ? `${time}:${pad(date.getSeconds())}` : time;
  return `${localDay(date)} ${clock}`;
}
