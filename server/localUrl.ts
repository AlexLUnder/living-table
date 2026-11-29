const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/**
 * True solo se l'URL è valido e il suo hostname è esattamente localhost, 127.0.0.1 o ::1.
 * Non cerca sottostringhe: `http://host/localhost` o `http://localhost.evil.example` non sono locali.
 */
export function isLoopbackUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase());
}
