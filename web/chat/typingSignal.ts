/** How often "typing" is repeated while someone keeps typing, and how long a pause in
 * keystrokes may last before "stopped" is sent. WhatsApp lets a chat presence lapse after
 * about 10 s (Baileys README, "Update Presence"); no source names a refresh interval, so
 * the composer's existing 4 s throttle stays, well inside that lapse. */
export const TYPING_REFRESH_MS = 4000;

export interface TypingSignal {
  /** A change to the text: typing while there is text, stopped once it is empty. */
  input(hasText: boolean): void;
  /** Stopped (send, blur, leaving the chat). Sends nothing unless typing was announced. */
  stop(): void;
}

/** What the other people in the chat see while this account types: at most one "typing"
 * per interval, and always a "stopped" after one, so it never lingers. */
export function typingSignal(send: (active: boolean) => void, now: () => number = () => Date.now(),
  timers: { set: (fn: () => void, ms: number) => unknown; clear: (handle: unknown) => void } =
    { set: (fn, ms) => setTimeout(fn, ms), clear: handle => clearTimeout(handle as ReturnType<typeof setTimeout>) }): TypingSignal {
  let active = false, at = 0, idle: unknown;
  const stop = () => {
    if (idle !== undefined) { timers.clear(idle); idle = undefined; }
    if (!active) return;
    active = false;
    send(false);
  };
  return {
    input(hasText) {
      if (!hasText) { stop(); return; }
      if (!active || now() - at >= TYPING_REFRESH_MS) {
        active = true; at = now();
        send(true);
      }
      if (idle !== undefined) timers.clear(idle);
      idle = timers.set(() => { idle = undefined; stop(); }, TYPING_REFRESH_MS);
    },
    stop,
  };
}
