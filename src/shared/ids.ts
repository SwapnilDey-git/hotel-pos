const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Short readable id ("S-7K2M9QX4"): unique enough for a single desk, easy to read in Excel. */
export function newId(prefix: string): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length] ?? '0';
  return `${prefix}-${out}`;
}
