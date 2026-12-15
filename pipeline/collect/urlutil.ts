// URL helpers: keep credentials out of logs, manifests and resume keys.

const SECRET_PARAM = /^(key|api[-_]?key|apikey|token|access[-_]?token|auth|authorization|password|passwd|pwd|secret|client[-_]?secret|sig|signature)$/i;

/** The URL with any user:password@ and credential-like query parameters removed. */
export function redactUrl(raw: string): string {
  try {
    const u = new URL(raw);
    u.username = "";
    u.password = "";
    for (const k of [...new Set([...u.searchParams.keys()])]) if (SECRET_PARAM.test(k)) u.searchParams.delete(k);
    return u.href;
  } catch {
    return "(unparsable URL)";
  }
}
