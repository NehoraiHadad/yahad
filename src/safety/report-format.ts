/** The report's exact shape, shared by the home server that writes it and the receiving
 * Worker (report-service) that refuses anything else. Kinds and numbers only: no free text
 * can pass, so a message, a name or an address cannot be sent by mistake. No imports. */
export const KINDS = ['none', 'insult', 'exclusion', 'threat', 'selfharm', 'stranger'] as const;
export type Kind = (typeof KINDS)[number];
const AMOUNTS = ['0', 'up to 100', 'up to 500', 'up to 2000', 'up to 10000', 'over 10000'] as const;
export const REPORT_LINES = 40, REPORT_BYTES = 4096, REPORT_DAYS = 30;

export interface ReportLine { told: Kind; parent: Kind | 'unanswered'; score: number | null; also: boolean; count: number }
export interface Report { app: string; models: string; pack: 'large' | 'medium' | 'small' | 'none'; days: number; checked: string; lines: ReportLine[]; more: number }

/** Never an exact count of a family's messages. */
export const about = (n: number) => n <= 0 ? AMOUNTS[0] : n <= 100 ? AMOUNTS[1] : n <= 500 ? AMOUNTS[2] : n <= 2000 ? AMOUNTS[3] : n <= 10_000 ? AMOUNTS[4] : AMOUNTS[5];

export function writeReport(r: Report) {
  return ['yahad message check report 1', `app ${r.app}`, `models ${r.models} ${r.pack}`, `days ${r.days}`, `messages checked ${r.checked}`,
    ...r.lines.map(l => `told=${l.told} parent=${l.parent}${l.score === null ? '' : ` score=${l.score}`}${l.also ? ' chat-alerted' : ''} x${l.count}`),
    ...(r.more ? [`more ${r.more}`] : [])].join('\n');
}
/** The report in `text`, or null when a single character is not as `writeReport` writes it. */
export function readReport(text: string): Report | null {
  if (text.length > REPORT_BYTES) return null;
  const [title, app, models, days, checked, ...rest] = text.split('\n'), kinds = KINDS.join('|');
  const a = /^app (\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(app ?? ''), m = /^models (message-check-\d{1,3}) (large|medium|small|none)$/.exec(models ?? '');
  const d = /^days (\d{1,2})$/.exec(days ?? ''), c = /^messages checked (.+)$/.exec(checked ?? '');
  if (title !== 'yahad message check report 1' || !a || !m || !d || !c || !(AMOUNTS as readonly string[]).includes(c[1])) return null;
  const last = /^more (\d{1,4})$/.exec(rest.at(-1) ?? '');
  if (last) rest.pop();
  const line = new RegExp(`^told=(${kinds}) parent=(${kinds}|unanswered)(?: score=(-?\\d{1,2}))?( chat-alerted)? x(\\d{1,4})$`);
  const lines = rest.map(value => line.exec(value));
  if (lines.length > REPORT_LINES || lines.some(l => !l)) return null;
  const report: Report = { app: a[1], models: m[1], pack: m[2] as Report['pack'], days: Number(d[1]), checked: c[1], more: Number(last?.[1] ?? 0),
    lines: lines.map(l => ({ told: l![1] as Kind, parent: l![2] as Kind | 'unanswered', score: l![3] === undefined ? null : Number(l![3]), also: !!l![4], count: Number(l![5]) })) };
  return report.days >= 1 && report.days <= REPORT_DAYS && writeReport(report) === text ? report : null;
}
