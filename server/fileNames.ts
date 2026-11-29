import crypto from 'node:crypto';

// Nomi dei file serviti da /generated: con una parte casuale, così non si indovinano da luogo e ora (B4).

/** Byte casuali del suffisso (24 caratteri esadecimali). */
export const FILE_SUFFIX_BYTES = 12;

/** Suffisso casuale crittografico, in esadecimale. */
export function randomFileSuffix(): string {
  return crypto.randomBytes(FILE_SUFFIX_BYTES).toString('hex');
}

/** `<base>_<suffisso casuale>` (senza estensione). */
export function withRandomSuffix(base: string): string {
  return `${base}_${randomFileSuffix()}`;
}
