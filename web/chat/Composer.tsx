import React, { useState, useEffect, useRef } from 'react';
import { Check, LoaderCircle, LockKeyhole, Mic, Paperclip, Pencil, Reply, Send, Smile, Square, Sticker, Trash2, X } from 'lucide-react';
import type { Capabilities } from '../../src/connectors/types';
import { VOICE_MAX_BYTES, VOICE_MAX_SECONDS } from '../../src/opus';
import type { PublicMessage } from '../../src/service';
import { api } from '../api';
import { ChatCelebration, useChatCelebration } from '../ChatCelebrationView';
import { newClientId as newId } from '../clientId';
import { insertEmoji, rememberEmoji } from '../emojiSelection';
import { LazyEmojiStickerPicker as EmojiStickerPicker } from '../LazyEmojiStickerPicker';
import { attachmentPreviewKind, makePreview } from '../mediaPreview';
import { loadStickerFile } from '../stickerFile';
import { LegacyIconButton as IconButton } from '../ui/legacy';
import { VOICE_CONSTRAINTS, VOICE_RECORDER_OPTIONS, VOICE_SUPPORT_MESSAGE, finishVoice, voiceSupport } from '../voiceRecording';

/** A finished recording: the Ogg Opus message to send and the recorder's WebM to listen back to. */
type Voice = { ogg: Blob; recording: Blob };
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
}) {
  const [text, setText] = useState(''),
    [busy, setBusy] = useState(false),
    [sendUncertain, setSendUncertain] = useState(false),
    [emojiOpen, setEmojiOpen] = useState(false),
    [recentEmojis, setRecentEmojis] = useState<string[]>([]),
    [favoriteStickerIds, setFavoriteStickerIds] = useState<string[]>([]),
    [attachOpen, setAttachOpen] = useState(false),
    [file, setFile] = useState<File | null>(null),
    [sticker, setSticker] = useState(false),
    [recording, setRecording] = useState(false),
    [recordPending, setRecordPending] = useState(false),
    [voice, setVoice] = useState<Voice | null>(null),
    [seconds, setSeconds] = useState(0),
    [preview, setPreview] = useState(''),
    [stickerPreview, setStickerPreview] = useState('');
  const input = useRef<HTMLTextAreaElement>(null),
    fileInput = useRef<HTMLInputElement>(null),
    fileIsSticker = useRef(false),
    recorder = useRef<MediaRecorder | null>(null),
    mediaStream = useRef<MediaStream | null>(null),
    chunks = useRef<Blob[]>([]),
    id = useRef(newId()),
    lastAttempt = useRef<{ id: string; text: string; replyId?: string; file: File | null; voice: Voice | null; sticker: boolean } | null>(null),
    typingAt = useRef(0),
    mounted = useRef(true),
    cancelRecord = useRef(false),
    stickerRequest = useRef<AbortController | null>(null),
    submitting = useRef(false),
    uncertain = useRef(false),
    copiedEdit = useRef(false),
    available = useRef(enabled && !suspended);
  available.current = enabled && !suspended && !sendUncertain;
  const { burst, celebrate } = useChatCelebration(effects, flair, group);
  const path = '/groups/' + encodeURIComponent(group);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      onBusyChange(false);
      stickerRequest.current?.abort();
      cancelRecord.current = true;
      recorder.current?.state === 'recording' && recorder.current.stop();
      mediaStream.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  useEffect(() => {
    if (suspended) {
      if (editing || copiedEdit.current) setText(''); // Never retain copied message content through permission checks.
      stopRecording();
      setEmojiOpen(false); setAttachOpen(false);
    }
  }, [suspended]);
  useEffect(() => {
    if (uncertain.current) return;
    if (editing) {
      copiedEdit.current = true;
      setText(
        editing.authorLabel && editing.text.startsWith(editing.authorLabel + ': ')
          ? editing.text.slice(editing.authorLabel.length + 2)
          : editing.text,
      );
      setFile(null);
      setSticker(false);
      setVoice(null);
      input.current?.focus();
    } else if (copiedEdit.current) {
      copiedEdit.current = false;
      setText('');
    }
  }, [editing]);
  useEffect(() => {
    if (reply) input.current?.focus();
  }, [reply]);
  useEffect(() => {
    if (!text && input.current) input.current.style.height = 'auto';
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
  useEffect(() => {
    if (!file || !sticker) { setStickerPreview(''); return; }
    const url = URL.createObjectURL(file); setStickerPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file, sticker]);
  useEffect(() => { stickerRequest.current?.abort(); }, [enabled, editing, caps.sticker]);
  const availableStickers = [...new Map(messages.filter(m => m.groupId === group && m.kind === 'sticker' && !m.deleted && m.mediaId)
    .map(m => [m.mediaId!, { id: m.mediaId!, url: `/api/groups/${encodeURIComponent(group)}/media/${encodeURIComponent(m.mediaId!)}`, label: m.text || `מדבקה מאת ${m.sender}` }])).values()];
  const chooseSticker = async (mediaId: string) => {
    if (!available.current || busy || editing || !caps.sticker || !availableStickers.some(s => s.id === mediaId)) return;
    const controller = new AbortController();
    stickerRequest.current?.abort(); stickerRequest.current = controller;
    setEmojiOpen(false); setBusy(true); onBusyChange(true);
    try {
      const chosen = await loadStickerFile(availableStickers.find(s => s.id === mediaId)!, maxMedia, controller.signal);
      if (!mounted.current || controller.signal.aborted) return;
      setFile(chosen); setVoice(null); setSticker(true); id.current = newId();
    } catch (e) {
      if (mounted.current && !controller.signal.aborted) onError(e);
    } finally { if (mounted.current && stickerRequest.current === controller) { setBusy(false); onBusyChange(false); } }
  };
  const clearDraft = () => {
    setText(''); setFile(null); setVoice(null); setSticker(false);
    uncertain.current = false; setSendUncertain(false); lastAttempt.current = null; id.current = newId();
  };
  const checkSend = async () => {
    if (!uncertain.current || submitting.current || busy || !enabled || suspended) return;
    submitting.current = true; setBusy(true); onBusyChange(true);
    try {
      const result = await api<{ state: string }>(`${path}/outgoing/${encodeURIComponent(id.current)}`);
      if (!mounted.current) return;
      if (result.state === 'confirmed') { clearDraft(); celebrate(); onSent(); }
      else if (result.state === 'failed') { uncertain.current = false; setSendUncertain(false); }
      // Missing records cannot prove non-submission (for example after forgetting
      // a conversation). Neither an absent record nor an unknown result retries.
    } catch (e) { if (mounted.current) onError(e); }
    finally { submitting.current = false; if (mounted.current) { setBusy(false); onBusyChange(uncertain.current); } }
  };
  const send = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (submitting.current || uncertain.current || busy || !available.current || recording || (!text.trim() && !file && !voice)) return;
    if (!editing) {
      const previous = lastAttempt.current, draft = { text, replyId: reply?.id, file, voice, sticker };
      // Every payload change gets a new identity after proven non-submission,
      // including quote/attachment dismissal and replacement recordings.
      if (previous?.id === id.current && (previous.text !== text || previous.replyId !== draft.replyId ||
        previous.file !== file || previous.voice !== voice || previous.sticker !== sticker)) id.current = newId();
      lastAttempt.current = { id: id.current, ...draft };
    }
    submitting.current = true; setBusy(true); onBusyChange(true);
    // Only a request that left the browser can have an unknown outcome.
    let requested = false;
    try {
      if (editing) {
        requested = true;
        await api(`${path}/messages/${encodeURIComponent(editing.id)}`, 'PATCH', { text });
      } else if (file || voice) {
        const form = new FormData();
        form.set('clientId', id.current);
        form.set('text', text);
        if (reply) form.set('replyId', reply.id);
        if (sticker) form.set('sticker', 'true');
        if (voice) {
          form.set('voice', 'true');
          form.set('file', voice.ogg, 'voice.ogg');
        } else {
          form.set('file', file!, file!.name);
          const kind = sticker || caps.providerPreviews ? undefined : await attachmentPreviewKind(file!);
          if (kind) form.set('preview', await makePreview(file!, kind), 'preview.jpg');
        }
        requested = true;
        await api(path + '/media', 'POST', form);
      } else {
        requested = true;
        await api(path + '/messages', 'POST', { clientId: id.current, text, replyId: reply?.id });
      }
      if (!mounted.current) return;
      clearDraft();
      if (!editing) celebrate();
      onSent();
    } catch (e) {
      if (mounted.current) {
        if (!editing && requested && (e as { sendOutcome?: string }).sendOutcome !== 'not_submitted') {
          uncertain.current = true; setSendUncertain(true); setEmojiOpen(false); setAttachOpen(false);
        }
        onError(e);
      }
    } finally {
      submitting.current = false;
      if (mounted.current) { setBusy(false); onBusyChange(uncertain.current); }
    }
  };
  const stopRecording = () => {
    recorder.current?.state === 'recording' && recorder.current.stop();
    mediaStream.current?.getTracks().forEach((t) => t.stop());
    setRecording(false);
  };
  const record = async () => {
    if (!available.current || submitting.current || uncertain.current || recordPending) return;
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
  return (
    <div className="composer-wrap" hidden={suspended}>
      <ChatCelebration burst={burst} />
      <fieldset disabled={sendUncertain} style={{ display: 'contents' }}>
      {reply && !editing && (
        <div className="reply-preview">
          <Reply size={18} />
          <div>
            <b>בתשובה ל־{reply.sender}</b>
            <span>{reply.text || 'קובץ מצורף'}</span>
          </div>
          <IconButton label="ביטול מענה" disabled={busy} onClick={clearReply}>
            <X size={17} />
          </IconButton>
        </div>
      )}
      {editing && (
        <div className="reply-preview">
          <Pencil size={18} />
          <b>עריכת הודעה</b>
          <IconButton
            label="ביטול עריכה"
            disabled={busy}
            onClick={() => {
              clearEditing();
              setText('');
            }}
          >
            <X size={17} />
          </IconButton>
        </div>
      )}
      {file && (
        <div className="attachment-preview">
          {stickerPreview ? <img src={stickerPreview} alt="תצוגה מקדימה של המדבקה לפני שליחה" width={72} height={72} style={{ objectFit: 'contain' }} /> : <Paperclip size={18} />}
          {file.name}
          <span>{(file.size / 1024 ** 2).toFixed(1)} MB</span>
          <IconButton label="הסרת קובץ" disabled={busy} onClick={() => { setFile(null); setSticker(false); }}>
            <X size={17} />
          </IconButton>
        </div>
      )}
      {voice && (
        <div className="attachment-preview">
          <Mic size={18} />
          <audio controls src={preview} />
          <IconButton label="מחיקת הקלטה" disabled={busy} onClick={() => setVoice(null)}>
            <Trash2 size={18} />
          </IconButton>
        </div>
      )}
      {emojiOpen && <EmojiStickerPicker recentEmojis={recentEmojis}
        favoriteStickerIds={favoriteStickerIds}
        onFavoriteStickerToggle={id => setFavoriteStickerIds(previous => previous.includes(id) ? previous.filter(value => value !== id) : [...previous, id].slice(-100))}
        onClose={() => setEmojiOpen(false)}
        onEmoji={emoji => {
          if (!enabled || busy || voice) return;
          const inserted = insertEmoji(text, emoji, input.current?.selectionStart ?? null, input.current?.selectionEnd ?? null);
          if (inserted.text.length > 12000) return;
          setText(inserted.text); setRecentEmojis(previous => rememberEmoji(previous, emoji));
          id.current = newId(); setEmojiOpen(false);
          requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(inserted.caret, inserted.caret); });
        }}
        stickers={!editing && caps.sticker ? availableStickers : []}
        onSticker={!editing && caps.sticker ? item => void chooseSticker(item.id) : undefined}
        onUploadSticker={!editing && caps.sticker ? () => {
          if (!enabled || busy) return;
          fileIsSticker.current = true; if (fileInput.current) fileInput.current.accept = '.webp';
          fileInput.current?.click(); setEmojiOpen(false);
        } : undefined} />}
      {attachOpen && (
        <div className="composer-popover attach-menu">
          {(caps.image || caps.video || caps.document) && (
            <button
              onClick={() => {
                fileIsSticker.current = false;
                if (fileInput.current) fileInput.current.accept = '*/*';
                fileInput.current?.click();
                setAttachOpen(false);
              }}
            >
              <Paperclip size={19} />
              תמונה, סרטון או מסמך
            </button>
          )}
          {caps.sticker && (
            <button
              onClick={() => {
                fileIsSticker.current = true;
                if (fileInput.current) fileInput.current.accept = '.webp';
                fileInput.current?.click();
                setAttachOpen(false);
              }}
            >
              <Sticker size={19} />
              מדבקה מקובץ WebP
            </button>
          )}
          <small>עד {Math.round(maxMedia / 1024 ** 2)} MB לקובץ</small>
        </div>
      )}
      <input
        type="file"
        hidden
        ref={fileInput}
        accept="*/*"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            if (f.size > maxMedia) onError('הקובץ גדול מהמותר. בחרו קובץ קטן יותר.');
            else {
              setFile(f);
              setSticker(fileIsSticker.current);
              setVoice(null);
              id.current = newId();
            }
          }
          e.target.value = '';
          e.target.accept = '*/*';
        }}
      />
      <form className="composer" onSubmit={send}>
        {recording ? (
          <div className="recording">
            <span className="recording-dot" />
            מקליטים{' '}
            <b dir="ltr">
              {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
            </b>
            <span className="waveform">▂ ▆ ▃ █ ▅ ▂ ▇ ▃</span>
            <IconButton
              label="ביטול הקלטה"
              onClick={() => {
                cancelRecord.current = true;
                stopRecording();
              }}
            >
              <Trash2 size={20} />
            </IconButton>
            <button type="button" className="stop-record" onClick={stopRecording}>
              <Square size={15} />
              סיום
            </button>
          </div>
        ) : (
          <>
            <IconButton
              label="אימוג׳ים"
              disabled={!enabled || busy}
              onClick={() => {
                setEmojiOpen(!emojiOpen);
                setAttachOpen(false);
              }}
            >
              <Smile size={23} />
            </IconButton>
            <textarea
              ref={input}
              aria-label={editing ? 'עריכת ההודעה' : 'כתיבת הודעה'}
              dir="auto"
              rows={1}
              placeholder={enabled ? 'משהו קטן לשתף…' : 'ממתינים לחיבור…'}
              maxLength={12000}
              disabled={!enabled || busy || !!voice}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                id.current = newId();
                e.target.style.height = 'auto';
                e.target.style.height = Math.min(130, e.target.scrollHeight) + 'px';
                if (caps.typing && Date.now() - typingAt.current > 4000) {
                  typingAt.current = Date.now();
                  void api(path + '/typing', 'POST', { active: !!e.target.value }).catch(() => {});
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            {!editing && (caps.image || caps.video || caps.document || caps.sticker) && (
              <IconButton
                label="צירוף קובץ"
                disabled={!enabled || busy || !!voice}
                onClick={() => {
                  setAttachOpen(!attachOpen);
                  setEmojiOpen(false);
                }}
              >
                <Paperclip size={22} />
              </IconButton>
            )}
            {text.trim() || file || voice || editing ? (
              <button
                className="send-button"
                aria-label={editing ? 'שמירת עריכה' : 'שליחת הודעה'}
                disabled={busy || !enabled}
              >
                {busy ? (
                  <LoaderCircle className="spin" size={21} />
                ) : editing ? (
                  <Check size={23} />
                ) : (
                  <Send size={21} />
                )}
              </button>
            ) : caps.audio ? (
              <IconButton
                className="mic-button"
                label="הקלטת הודעה קולית"
                disabled={!enabled || busy}
                onClick={() => void record()}
              >
                <Mic size={23} />
              </IconButton>
            ) : null}
          </>
        )}
      </form>
      </fieldset>
      {sendUncertain && <div className="send-resolution" role="status">
        <p>ייתכן שההודעה נשלחה. הטיוטה נשמרה, ולא נשלח אותה שוב בלי אישור שלא הוגשה.</p>
        <button type="button" disabled={busy || !enabled} onClick={() => void checkSend()}>בדיקת מצב השליחה</button>
        <button type="button" disabled={busy} onClick={() => { clearDraft(); clearReply(); clearEditing(); onBusyChange(false); }}>סגירת הטיוטה בלי לשלוח שוב</button>
      </div>}
      <div className="composer-foot">
        <span>אפשר פשוט להיות בקשר.</span>
        <span>
          <LockKeyhole size={10} /> נועלים כשיוצאים
        </span>
      </div>
    </div>
  );
}
