// Receives the report a parent chose to send (docs/MESSAGE-CHECK.md). It accepts one exact
// shape of kinds and numbers, and stores the day but no address, header, id or time.
import { readReport, REPORT_BYTES } from "../../src/safety/report-format.ts";

interface Statement { bind(...values: unknown[]): Statement; first(column: string): Promise<unknown> }
export interface Env {
  DB: { prepare(sql: string): Statement; batch(statements: Statement[]): Promise<unknown> };
  LIMITER: { limit(options: { key: string }): Promise<{ success: boolean }> };
  REPORTS_PER_DAY: string;
}
const reply = (status: number, text: string | null = null, headers: Record<string, string> = {}) =>
  new Response(text, { status, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff", ...headers } });

/** At most `REPORT_BYTES`, whatever Content-Length says. */
async function body(request: Request): Promise<string | null> {
  const reader = request.body?.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const part = await reader?.read();
    if (!part || part.done) break;
    size += part.value.length;
    if (size > REPORT_BYTES) { await reader!.cancel(); return null; }
    chunks.push(part.value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) { all.set(chunk, at); at += chunk.length; }
  return new TextDecoder().decode(all);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/" && request.method === "GET")
      return reply(200, "השירות מקבל דוחות מספריים על בדיקת ההודעות של יחד, רק מהורים שבחרו לשלוח.\nנשמרים הדוח ותאריך הקבלה. כתובת השולח לא נשמרת.\nhttps://github.com/NehoraiHadad/yahad\n");
    if (pathname !== "/v1/report") return reply(404);
    if (request.method !== "POST") return reply(405, null, { Allow: "POST" });
    if (!(await env.LIMITER.limit({ key: request.headers.get("CF-Connecting-IP") ?? "" })).success) return reply(429, null, { "Retry-After": "60" });
    const text = await body(request), report = text === null ? null : readReport(text);
    if (!report) return reply(400);
    try {
      const day = new Date().toISOString().slice(0, 10);
      if (Number(await env.DB.prepare("SELECT count(*) AS n FROM reports WHERE day=?").bind(day).first("n")) >= Number(env.REPORTS_PER_DAY)) return reply(503);
      // Random, so the order in which reports came cannot be read from it.
      const id = crypto.getRandomValues(new Uint32Array(1))[0] * 2 ** 16 + crypto.getRandomValues(new Uint16Array(1))[0];
      await env.DB.batch([
        env.DB.prepare("INSERT INTO reports VALUES(?,?,?,?,?,?,?,?)").bind(id, day, report.app, report.models, report.pack, report.days, report.checked, report.more),
        ...report.lines.map(l => env.DB.prepare("INSERT INTO lines VALUES(?,?,?,?,?,?)").bind(id, l.told, l.parent, l.score, Number(l.also), l.count)),
      ]);
      return reply(204);
    } catch { return reply(503); }
  },
};
