function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** The local calendar day of `date`, `YYYY-MM-DD`. */
export function localDay(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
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
