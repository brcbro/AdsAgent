/** The name entered in this browser. First used for approvals, hence the key. */
export const NAME_KEY = "reviewerName";

export function storedName(): string {
  try { return localStorage.getItem(NAME_KEY) ?? ""; } catch { return ""; }
}

/** Sent with every request so the server can record who did it. Encoded, because header values can't hold "ü". */
export function nameHeader(): Record<string, string> {
  const name = storedName();
  return name ? { "X-Team-User": encodeURIComponent(name) } : {};
}
