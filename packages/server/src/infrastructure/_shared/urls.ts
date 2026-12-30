/** A base URL a path can be appended to, whatever the operator typed. */
export function withoutTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '')
}

/**
 * The scheme and authority of a URL, the shape a browser sends as `Origin`, or undefined when it has none.
 *
 * A custom scheme such as `tauri://localhost` keeps its scheme and host, since WHATWG gives every non-special
 * scheme the opaque origin `"null"`, and comparing those would make any two of them, `evil://x` included, equal.
 * A URL with no host, such as `data:` or `javascript:`, has no origin at all.
 */
export function originOf(url: string): string | undefined {
  let parsed: URL
  try {
    parsed = new URL(url)
  }
  catch {
    return undefined
  }
  if (parsed.origin !== 'null')
    return parsed.origin
  return parsed.host ? `${parsed.protocol}//${parsed.host}` : undefined
}
