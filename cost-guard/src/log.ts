export type Severity = 'INFO' | 'WARNING' | 'ERROR';

export type Log = (severity: Severity, message: string, fields?: Record<string, unknown>) => void;

/** One JSON line per entry. Cloud Logging reads `severity` and `message` from it. */
export function jsonLog(severity: Severity, message: string, fields?: Record<string, unknown>): void {
  console.log(JSON.stringify({ severity, message, ...fields }));
}
