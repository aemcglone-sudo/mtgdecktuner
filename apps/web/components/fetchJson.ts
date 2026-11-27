/**
 * fetch + JSON with a readable error when the server fails (an error page or empty body is not JSON).
 */
export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = undefined;
  }
  if (!res.ok || data === undefined) {
    const msg = (data as { error?: string } | undefined)?.error;
    throw new Error(msg ?? `The server returned an error (HTTP ${res.status}). Try reloading the page.`);
  }
  return data as T;
}
