import { createHash } from 'node:crypto';

/**
 * Identifies "the same request" for an idempotency key: a SHA-256 hash of the
 * method, the path and the body as canonical JSON. Key order and whitespace
 * don't change it, any changed value does. Only the hash is stored, never the
 * payment payload itself.
 */
export function fingerprintRequest(
  method: string,
  path: string,
  body: unknown,
): string {
  return createHash('sha256')
    .update(`${method.toUpperCase()} ${path}\n${canonicalJson(body)}`)
    .digest('hex');
}

/** JSON with object keys sorted at every level. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }

  if (value !== null && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    const members = Object.keys(object)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`);
    return `{${members.join(',')}}`;
  }

  return JSON.stringify(value) ?? 'null';
}
