/** Read an NDJSON response: progress lines go to onProgress; returns the final {"type":"result"} object. */
export async function readNdjson<T>(res: Response, onProgress: (p: { pct: number; stage: string }) => void): Promise<T & { error?: string }> {
  if (!res.body || !(res.headers.get("content-type") ?? "").includes("ndjson")) return (await res.json()) as T & { error?: string };
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let result: (T & { error?: string }) | undefined;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line) as { type: string; pct?: number; stage?: string };
      if (msg.type === "progress") onProgress({ pct: msg.pct ?? 0, stage: msg.stage ?? "" });
      else if (msg.type === "result") result = msg as unknown as T & { error?: string };
    }
  }
  if (!result) throw new Error("The server ended the response without a result.");
  return result;
}
