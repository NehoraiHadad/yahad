import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { harness, tick, syntheticStorage } from './helpers/composer-harness.ts';
import { clearDrafts } from '../web/chat/drafts.ts';
import { TYPING_REFRESH_MS, typingSignal } from '../web/chat/typingSignal.ts';

beforeEach(() => { syntheticStorage(); clearDrafts(); });

/** A clock and timers the test moves by hand. */
function clock() {
  let now = 0, next = 0;
  const pending = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => now,
    timers: { set: (fn: () => void, ms: number) => { pending.set(++next, { at: now + ms, fn }); return next; },
      clear: (handle: unknown) => { pending.delete(handle as number); } },
    advance(ms: number) {
      now += ms;
      for (const [id, timer] of [...pending]) if (timer.at <= now) { pending.delete(id); timer.fn(); }
    },
  };
}

test('typing is announced once per interval while typing, and stopped once', () => {
  const sent: boolean[] = [], c = clock();
  const signal = typingSignal(active => sent.push(active), c.now, c.timers);
  signal.input(true);
  c.advance(1000); signal.input(true);
  c.advance(1000); signal.input(true);
  assert.deepEqual(sent, [true], 'one announcement inside the interval');
  c.advance(TYPING_REFRESH_MS - 2000); signal.input(true);
  assert.deepEqual(sent, [true, true], 'refreshed while typing continues');
  // Emptying the box stops it, once.
  signal.input(false); signal.input(false); signal.stop();
  assert.deepEqual(sent, [true, true, false]);
  // A pause in keystrokes ends it without a further call.
  signal.input(true);
  c.advance(TYPING_REFRESH_MS - 1); assert.deepEqual(sent, [true, true, false, true]);
  c.advance(1); assert.deepEqual(sent, [true, true, false, true, false]);
  // Stopping when nothing was announced sends nothing.
  signal.stop();
  assert.deepEqual(sent, [true, true, false, true, false]);
  // The interval matches the WhatsApp lapse it must stay inside.
  assert.ok(TYPING_REFRESH_MS < 10_000);
});

const typingCalls = (h: ReturnType<typeof harness>) => h.requests.filter(r => r.path.endsWith('/typing')).map(r => r.body.active);

test('the composer stops typing on send, on leaving the chat, and when it may no longer type', async () => {
  let h = harness({}, { typing: true }); let state = h.flush();
  state.typingNow.current.input(true); state.setText('synthetic'); state = h.flush();
  assert.deepEqual(typingCalls(h), [true]);
  assert.equal(h.requests[0].path, '/groups/synthetic-group/typing');
  const sending = state.send(); await tick();
  assert.deepEqual(typingCalls(h), [true, false], 'sending stops typing first');
  h.requests.find(r => r.path.endsWith('/messages'))!.resolve({}); await sending;

  // Leaving the chat (unmount, also on switching chats) stops it.
  state = h.flush(); state.typingNow.current.input(true);
  h.unmount();
  assert.deepEqual(typingCalls(h), [true, false, true, false]);

  // Losing the connection or the permission stops it as well.
  h = harness({}, { typing: true }); state = h.flush();
  state.typingNow.current.input(true);
  h.flush({ enabled: false });
  assert.deepEqual(typingCalls(h), [true, false]);
  h = harness({}, { typing: true }); state = h.flush();
  state.typingNow.current.input(true);
  h.flush({ typing: false });
  assert.deepEqual(typingCalls(h), [true, false]);
});

test('the text box announces typing only when allowed, and stops on blur', () => {
  const source = readFileSync(new URL('../web/chat/Composer.tsx', import.meta.url), 'utf8');
  assert.match(source, /if \(sendsTyping\) typingNow\.current\?\.input\(!!e\.target\.value\);/);
  assert.match(source, /onBlur=\{\(\) => \{ setSuggest\(null\); typingNow\.current\?\.stop\(\); \}\}/);
  const view = readFileSync(new URL('../web/chat/ConversationView.tsx', import.meta.url), 'utf8');
  assert.match(view, /typing=\{!!c\.typing && me\.sharing\?\.typing !== false\}/);
  const conversation = readFileSync(new URL('../web/chat/useConversation.ts', import.meta.url), 'utf8');
  assert.match(conversation, /!!c\.read && me\.sharing\?\.read !== false/);
});
