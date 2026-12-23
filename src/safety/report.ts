import { appVersion } from '../diagnostics.js';
import type { Store } from '../store.js';
import { MODELS, type PackName } from './model/packs.js';
import { about, REPORT_DAYS, REPORT_LINES, writeReport, type Kind, type ReportLine } from './report-format.js';

/** What a parent may answer: a kind of harm, or that there was nothing. */
export type Answer = Kind;
/** Where a parent may send it: report-service/, run by Yahad's developer. */
export const REPORT_URL = 'https://yahad-reports.nehoraihadad.com/v1/report';
const DAY = 86_400_000;

/** What happened since the last report that was sent, at most 30 days back. */
export function report(store: Store, f: string, pack: PackName | undefined, now = Date.now()) {
  const from = Math.max(now - REPORT_DAYS * DAY, store.safety.reportedAt(f)), counts = new Map<string, ReportLine>();
  const add = (told: Kind, parent: ReportLine['parent'], score: number | null | undefined, also: boolean) => {
    const line = { told, parent, score: score == null ? null : Math.max(-14, Math.min(14, Math.round(score))) + 0, also, count: 1 }, key = JSON.stringify(line), same = counts.get(key);
    if (same) same.count = Math.min(9999, same.count + 1); else counts.set(key, line);
  };
  for (const { label, answer, score } of store.safety.modelSince(f, from)) if (label) add(label, answer ?? 'unanswered', score, false);
  for (const { answer, score, also } of store.safety.missedSince(f, from)) add('none', answer, score, also);
  const all = [...counts].sort(([a], [b]) => a < b ? -1 : 1).map(([, line]) => line), lines = all.slice(0, REPORT_LINES);
  return {
    text: writeReport({ app: appVersion().split(/[-+]/)[0], models: MODELS, pack: pack ?? 'none', days: Math.max(1, Math.min(REPORT_DAYS, Math.ceil((now - from) / DAY))),
      checked: about(store.safety.checkedSince(f, from)), lines, more: all.length - lines.length }),
    answers: all.reduce((n, line) => n + (line.parent === 'unanswered' ? 0 : line.count), 0),
  };
}
/** Sends the text the parent saw, and nothing else: no cookie, id or address of the home. */
export async function sendReport(text: string, send: typeof fetch = fetch): Promise<boolean> {
  try {
    const response = await send(REPORT_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: text, redirect: 'error', signal: AbortSignal.timeout(15_000) });
    await response.body?.cancel();
    return response.status === 204;
  } catch { return false; }
}
