import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as voiceRecording from '../../web/voiceRecording.ts';
import * as drafts from '../../web/chat/drafts.ts';
import * as typingSignal from '../../web/chat/typingSignal.ts';
import * as mentionEditing from '../../web/chat/mentionEditing.ts';
import { VOICE_MAX_BYTES, VOICE_MAX_SECONDS } from '../../src/opus.ts';

/** A localStorage for drafts.ts in Node (which has none without a flag). */
export function syntheticStorage() {
  const data = new Map<string, string>();
  const storage = {
    get length() { return data.size; },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, String(v)); },
    removeItem: (k: string) => { data.delete(k); },
    clear: () => data.clear(),
  };
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
  return storage;
}

export type Request = { path: string; method: string; body: any; resolve: (result?: any) => void; reject: (e: Error) => void };

/** The actual Composer hooks (everything before its JSX), with no browser, provider, disk or real data.
 * State, refs and effects follow React's rules closely enough for the send and draft logic. */
export function harness(extra: Record<string, unknown> = {}, initial: Record<string, unknown> = {}) {
  const source = readFileSync(new URL('../../web/chat/Composer.tsx', import.meta.url), 'utf8');
  const start = source.indexOf('function Composer('), end = source.indexOf('  return (\n    <div className="composer-wrap"', start);
  assert.ok(end > start);
  const code = ts.transpileModule(`${source.slice(start, end)} return {text, setText, items, setItems, addFiles, removeItem, voice, setVoice, id, send, record,
    sendUncertain, checkSend, settleUncertain, resendAnyway, queueNote, missing, unsure, canResend, busy, replyRestore, typingNow}; }; Composer;`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  let cursor = 0, nextId = 0; const slots: any[] = [], effects: (() => void)[] = [], cleanups = new Map<number, () => void>();
  const requests: Request[] = [];
  const Composer = vm.runInNewContext(code, {
    useState(value: any) { const i = cursor++; if (!(i in slots)) slots[i] = typeof value === 'function' ? value() : value;
      return [slots[i], (v: any) => { slots[i] = typeof v === 'function' ? v(slots[i]) : v; }]; },
    useRef(value: any) { const i = cursor++; return slots[i] ||= { current: value }; },
    useCallback(fn: () => void) { return fn; },
    useId: () => 'composer-synthetic',
    useEffect(fn: () => void, deps: any[]) { const i = cursor++, previous = slots[i]; slots[i] = deps;
      if (!previous || deps.some((d, j) => !Object.is(d, previous[j]))) effects.push(() => {
        cleanups.get(i)?.(); const cleanup = fn(); if (typeof cleanup === 'function') cleanups.set(i, cleanup); else cleanups.delete(i); }); },
    newId: () => `00000000-0000-4000-8000-${String(++nextId).padStart(12, '0')}`, useChatCelebration: () => ({ celebrate() {} }),
    accountUrl: (url: string) => url,
    api: (path: string, method = 'GET', body: any) => new Promise<any>((resolve, reject) => requests.push({ path, method, body, resolve, reject })),
    URL: { createObjectURL() { return 'blob:synthetic'; }, revokeObjectURL() {} },
    requestAnimationFrame: (fn: () => void) => fn(),
    ...voiceRecording, VOICE_MAX_BYTES, VOICE_MAX_SECONDS, TRAY_LIMIT: 10,
    ...drafts, ...typingSignal,
    ...mentionEditing,
    // Synthetic files are documents: no preview to make.
    attachmentPreviewKind: async () => undefined, makePreview: async () => { throw new Error('no preview for documents'); },
    ...extra,
  });
  const errors: unknown[] = [];
  let sent = 0, replyCleared = 0;
  let props: any = { group: 'synthetic-group', messages: [], caps: { document: true }, maxMedia: 1000, enabled: true, suspended: false,
    editing: null, reply: null, onBusyChange() {}, onError(message: unknown) { errors.push(message); }, onSent() { sent++; },
    clearReply() { replyCleared++; }, clearEditing() {}, ...initial };
  const render = () => { cursor = 0; return Composer(props); };
  const flush = (patch = {}) => { props = { ...props, ...patch }; let result = render();
    while (effects.length) { effects.splice(0).forEach(fn => fn()); result = render(); } return result; };
  /** Leaving the chat: React runs every effect's cleanup. */
  const unmount = () => { for (const cleanup of cleanups.values()) cleanup(); cleanups.clear(); };
  return { flush, unmount, requests, errors, get sent() { return sent; }, get replyCleared() { return replyCleared; } };
}

/** A small synthetic file; documents need caps.document (the harness default). */
export const file = (name: string, size = 10, type = 'text/plain') => ({ name, size, type }) as unknown as File;
export const tick = () => new Promise(r => setImmediate(r));
