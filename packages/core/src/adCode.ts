/*
 * The short code that ties an ad on Meta back to the video it shows. It is part of the approved file's name, so it
 * survives the upload; an ad named after the file (or whose uploaded video keeps its name) is recognised by it.
 * Pure: no imports, the browser uses it too.
 */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // no I, L, O, U: nothing to misread

/** "AF" + six characters, always the same for a project id. */
export function adCode(projectId: string): string {
  let h = 2166136261;
  for (let i = 0; i < projectId.length; i++) { h ^= projectId.charCodeAt(i); h = Math.imul(h, 16777619); }
  // FNV leaves similar ids ("…_hb", "…_hc") close together; mix so their codes look nothing alike.
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  let n = h >>> 0;
  let out = "";
  for (let i = 0; i < 6; i++) { out = ALPHABET[n & 31] + out; n >>>= 5; }
  return `AF${out}`;
}

/** Every ad code in a name, upper-cased. */
export function adCodesIn(name: string): string[] {
  return [...name.toUpperCase().matchAll(/(?<![A-Z0-9])AF[0-9A-HJKMNP-TV-Z]{6}(?![A-Z0-9])/g)].map((m) => m[0]);
}
