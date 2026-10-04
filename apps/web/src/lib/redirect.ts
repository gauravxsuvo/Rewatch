/**
 * Only same-site relative paths may be used as post-login destinations; anything
 * else (absolute URLs, protocol-relative `//evil`, backslash tricks) becomes `/`.
 */
export function safeNextPath(value: string | string[] | undefined | null): string {
  const path = Array.isArray(value) ? value[0] : value;
  if (!path || !path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return '/';
  try {
    const url = new URL(path, 'http://rewatch.invalid');
    if (url.origin !== 'http://rewatch.invalid') return '/';
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return '/';
  }
}
