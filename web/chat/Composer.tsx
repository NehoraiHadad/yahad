import React, { useState, useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Check, FileText, ListChecks, Mic, Paperclip, Pencil, SendHorizontal, Smile, Square, Sticker, Trash2, Upload, X } from 'lucide-react';
import type { Capabilities } from '../../src/connectors/types';
import { VOICE_MAX_BYTES, VOICE_MAX_SECONDS } from '../../src/opus';
import type { PublicMessage } from '../../src/service';
import { accountUrl, api } from '../api';
import { ChatCelebration, useChatCelebration } from '../ChatCelebrationView';
import { newClientId as newId } from '../clientId';
import { insertEmoji, rememberEmoji } from '../emojiSelection';
import { LazyEmojiStickerPicker as EmojiStickerPicker } from '../LazyEmojiStickerPicker';
import { attachmentPreviewKind, makePreview } from '../mediaPreview';
import { loadStickerFile } from '../stickerFile';
import { Banner, Button, Dialog, IconButton, Menu, Spinner } from '../ui';
import { PollSheet } from './PollSheet';
import { VOICE_CONSTRAINTS, VOICE_RECORDER_OPTIONS, VOICE_SUPPORT_MESSAGE, finishVoice, voiceSupport } from '../voiceRecording';
import { editText, fitDraftMentions, insertMention, matchMembers, mentionPayload, mentionQuery, snapCaret, type DraftMention, type Member } from './mentionEditing';
import { beginSend, draftChangedElsewhere, keepAttachments, markDraftSeen, markPending, noteSend, onDraftChangedElsewhere, onSendSettled, readDraft, renewSendId, sendInFlight, settleSend, shownSendId, takeAttachments, writeDraft,
  type Draft, type DraftFile, type SendOutcome, type SendPart } from './drafts';
import { typingSignal, type TypingSignal } from './typingSignal';

/** A finished recording: the Ogg Opus message to send and the recorder's WebM to listen back to. */
type Voice = { ogg: Blob; recording: Blob };
/** One file in the tray. `error` marks a file that cannot be sent, with the reason. */
export type TrayItem = { key: string; file: File; sticker: boolean; clientId: string; error?: string };
/** What stays with a chat in memory when the composer unmounts (files cannot be stored). */
type Kept = { items: TrayItem[]; voice: Voice | null; uncertain?: SendPart; note?: string };
/** At most this many files are sent from one tray. */
export const TRAY_LIMIT = 10;

export function Composer({
  group,
  messages,
  caps,
  maxMedia,
  effects,
  flair,
  enabled,
  suspended,
  reply,
  clearReply,
  editing,
  clearEditing,
  onSent,
  onError,
  onBusyChange,
  userId,
  onRestoreReply,
  viewport,
  typing,
  senderLabel,
  mentionable = false,
}: {
  group: string;
  messages: PublicMessage[];
  caps: Partial<Capabilities>;
  maxMedia: number;
  effects: boolean;
  flair: string;
  enabled: boolean;
  suspended: boolean;
  reply: PublicMessage | null;
  clearReply: () => void;
  editing: PublicMessage | null;
  clearEditing: () => void;
  onSent: () => void;
  onBusyChange: (busy: boolean) => void;
  onError: (error: unknown) => void;
  /** The signed-in account. Without it the draft lives only as long as this composer. */
  userId?: string;
  /** Puts a restored draft's reply target back (useConversation's setReply). Without it the reply is not restored. */
  onRestoreReply?: (message: PublicMessage) => void;
  /** The message list, kept at its end when the on-screen keyboard opens. Default: the conversation's .message-viewport. */
  viewport?: React.RefObject<HTMLElement | null>;
  /** Others in the chat may see this account typing (the connector can, and for a child the
   * parent's switch allows it). Default: the connector's capability. */
  typing?: boolean;
  /** A child's name, which a new poll's question starts with. */
  senderLabel?: string;
  /** Group members can be mentioned with `@` (a group chat on a connector that sends mentions). */
  mentionable?: boolean;
}) {
  const saved = useRef<Draft | null | undefined>(undefined), kept = useRef<Kept | null | undefined>(undefined);
  if (saved.current === undefined) saved.current = userId ? readDraft(userId, group) : null;
  if (kept.current === undefined) kept.current = userId ? takeAttachments<Kept>(userId, group) : null;
  // A send of this chat still running (the child left and came back): nothing is sendable until it settles.
  const flight = sendInFlight(userId, group);
  // A send whose outcome is unknown: from this page (with what it carried) or, after a reload, only its id.
  const restored: SendPart | null = flight ? null : kept.current?.uncertain
    ?? (saved.current?.pending ? { clientId: saved.current.pending, part: '', carriesText: true } : null);
  const [text, setText] = useState(saved.current?.text ?? ''),
    [mentions, setMentions] = useState<DraftMention[]>(saved.current?.mentions ?? []),
    [members, setMembers] = useState<{ list: Member[]; at: number } | null>(null),
    [suggest, setSuggest] = useState<{ start: number; query: string } | null>(null),
    [activeOption, setActiveOption] = useState(0),
    [busy, setBusy] = useState(!!flight),
    [sendUncertain, setSendUncertain] = useState(!!restored),
    [emojiOpen, setEmojiOpen] = useState(false),
    [recentEmojis, setRecentEmojis] = useState<string[]>([]),
    [favoriteStickerIds, setFavoriteStickerIds] = useState<string[]>([]),
    [attachOpen, setAttachOpen] = useState(false),
    [pollOpen, setPollOpen] = useState(false),
    [items, setItems] = useState<TrayItem[]>(kept.current?.items ?? []),
    [recording, setRecording] = useState(false),
    [recordPending, setRecordPending] = useState(false),
    [voice, setVoice] = useState<Voice | null>(kept.current?.voice ?? null),
    [seconds, setSeconds] = useState(0),
    [preview, setPreview] = useState(''),
    [progress, setProgress] = useState<{ sent: number; total: number } | null>(null),
    [queueNote, setQueueNote] = useState(kept.current?.note ?? ''),
    [missing, setMissing] = useState<DraftFile[]>(kept.current ? [] : saved.current?.files ?? []),
    [dropTarget, setDropTarget] = useState<HTMLElement | null>(null),
    [dragging, setDragging] = useState(false),
    [confirmResend, setConfirmResend] = useState(false),
    [resendTick, setResendTick] = useState(0),
    [keyboard, setKeyboard] = useState(0);
  const input = useRef<HTMLTextAreaElement>(null),
    fileInput = useRef<HTMLInputElement>(null),
    wrap = useRef<HTMLDivElement>(null),
    attachButton = useRef<HTMLButtonElement>(null),
    tray = useRef<HTMLUListElement>(null),
    fileIsSticker = useRef(false),
    recorder = useRef<MediaRecorder | null>(null),
    mediaStream = useRef<MediaStream | null>(null),
    chunks = useRef<Blob[]>([]),
    // The identity of the message that carries the text: the text itself, or the first file with its caption.
    id = useRef(restored?.carriesText ? restored.clientId : newId()),
    lastAttempt = useRef<{ id: string; text: string; mentions: string; replyId?: string; first: string | null; voice: Voice | null } | null>(null),
    typingNow = useRef<TypingSignal | null>(null),
    mounted = useRef(true),
    cancelRecord = useRef(false),
    stickerRequest = useRef<AbortController | null>(null),
    submitting = useRef(false),
    uncertain = useRef(!!restored),
    // The message whose outcome is unknown, and what it carried.
    unsure = useRef<SendPart | null>(restored),
    // A send started by an earlier composer of this chat, still waiting for its answer.
    waiting = useRef(!!flight),
    copiedEdit = useRef(false),
    beforeEdit = useRef(''),
    beforeEditMentions = useRef<DraftMention[]>([]),
    membersRequest = useRef<Promise<void> | null>(null),
    // The `@` whose suggestions were closed with Escape: they stay closed until another `@`.
    dismissedMention = useRef<number | null>(null),
    // The mentions as of the latest change, for caret events that arrive before the next render.
    mentionsNow = useRef<DraftMention[]>([]),
    // A text taken from another tab, which must not be written back as this tab's own.
    adopted = useRef<string | null>(null),
    adoptRef = useRef<() => void>(() => {}),
    replyRestore = useRef(saved.current?.replyId),
    latest = useRef<Kept>({ items, voice }),
    followRef = useRef<(part: SendPart, outcome: SendOutcome, note?: string) => void>(() => {}),
    addFilesRef = useRef<(files: File[], sticker?: boolean) => void>(() => {}),
    available = useRef(enabled && !suspended);
  available.current = enabled && !suspended && !sendUncertain;
  latest.current = { items, voice, note: items.length && queueNote ? queueNote : undefined };
  mentionsNow.current = mentions;
  const { burst, celebrate } = useChatCelebration(effects, flair, group);
  const path = '/groups/' + encodeURIComponent(group);
  const sendsTyping = typing ?? !!caps.typing;
  typingNow.current ??= typingSignal(active => void api(path + '/typing', 'POST', { active }).catch(() => {}));
  const listId = useId();
  const limitMb = Math.round(maxMedia / 1024 ** 2);
  // Sizes are isolated left-to-right (U+2066…U+2069) so "16 MB" never reads "MB 16" in Hebrew.
  const sizeLabel = (bytes: number) => '\u2066' + (bytes < 1024 ** 2 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`) + '\u2069';
  const limitLabel = `\u2066${limitMb} MB\u2069`;
  const pending = (clientId: string | null, sendId?: string) => { if (userId) markPending(userId, group, clientId, sendId); };
  useEffect(() => {
    mounted.current = true;
    if (waiting.current) onBusyChange(true);
    // Every settled send of this chat, from this composer or one that has gone, changes the state the same way.
    const stop = onSendSettled(userId, group, (part, outcome, note) => followRef.current(part, outcome, note));
    if (userId) markDraftSeen(userId, group);
    const stopAdopting = userId ? onDraftChangedElsewhere(userId, group, () => adoptRef.current()) : () => {};
    return () => {
      stop(); stopAdopting();
      // Leaving the chat (or switching to another) ends "typing" there.
      typingNow.current?.stop();
      mounted.current = false;
      onBusyChange(false);
      stickerRequest.current?.abort();
      cancelRecord.current = true;
      recorder.current?.state === 'recording' && recorder.current.stop();
      mediaStream.current?.getTracks().forEach((t) => t.stop());
      // Files cannot be stored; they stay with this chat while the page is open.
      const keep = { ...latest.current, // One without a known part came from the stored draft, which keeps it.
        uncertain: unsure.current?.part ? unsure.current : undefined };
      if (userId) keepAttachments(userId, group, keep.items.length || keep.voice || keep.uncertain ? keep : null);
    };
  }, []);
  useEffect(() => {
    if (suspended) {
      // Never retain copied message content through permission checks.
      if (editing || copiedEdit.current) { copiedEdit.current = false; setText(beforeEdit.current); setMentions(beforeEditMentions.current); if (editing) clearEditing(); }
      setSuggest(null);
      stopRecording();
      setEmojiOpen(false); setAttachOpen(false);
    }
  }, [suspended]);
  useEffect(() => {
    if (suspended || !enabled || !sendsTyping) typingNow.current?.stop();
  }, [suspended, enabled, sendsTyping]);
  useEffect(() => {
    if (uncertain.current) return;
    if (editing) {
      if (!copiedEdit.current) { beforeEdit.current = text; beforeEditMentions.current = mentions; }
      copiedEdit.current = true;
      setSuggest(null);
      setMentions([]);
      setText(
        editing.authorLabel && editing.text.startsWith(editing.authorLabel + ': ')
          ? editing.text.slice(editing.authorLabel.length + 2)
          : editing.text,
      );
      input.current?.focus();
    } else if (copiedEdit.current) {
      copiedEdit.current = false;
      setText(beforeEdit.current);
      setMentions(beforeEditMentions.current);
    }
  }, [editing]);
  useEffect(() => {
    if (reply) { replyRestore.current = undefined; input.current?.focus(); }
  }, [reply]);
  useEffect(() => {
    // Grow with the text: 1 to 6 lines, then scroll (the cap is max-block-size in composer.css).
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    if (text) el.style.height = el.scrollHeight + 'px';
  }, [text]);
  useEffect(() => {
    if (!recording) return;
    const start = Date.now();
    const timer = setInterval(() => {
      const s = Math.floor((Date.now() - start) / 1000);
      setSeconds(s);
      if (s >= VOICE_MAX_SECONDS) stopRecording();
    }, 250);
    return () => clearInterval(timer);
  }, [recording]);
  useEffect(() => {
    if (!voice) {
      setPreview('');
      return;
    }
    // Listen back to the recorder's own WebM: the same Opus packets as the Ogg that is sent.
    const url = URL.createObjectURL(voice.recording);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [voice]);
  useEffect(() => { stickerRequest.current?.abort(); }, [enabled, editing, caps.sticker]);
  useEffect(() => {
    // The draft on this device: never while an edit has copied a sent message into the box.
    if (!userId || editing || copiedEdit.current) return;
    const same = adopted.current === text;
    adopted.current = null;
    if (same) return;
    writeDraft(userId, group, {
      text,
      replyId: reply?.id ?? replyRestore.current,
      mentions: fitDraftMentions(text, mentions),
      files: [...items.filter(i => !i.error).map(i => ({ name: i.file.name, size: i.file.size })), ...missing],
    });
  }, [text, mentions, items, missing, reply, editing]);
  useEffect(() => {
    // Put a restored reply target back once its message is loaded; forget it if it is not there.
    const want = replyRestore.current, mine = messages.filter(m => m.groupId === group);
    if (!want || reply || !mine.length) return;
    const original = mine.find(m => m.id === want && !m.deleted);
    if (original && onRestoreReply) { onRestoreReply(original); return; }
    if (!original) replyRestore.current = undefined;
  }, [messages]);
  useEffect(() => {
    if (resendTick) void send();
  }, [resendTick]);
  useEffect(() => {
    // The on-screen keyboard: lift the composer above it (when the browser does not shrink the
    // page itself). Whatever makes the message list shorter (the keyboard, the tray, a reply bar,
    // more lines) keeps the list's bottom edge in place, so the last message stays in view.
    const vv = typeof window === 'undefined' ? undefined : window.visualViewport;
    const section = wrap.current?.closest<HTMLElement>('.conversation');
    if (!section || typeof ResizeObserver === 'undefined') return;
    const list = () => viewport?.current ?? section.querySelector<HTMLElement>('.message-viewport');
    let last: HTMLElement | null = null, lastHeight = 0, fromEnd = 0;
    const anchor = () => {
      const v = list();
      if (!v) return;
      // Keep the distance from the end, which survives the browser clamping scrollTop.
      if (v === last && v.clientHeight !== lastHeight) v.scrollTop = v.scrollHeight - v.clientHeight - fromEnd;
      last = v; lastHeight = v.clientHeight; fromEnd = Math.max(0, v.scrollHeight - v.scrollTop - v.clientHeight);
    };
    const update = () => {
      if (vv) setKeyboard(vv.scale > 1.01 ? 0 : Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)));
    };
    const observer = new ResizeObserver(anchor);
    observer.observe(section);
    if (wrap.current) observer.observe(wrap.current, { box: 'border-box' });
    section.addEventListener('scroll', anchor, { capture: true, passive: true });
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);
    anchor(); update();
    return () => {
      observer.disconnect();
      section.removeEventListener('scroll', anchor, { capture: true });
      vv?.removeEventListener('resize', update);
      vv?.removeEventListener('scroll', update);
    };
  }, []);
  useEffect(() => {
    // Files dragged over the conversation: a drop zone over the whole pane.
    const section = wrap.current?.closest<HTMLElement>('.conversation');
    if (!section) return;
    setDropTarget(section);
    let depth = 0;
    const files = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    const enter = (e: DragEvent) => { if (!files(e)) return; e.preventDefault(); depth++; setDragging(true); };
    const over = (e: DragEvent) => { if (!files(e)) return; e.preventDefault(); e.dataTransfer!.dropEffect = 'copy'; };
    const leave = (e: DragEvent) => { if (!files(e)) return; depth = Math.max(0, depth - 1); if (!depth) setDragging(false); };
    const drop = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault(); depth = 0; setDragging(false);
      addFilesRef.current([...e.dataTransfer!.files]);
    };
    section.addEventListener('dragenter', enter);
    section.addEventListener('dragover', over);
    section.addEventListener('dragleave', leave);
    section.addEventListener('drop', drop);
    return () => {
      section.removeEventListener('dragenter', enter);
      section.removeEventListener('dragover', over);
      section.removeEventListener('dragleave', leave);
      section.removeEventListener('drop', drop);
    };
  }, []);
  const canAttach = !!(caps.image || caps.video || caps.document);
  /** Adds files to the tray. Files that cannot be sent stay in it with the reason, so nothing vanishes unexplained. */
  const addFiles = (files: File[], sticker = false) => {
    if (!files.length) return;
    if (!available.current || submitting.current || waiting.current || editing) return;
    if (voice || recording) { onError('אפשר לשלוח את ההקלטה או למחוק אותה, ואז לצרף קבצים.'); return; }
    const room = TRAY_LIMIT - items.length;
    if (room <= 0) { onError(`אפשר לצרף עד ${TRAY_LIMIT} קבצים בכל פעם.`); return; }
    if (files.length > room) onError(`אפשר לצרף עד ${TRAY_LIMIT} קבצים בכל פעם. צירפנו את ${room} הראשונים.`);
    const added = files.slice(0, room).map((file): TrayItem => {
      const kind = file.type.startsWith('image/') ? 'image' : file.type.startsWith('video/') ? 'video' : 'document';
      const error = file.size > maxMedia ? `גדול מ־${limitLabel}`
        : !file.size ? 'הקובץ ריק'
        : sticker ? (caps.sticker ? undefined : 'אי אפשר לשלוח מדבקות כאן')
        : !caps[kind] && !(kind !== 'document' && caps.document) ? 'אי אפשר לשלוח קובץ כזה כאן' : undefined;
      return { key: newId(), file, sticker, clientId: newId(), error };
    });
    setItems(previous => [...previous, ...added]);
    setQueueNote('');
    id.current = newId();
  };
  addFilesRef.current = addFiles;
  const removeItem = (key: string) => {
    const at = items.findIndex(i => i.key === key);
    setItems(previous => previous.filter(i => i.key !== key));
    id.current = newId();
    // Keyboard users stay in the tray: focus the next file, or the text box when it is empty.
    requestAnimationFrame(() => {
      const buttons = tray.current?.querySelectorAll<HTMLButtonElement>('.composer-tray__remove');
      (buttons?.[Math.min(at, buttons.length - 1)] ?? input.current)?.focus();
    });
  };
  const availableStickers = [...new Map(messages.filter(m => m.groupId === group && m.kind === 'sticker' && !m.deleted && m.mediaId)
    .map(m => [m.mediaId!, { id: m.mediaId!, url: accountUrl(`/api/groups/${encodeURIComponent(group)}/media/${encodeURIComponent(m.mediaId!)}`), label: m.text || `מדבקה מאת ${m.sender}` }])).values()];
  const chooseSticker = async (mediaId: string) => {
    if (!available.current || busy || editing || !caps.sticker || !availableStickers.some(s => s.id === mediaId)) return;
    const controller = new AbortController();
    stickerRequest.current?.abort(); stickerRequest.current = controller;
    setEmojiOpen(false); setBusy(true); onBusyChange(true);
    let chosen: File | null = null;
    try {
      chosen = await loadStickerFile(availableStickers.find(s => s.id === mediaId)!, maxMedia, controller.signal);
    } catch (e) {
      if (mounted.current && !controller.signal.aborted) onError(e);
    } finally { if (mounted.current && stickerRequest.current === controller) { setBusy(false); onBusyChange(false); } }
    if (chosen && mounted.current && !controller.signal.aborted) addFiles([chosen], true);
  };
  /** Shows the stored draft's reply target; one that is not loaded waits for its message. */
  const adoptReply = (want: string | undefined) => {
    const original = want ? messages.find(m => m.groupId === group && m.id === want && !m.deleted) : undefined;
    replyRestore.current = original && onRestoreReply ? undefined : want;
    if (original && onRestoreReply) onRestoreReply(original); else clearReply();
  };
  const storedText = () => (userId && readDraft(userId, group)?.text) || '';
  const storedMentions = () => (userId && readDraft(userId, group)?.mentions) || [];
  /** Takes stored mentions without a new array when nothing changed, so the draft is not written back. */
  const adoptMentions = (next: DraftMention[]) =>
    setMentions(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
  /** Members for suggestions: loaded when an `@` is first typed, and again after a few minutes. */
  const loadMembers = () => {
    if (!mentionable || membersRequest.current || members && Date.now() - members.at < 120_000) return;
    membersRequest.current = api<{ members: Member[] }>(`${path}/members`)
      .then((r) => { if (mounted.current) setMembers({ list: r.members, at: Date.now() }); },
        () => { if (mounted.current) setMembers({ list: [], at: Date.now() }); })
      .finally(() => { membersRequest.current = null; });
  };
  /** Suggestions follow the `@query` before the caret. */
  const followCaret = (value: string, caret: number, current: DraftMention[]) => {
    const found = mentionable && !editing ? mentionQuery(value, caret, current) : null;
    if (found && found.start === dismissedMention.current) { setSuggest(null); return; }
    if (!found || dismissedMention.current !== found.start) dismissedMention.current = null;
    setSuggest((previous) => (previous?.start === found?.start && previous?.query === found?.query ? previous : found));
    if (found) { setActiveOption(0); loadMembers(); }
  };
  /** A change typed into the box: mentions move with the text, and one that is touched goes whole. */
  const changeText = (next: string, caret?: number) => {
    const result = editText(text, next, mentions);
    setText(result.text); setMentions(result.mentions); mentionsNow.current = result.mentions;
    const at = result.text !== next ? result.caret : caret ?? result.caret;
    if (result.text !== next) requestAnimationFrame(() => input.current?.setSelectionRange(at, at));
    followCaret(result.text, at, result.mentions);
  };
  const options = suggest && members ? matchMembers(members.list, suggest.query) : [];
  const suggestionsOpen = !!suggest && !editing && (!members || options.length > 0);
  const chooseMember = (member: Member) => {
    if (!suggest) return;
    const caret = input.current?.selectionStart ?? suggest.start + suggest.query.length + 1;
    const result = insertMention(text, mentions, suggest.start, Math.max(caret, suggest.start + 1), member);
    if (result.text.length > 12000) return;
    setText(result.text); setMentions(result.mentions); setSuggest(null);
    id.current = newId();
    requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(result.caret, result.caret); });
  };
  /** The same chat is open in another tab, which changed the draft or began or settled a send:
   * this composer follows it, so one draft is never sent from both. */
  const adopt = () => {
    if (!userId || submitting.current || waiting.current) return; // Its own send decides; see follow().
    const draft = readDraft(userId, group), next = draft?.text ?? '';
    markDraftSeen(userId, group);
    if (editing || copiedEdit.current) { beforeEdit.current = next; replyRestore.current = draft?.replyId; }
    else {
      if (next !== text) { adopted.current = next; setText(next); }
      adoptMentions(draft?.mentions ?? []);
      if (draft?.replyId !== (reply?.id ?? replyRestore.current)) adoptReply(draft?.replyId);
    }
    if (draft?.pending && draft.pending !== unsure.current?.clientId) {
      uncertain.current = true; unsure.current = { clientId: draft.pending, part: '', carriesText: true };
      setSendUncertain(true); setEmojiOpen(false); setAttachOpen(false); onBusyChange(true);
    } else if (!draft?.pending && uncertain.current) {
      uncertain.current = false; unsure.current = null; setSendUncertain(false); onBusyChange(false);
      id.current = newId(); lastAttempt.current = null;
    }
  };
  adoptRef.current = adopt;
  /** After a send, files that could not be sent stay in the tray with their reason. */
  const clearDraft = (keepRejected = false) => {
    setText(storedText()); adoptMentions(storedMentions()); setSuggest(null); setItems(previous => keepRejected ? previous.filter(i => i.error) : []); setVoice(null); setMissing([]); setQueueNote('');
    uncertain.current = false; unsure.current = null;
    setSendUncertain(false); lastAttempt.current = null; id.current = newId();
  };
  /** The state follows a settled message (drafts.settleSend has already updated the stored draft). */
  const follow = (part: SendPart, outcome: SendOutcome, note?: string) => {
    if (!mounted.current) return;
    // What an unmount right now would keep, before React renders the change.
    const sentPart = outcome === 'sent' ? part.part : null, l = latest.current;
    latest.current = { items: l.items.filter(i => i.key !== sentPart), voice: sentPart === 'voice' ? null : l.voice, note: note ?? l.note };
    if (note !== undefined) setQueueNote(note);
    if (outcome === 'unknown') {
      uncertain.current = true; unsure.current = part;
      setSendUncertain(true); setEmojiOpen(false); setAttachOpen(false);
    } else if (unsure.current?.clientId === part.clientId) {
      uncertain.current = false; unsure.current = null; setSendUncertain(false);
    }
    if (outcome === 'sent') {
      setItems(previous => previous.filter(i => i.key !== part.part));
      if (part.part === 'voice') setVoice(null);
      if (part.carriesText) {
        setText(storedText()); adoptMentions(storedMentions()); adoptReply(userId ? readDraft(userId, group)?.replyId : undefined); id.current = newId(); lastAttempt.current = null;
      }
      if (!part.part) setMissing([]);
    }
    if (waiting.current) {
      // The send belonged to a composer that has gone: this one only learns how it ended.
      waiting.current = false; setBusy(false); onBusyChange(uncertain.current);
      if (outcome === 'sent') onSent();
    }
  };
  followRef.current = follow;
  /** The uncertain message arrived, or the child gave it up: it leaves the draft. */
  const settleUncertain = () => {
    if (unsure.current) settleSend(userId, group, unsure.current, 'sent', '');
  };
  const checkSend = async () => {
    if (!uncertain.current || submitting.current || busy || !enabled || suspended) return;
    submitting.current = true; setBusy(true); onBusyChange(true);
    try {
      const checking = unsure.current!;
      const result = await api<{ state: string }>(`${path}/outgoing/${encodeURIComponent(checking.clientId)}`);
      // Settled even if the child has left the chat, so the draft never offers it again.
      if (result.state === 'confirmed') { settleSend(userId, group, checking, 'sent', ''); if (mounted.current) { celebrate(); onSent(); } }
      else if (result.state === 'failed') settleSend(userId, group, checking, 'not_sent');
      // Missing records cannot prove non-submission (for example after forgetting
      // a conversation). Neither an absent record nor an unknown result retries.
    } catch (e) { if (mounted.current) onError(e); }
    finally { submitting.current = false; if (mounted.current) { setBusy(false); onBusyChange(uncertain.current); } }
  };
  /** Only from the confirmation dialog: the child accepts that the message may arrive twice. */
  const resendAnyway = () => {
    if (!uncertain.current || submitting.current) return;
    const part = unsure.current?.part ?? '';
    setConfirmResend(false);
    uncertain.current = false; unsure.current = null;
    // A new identity, also for the stored draft: the server would refuse to submit the old one again while its outcome is unknown.
    id.current = newId(); lastAttempt.current = null;
    setSendUncertain(false); pending(null, id.current);
    if (part && part !== 'text' && part !== 'voice') setItems(previous => previous.map(i => i.key === part ? { ...i, clientId: newId() } : i));
    setResendTick(n => n + 1);
  };
  const send = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const ready = items.filter(i => !i.error);
    if (submitting.current || waiting.current || uncertain.current || busy || !available.current || recording || (!text.trim() && !ready.length && !voice)) return;
    typingNow.current?.stop();
    if (editing) {
      submitting.current = true; setBusy(true); onBusyChange(true);
      try {
        await api(`${path}/messages/${encodeURIComponent(editing.id)}`, 'PATCH', { text });
        if (mounted.current) onSent(); // Clearing the edit restores the draft that was there before it.
      } catch (error) { if (mounted.current) onError(error); }
      finally { submitting.current = false; if (mounted.current) { setBusy(false); onBusyChange(false); } }
      return;
    }
    // The other tab's change may not have been announced here yet (a frozen tab).
    if (userId && draftChangedElsewhere(userId, group)) { adopt(); return; }
    const first = voice ? null : ready[0]?.key ?? null;
    // Mentions go with the text (or the first file's caption); never with a recording.
    const mentioned = voice ? { text, mentions: [] } : mentionPayload(text, mentions);
    const previous = lastAttempt.current, draft = { text, mentions: JSON.stringify(mentioned.mentions), replyId: reply?.id, first, voice };
    // A stored draft is sent with its own identity, so another tab showing the same draft sends the
    // same message, which the server submits once (drafts.ts renews it on every change and settled send).
    const shared = userId ? shownSendId(userId, group) : undefined;
    if (shared) id.current = shared;
    // Every payload change gets a new identity after proven non-submission, including quote/attachment
    // dismissal and replacement recordings. A stored draft's own changes renew it already; what only this
    // tab holds (a recording, the file that carries the text) renews it here, for every tab.
    if (previous?.id === id.current && (previous.text !== text || previous.mentions !== draft.mentions || previous.replyId !== draft.replyId ||
      previous.first !== first || previous.voice !== voice)) {
      id.current = newId();
      if (shared) renewSendId(userId!, group, id.current);
    }
    lastAttempt.current = { id: id.current, ...draft };
    // One message for text or a recording; otherwise one per file, the text going with the first.
    const queue: (TrayItem | 'text' | 'voice')[] = voice ? ['voice'] : ready.length ? ready : ['text'];
    submitting.current = true; setBusy(true); onBusyChange(true);
    let sent = 0, current: SendPart | null = null;
    // Leaving the chat stops the queue after the message in flight; the rest wait in the tray.
    const left = () => `נשלחו ${sent} מתוך ${queue.length}. השאר מחכים כאן.`;
    try {
      for (const next of queue) {
        const carriesText = sent === 0;
        const part: SendPart = {
          clientId: carriesText ? id.current : (next as TrayItem).clientId,
          part: typeof next === 'string' ? next : next.key, carriesText, ...(carriesText ? { text } : {}),
          ...(typeof next === 'string' ? {} : { file: { name: next.file.name, size: next.file.size } }),
        };
        if (queue.length > 1) setProgress({ sent, total: queue.length });
        const withMentions = carriesText && mentioned.mentions.length > 0;
        let route = '/messages', body: unknown = withMentions
          ? { clientId: part.clientId, text: mentioned.text, replyId: reply?.id, mentions: mentioned.mentions }
          : { clientId: part.clientId, text, replyId: reply?.id };
        if (next !== 'text') {
          const form = new FormData();
          form.set('clientId', part.clientId);
          form.set('text', carriesText ? withMentions ? mentioned.text : text : '');
          if (carriesText && reply) form.set('replyId', reply.id);
          if (withMentions) form.set('mentions', JSON.stringify(mentioned.mentions));
          if (next === 'voice') {
            form.set('voice', 'true');
            form.set('file', voice!.ogg, 'voice.ogg');
          } else {
            if (next.sticker) form.set('sticker', 'true');
            form.set('file', next.file, next.file.name);
            const kind = next.sticker || caps.providerPreviews ? undefined : await attachmentPreviewKind(next.file);
            if (kind) form.set('preview', await makePreview(next.file, kind), 'preview.jpg');
          }
          route = '/media'; body = form;
        }
        if (!mounted.current) { if (sent) noteSend(userId, group, left()); return; }
        if (!beginSend(userId, group, part)) {
          // Another tab took the draft while this message was being prepared: follow it.
          submitting.current = false;
          adoptRef.current();
          if (sent) { setQueueNote(left()); onSent(); }
          return;
        }
        // Only a request that left the browser can have an unknown outcome.
        current = part;
        await api(path + route, 'POST', body);
        current = null; sent++;
        const more = sent < queue.length;
        settleSend(userId, group, part, 'sent', !mounted.current && more ? left() : undefined);
        if (!mounted.current) return;
      }
      clearDraft(true);
      celebrate();
      onSent();
    } catch (e) {
      // SEND_ID_CONFLICT is refused before any submission: the identity is another payload's (e.g. the
      // same draft sent from another tab with an attachment this tab lacks). This request was not sent,
      // and the identity's outcome stays that send's.
      const refused = !!current && (e as { code?: string }).code === 'SEND_ID_CONFLICT';
      const unknown = !!current && !refused && (e as { sendOutcome?: string }).sendOutcome !== 'not_submitted';
      const note = queue.length < 2 ? undefined : sent
        ? `נשלחו ${sent} מתוך ${queue.length}. ${unknown ? 'לא ברור אם הבא בתור נשלח.' : 'השאר מחכים כאן.'}`
        : unknown ? '' : 'שום קובץ עוד לא נשלח. הקבצים מחכים כאן.';
      // Settled whether or not the child is still in this chat.
      if (current) settleSend(userId, group, current, refused ? 'refused' : unknown ? 'unknown' : 'not_sent', note);
      else if (note !== undefined && mounted.current) setQueueNote(note);
      if (mounted.current) {
        if (sent) onSent();
        onError(e);
      }
    } finally {
      submitting.current = false;
      if (mounted.current) { setProgress(null); setBusy(false); onBusyChange(uncertain.current); }
    }
  };
  const stopRecording = () => {
    recorder.current?.state === 'recording' && recorder.current.stop();
    mediaStream.current?.getTracks().forEach((t) => t.stop());
    setRecording(false);
  };
  const record = async () => {
    if (!available.current || submitting.current || waiting.current || uncertain.current || recordPending) return;
    const support = voiceSupport(window);
    if (support !== 'supported') {
      onError(VOICE_SUPPORT_MESSAGE[support]);
      return;
    }
    setRecordPending(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia(VOICE_CONSTRAINTS);
      if (!mounted.current || !available.current || submitting.current || uncertain.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      mediaStream.current = stream;
      const r = new MediaRecorder(stream, VOICE_RECORDER_OPTIONS);
      recorder.current = r;
      chunks.current = [];
      cancelRecord.current = false;
      r.ondataavailable = (e) => {
        if (e.data.size) chunks.current.push(e.data);
        if (chunks.current.reduce((n, b) => n + b.size, 0) > Math.min(maxMedia, VOICE_MAX_BYTES)) {
          cancelRecord.current = true;
          stopRecording();
          onError('ההקלטה הגיעה למגבלת הגודל.');
        }
      };
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (!mounted.current || cancelRecord.current) return;
        const recording = new Blob(chunks.current, { type: r.mimeType });
        void finishVoice(recording).then(result => {
          if (!mounted.current || cancelRecord.current) return;
          if ('error' in result) onError(result.error);
          else setVoice({ ogg: result.ogg, recording });
        }, () => { if (mounted.current) onError('ההקלטה לא נשמרה כראוי בדפדפן הזה. אפשר לנסות שוב.'); });
      };
      r.onerror = () => {
        cancelRecord.current = true;
        stopRecording();
        onError('ההקלטה הופסקה. אפשר לנסות שוב.');
      };
      setSeconds(0);
      setRecording(true);
      r.start(500);
    } catch (e) {
      mediaStream.current?.getTracks().forEach((t) => t.stop());
      onError(
        (e as DOMException).name === 'NotAllowedError'
          ? 'אין הרשאה למיקרופון. אפשר לאשר אותה בהגדרות הדפדפן ולנסות שוב.'
          : 'לא הצלחנו להפעיל את המיקרופון. בדקו שהוא פנוי וזמין.',
      );
    } finally { if (mounted.current) setRecordPending(false); }
  };
  const ready = items.filter(i => !i.error);
  const hasPayload = !!text.trim() || !!ready.length || !!voice;
  const unsurePart = unsure.current?.part ?? '';
  const canResend = unsurePart === 'text' ? !!text.trim()
    : unsurePart === 'voice' ? !!voice
    : !!unsurePart && items.some(i => i.key === unsurePart);
  const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const draftShown = !!userId && !editing && (!!text.trim() || !!items.length);
  const pickFiles = (sticker: boolean) => {
    fileIsSticker.current = sticker;
    const el = fileInput.current;
    if (!el) return;
    el.accept = sticker ? '.webp,image/webp' : '*/*';
    el.multiple = !sticker;
    el.click();
  };
  return (
    <div className="composer-wrap" hidden={suspended} ref={wrap} data-keyboard={keyboard ? 'open' : undefined}
      style={keyboard ? ({ '--keyboard-inset': keyboard + 'px' } as React.CSSProperties) : undefined}>
      <ChatCelebration burst={burst} />
      {dragging && dropTarget && createPortal(
        <div className="composer-drop" aria-hidden="true"><Upload /><span>שחררו כאן כדי לצרף</span></div>, dropTarget)}
      <fieldset disabled={sendUncertain} className="composer-fields">
        {suggestionsOpen && (
          <div className="composer-mentions">
            {!members ? (
              <p className="composer-mentions__status" role="status">טוענים את חברי הקבוצה…</p>
            ) : (
              <ul id={listId} role="listbox" aria-label="אזכור של חבר או חברה בקבוצה">
                {options.map((member, i) => (
                  <li key={member.token} id={`${listId}-${i}`} role="option" aria-selected={i === Math.min(activeOption, options.length - 1)}
                    className={i === Math.min(activeOption, options.length - 1) ? 'is-active' : undefined}
                    // Keeps the focus in the text box, so typing goes on after the pick.
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => chooseMember(member)}>
                    <span className="composer-mentions__at" aria-hidden="true">@</span>
                    <bdi>{member.name}</bdi>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {editing ? (
          <div className="composer-bar">
            <span className="composer-bar__icon" aria-hidden="true"><Pencil /></span>
            <div className="composer-quote">
              <b>עריכת הודעה</b>
              <span>השינוי יופיע אצל כולם בשיחה.</span>
            </div>
            <IconButton label="ביטול העריכה" disabled={busy} onClick={clearEditing}><X /></IconButton>
          </div>
        ) : reply && (
          <div className="composer-bar">
            <div className="composer-quote">
              <b>תשובה ל־{reply.sender}</b>
              <span>{reply.text || 'קובץ מצורף'}</span>
            </div>
            <IconButton label="ביטול התשובה" disabled={busy} onClick={() => { replyRestore.current = undefined; clearReply(); }}><X /></IconButton>
          </div>
        )}
        {!editing && missing.length > 0 && (
          <div className="composer-note composer-note--missing">
            <span>הקבצים לא נשמרים אחרי רענון. צריך לצרף שוב: {missing.map(f => f.name).join(', ')}</span>
            <Button variant="quiet" onClick={() => setMissing([])}>הבנתי</Button>
          </div>
        )}
        {!editing && items.length > 0 && (
          <ul className="composer-tray" ref={tray} aria-label={`קבצים מצורפים: ${items.length}`}>
            {items.map(item => <TrayEntry key={item.key} item={item} unsure={sendUncertain && unsurePart === item.key} sizeLabel={sizeLabel} disabled={busy} onRemove={() => removeItem(item.key)} />)}
          </ul>
        )}
        {!editing && voice && !recording && (
          <div className="composer-voice">
            <Mic aria-hidden="true" />
            <audio controls src={preview} aria-label="הקלטה לפני שליחה" />
            <IconButton label="מחיקת ההקלטה" disabled={busy} onClick={() => setVoice(null)}><Trash2 /></IconButton>
          </div>
        )}
        {waiting.current && busy && <p className="composer-note" role="status">ההודעה הקודמת עוד בדרך. אפשר יהיה לשלוח כשנדע שהגיעה.</p>}
        {progress && <p className="composer-note" role="status">שולחים {progress.sent + 1} מתוך {progress.total}…</p>}
        {queueNote && !progress && <p className="composer-note" role="status">{queueNote}</p>}
        {emojiOpen && <EmojiStickerPicker recentEmojis={recentEmojis}
          favoriteStickerIds={favoriteStickerIds}
          onFavoriteStickerToggle={id => setFavoriteStickerIds(previous => previous.includes(id) ? previous.filter(value => value !== id) : [...previous, id].slice(-100))}
          onClose={() => setEmojiOpen(false)}
          onEmoji={emoji => {
            if (!enabled || busy || voice) return;
            const inserted = insertEmoji(text, emoji, input.current?.selectionStart ?? null, input.current?.selectionEnd ?? null);
            if (inserted.text.length > 12000) return;
            changeText(inserted.text, inserted.caret); setRecentEmojis(previous => rememberEmoji(previous, emoji));
            id.current = newId(); setEmojiOpen(false);
            requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(inserted.caret, inserted.caret); });
          }}
          stickers={!editing && caps.sticker ? availableStickers : []}
          onSticker={!editing && caps.sticker ? item => void chooseSticker(item.id) : undefined}
          onUploadSticker={!editing && caps.sticker ? () => {
            if (!enabled || busy) return;
            setEmojiOpen(false); pickFiles(true);
          } : undefined} />}
        <Menu open={attachOpen} onClose={() => setAttachOpen(false)} anchor={attachButton} label="צירוף"
          header={<p className="composer-limits">עד {limitLabel} לקובץ, עד {TRAY_LIMIT} קבצים בכל פעם. הודעה קולית עד {Math.round(VOICE_MAX_SECONDS / 60)} דקות.</p>}
          items={[
            ...(canAttach ? [{ id: 'files', label: 'תמונות, סרטונים או מסמכים', icon: <Paperclip />, onSelect: () => pickFiles(false) }] : []),
            ...(caps.sticker ? [{ id: 'sticker', label: 'מדבקה מקובץ WebP', icon: <Sticker />, onSelect: () => pickFiles(true) }] : []),
            ...(caps.polls?.create ? [{ id: 'poll', label: 'סקר', icon: <ListChecks />, onSelect: () => setPollOpen(true) }] : []),
          ]} />
        {caps.polls?.create && <PollSheet open={pollOpen && enabled} group={group} senderLabel={senderLabel}
          onClose={() => { setPollOpen(false); requestAnimationFrame(() => attachButton.current?.focus()); }}
          onSent={() => { celebrate(); onSent(); }} onError={onError} />}
        <input
          type="file"
          hidden
          ref={fileInput}
          accept="*/*"
          multiple
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            addFiles(fileIsSticker.current ? files.slice(0, 1) : files, fileIsSticker.current);
            e.target.value = '';
            e.target.accept = '*/*';
            e.target.multiple = true;
            requestAnimationFrame(() => input.current?.focus());
          }}
        />
        <form className="composer" onSubmit={send}>
          {recording ? (
            <div className="composer-recording" role="group" aria-label="הקלטה">
              <IconButton
                label="ביטול ההקלטה"
                onClick={() => {
                  cancelRecord.current = true;
                  stopRecording();
                }}
              >
                <Trash2 />
              </IconButton>
              <span className="composer-recording__dot" aria-hidden="true" />
              <span className={'composer-recording__time' + (seconds >= VOICE_MAX_SECONDS - 10 ? ' is-near' : '')}>
                <span className="sr-only">מקליטים, </span>
                <bdi dir="ltr">{clock(seconds)}</bdi>
                <span className="composer-recording__max"> / <bdi dir="ltr">{clock(VOICE_MAX_SECONDS)}</bdi></span>
              </span>
              <span className="composer-recording__bars" aria-hidden="true"><i /><i /><i /><i /><i /></span>
              <IconButton variant="filled" label="סיום ההקלטה" onClick={stopRecording}><Square /></IconButton>
            </div>
          ) : (
            <>
              <div className="composer-box">
                <IconButton
                  label="אימוג׳י ומדבקות"
                  disabled={!enabled || busy}
                  pressed={emojiOpen}
                  onClick={() => {
                    setEmojiOpen(!emojiOpen);
                    setAttachOpen(false);
                  }}
                >
                  <Smile />
                </IconButton>
                <textarea
                  ref={input}
                  aria-label={editing ? 'עריכת ההודעה' : 'כתיבת הודעה'}
                  dir="auto"
                  rows={1}
                  placeholder={enabled ? 'הודעה' : 'ממתינים לחיבור…'}
                  maxLength={12000}
                  disabled={!enabled || busy || !!voice}
                  value={text}
                  enterKeyHint={coarsePointer() ? 'enter' : 'send'}
                  aria-autocomplete={mentionable ? 'list' : undefined}
                  aria-controls={suggestionsOpen ? listId : undefined}
                  aria-activedescendant={suggestionsOpen && options.length ? `${listId}-${Math.min(activeOption, options.length - 1)}` : undefined}
                  onSelect={(e) => {
                    // The caret never rests inside a mention: it is one token.
                    const el = e.currentTarget;
                    if (el.selectionStart !== el.selectionEnd) return;
                    const at = snapCaret(el.selectionStart, mentionsNow.current);
                    if (at !== el.selectionStart) el.setSelectionRange(at, at);
                    followCaret(el.value, at, mentionsNow.current);
                  }}
                  onChange={(e) => {
                    changeText(e.target.value, e.target.selectionStart ?? undefined);
                    id.current = newId();
                    if (sendsTyping) typingNow.current?.input(!!e.target.value);
                  }}
                  onBlur={() => { setSuggest(null); typingNow.current?.stop(); }}
                  onPaste={(e) => {
                    // A pasted image joins the tray; pasted text (even with a picture of it) stays text.
                    const files = [...e.clipboardData.files];
                    if (!files.length || e.clipboardData.getData('text/plain').trim() || editing) return;
                    e.preventDefault();
                    addFiles(files);
                  }}
                  onKeyDown={(e) => {
                    if (suggestionsOpen) {
                      // Suggestions: arrows move, Enter or Tab picks, Escape closes (§5.3).
                      const count = options.length;
                      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dismissedMention.current = suggest!.start; setSuggest(null); return; }
                      if (count && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                        e.preventDefault();
                        setActiveOption((i) => (Math.min(i, count - 1) + (e.key === 'ArrowDown' ? 1 : count - 1)) % count);
                        return;
                      }
                      if (count && (e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        chooseMember(options[Math.min(activeOption, count - 1)]);
                        return;
                      }
                    }
                    // Keyboards: Enter sends and Shift+Enter is a new line. Touch: Enter is a new line.
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !coarsePointer()) {
                      e.preventDefault();
                      void send();
                    }
                  }}
                />
                {!editing && (canAttach || caps.sticker || caps.polls?.create) && (
                  <IconButton
                    ref={attachButton}
                    label={caps.polls?.create ? 'צירוף קובץ או סקר' : 'צירוף קבצים'}
                    aria-haspopup="menu"
                    aria-expanded={attachOpen}
                    disabled={!enabled || busy || !!voice}
                    onClick={() => {
                      setAttachOpen(!attachOpen);
                      setEmojiOpen(false);
                    }}
                  >
                    <Paperclip />
                  </IconButton>
                )}
              </div>
              {hasPayload || editing || !caps.audio ? (
                <IconButton
                  type="submit"
                  variant="filled"
                  className="send-button"
                  label={editing ? 'שמירת העריכה' : ready.length > 1 ? `שליחת ${ready.length} קבצים` : 'שליחה'}
                  disabled={busy || !enabled || !hasPayload}
                >
                  {busy ? <Spinner /> : editing ? <Check /> : <SendHorizontal className="flip" />}
                </IconButton>
              ) : (
                <IconButton
                  variant="filled"
                  className="mic-button"
                  label={recordPending ? 'מבקשים גישה למיקרופון' : `הקלטת הודעה קולית, עד ${Math.round(VOICE_MAX_SECONDS / 60)} דקות`}
                  disabled={!enabled || busy || recordPending}
                  onClick={() => void record()}
                >
                  {recordPending ? <Spinner /> : <Mic />}
                </IconButton>
              )}
            </>
          )}
        </form>
      </fieldset>
      {sendUncertain && (
        <Banner tone="warning" live="polite" className="composer-uncertain" title="לא ברור אם ההודעה נשלחה"
          action={<div className="composer-uncertain__actions">
            <Button variant="secondary" loading={busy} disabled={!enabled} onClick={() => void checkSend()}>לבדוק שוב</Button>
            {canResend && <Button variant="quiet" disabled={busy || !enabled} onClick={() => setConfirmResend(true)}>שליחה מחדש בכל זאת</Button>}
            <Button variant="quiet" disabled={busy} onClick={() => { settleUncertain(); clearEditing(); onBusyChange(false); }}>סגירה בלי לשלוח שוב</Button>
          </div>}>
          ייתכן שהיא כבר הגיעה. הטיוטה שמורה, והיא לא תישלח שוב בלי אישור שלך.
        </Banner>
      )}
      <Dialog open={confirmResend} onClose={() => setConfirmResend(false)} title="לשלוח שוב בכל זאת?"
        actions={<>
          <Button onClick={() => setConfirmResend(false)}>ביטול</Button>
          <Button variant="primary" onClick={resendAnyway}>שליחה מחדש</Button>
        </>}>
        <ul>
          <li>אם ההודעה כבר הגיעה, היא תופיע בשיחה פעמיים.</li>
          <li>אפשר קודם ללחוץ על ״לבדוק שוב״.</li>
        </ul>
      </Dialog>
      <div className="composer-hint">
        <span>{draftShown ? 'הטיוטה נשמרת לשיחה הזו' : ''}</span>
        <span className="composer-hint__keys"><bdi><kbd>Enter</kbd></bdi> שולח, <bdi><kbd>Shift+Enter</kbd></bdi> שורה חדשה</span>
      </div>
    </div>
  );
}

/** Touch screens: Enter adds a line, and the hint about keys is not shown. */
function coarsePointer() {
  return typeof matchMedia === 'function' && matchMedia('(hover: none) and (pointer: coarse)').matches;
}

/** One tray file: a 72px thumbnail for images, a chip with name and size otherwise, or the reason it cannot be sent. */
function TrayEntry({ item, unsure, sizeLabel, disabled, onRemove }: { item: TrayItem; unsure: boolean; sizeLabel: (bytes: number) => string; disabled: boolean; onRemove: () => void }) {
  const [thumb, setThumb] = useState('');
  // A file that may already have arrived is never shown as an ordinary file waiting to go.
  const image = !item.error && !unsure && /^image\/(png|jpeg|webp|gif)$/.test(item.file.type);
  useEffect(() => {
    if (!image) return;
    const url = URL.createObjectURL(item.file);
    setThumb(url);
    return () => URL.revokeObjectURL(url);
  }, [item.file, image]);
  const name = item.sticker ? 'מדבקה' : item.file.name;
  return (
    <li className={'composer-tray__item' + (image ? ' is-thumb' : '') + (item.error ? ' is-error' : '') + (unsure ? ' is-unsure' : '')}>
      {image ? (
        thumb ? <img src={thumb} alt={name} /> : <span className="composer-tray__ph" aria-hidden="true" />
      ) : (
        <>
          <FileText aria-hidden="true" />
          <span className="composer-tray__text">
            <span className="composer-tray__name"><bdi>{name}</bdi></span>
            <small>{item.error ? <><X aria-hidden="true" /> {item.error}</> : unsure ? 'לא ברור אם נשלח' : sizeLabel(item.file.size)}</small>
          </span>
        </>
      )}
      <IconButton className="composer-tray__remove" label={`הסרת ${name}`} disabled={disabled} onClick={onRemove}><X /></IconButton>
    </li>
  );
}
