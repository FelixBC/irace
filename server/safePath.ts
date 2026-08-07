/**
 * Restrict OAuth `state` (and similar redirect-target params) to a same-origin
 * path so the OAuth callback can't be turned into an open redirect or used to
 * leak the exchange token to an attacker-controlled origin.
 *
 * Accepted: paths starting with a single `/`, no protocol, no host, no `//`,
 * no backslashes, no whitespace, length <= 256.
 */
export function sanitizeReturnPath(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  let candidate: string;
  try {
    candidate = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (candidate.length === 0 || candidate.length > 256) return null;
  if (!candidate.startsWith('/')) return null;
  if (candidate.startsWith('//') || candidate.startsWith('/\\')) return null;
  if (/[\\\s]/.test(candidate)) return null;
  /* No protocol or authority component allowed */
  if (/^\/+[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) return null;
  return candidate;
}
