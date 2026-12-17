/** One JSON line per event to stdout; never pass secrets in fields. */
export function logEvent(event: string, fields: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ at: new Date().toISOString(), level: "info", event, ...fields }));
}
