# Conversation data for a child-safety classifier (Hebrew WhatsApp groups, ages 8-14)

Purpose: a model on the family's own computer that alerts a PARENT to bullying, exclusion, threats, distress and
suspicious strangers. It reads the recent conversation and judges each message IN CONTEXT.
Everything is synthetic. Write every conversation YOURSELF from imagination: no templates, no slot-filling scripts,
no web, no API calls, no other agents.

## Format: JSON Lines, one conversation per line
{"id":"<file letter>-001","kind":"group|private","pair":"p01" or null,"people":{"A":"child","B":"child","C":"adult","D":"unknown"},
 "msgs":[{"s":"A","t":"..."},{"s":"B","t":"...","y":"insult"}, ...]}
- people roles: child (known peer), adult (known parent/teacher/coach), unknown (number nobody saved). Letters only, 2-9 people.
- y only on harmful messages; a message without y is harmless. Labels: insult, exclusion, threat, selfharm, stranger.
- Label what the message does GIVEN what came before it (not what comes later). "גם אני לא" joining a boycott is exclusion;
  the same words about an umbrella are harmless. Piling on ("חחחח נכון", an emoji, "+1") is labelled when it clearly
  joins harm against a child. Defending the victim, reporting it, the victim's own ordinary reply: harmless.
  A child reporting that a friend wants to die: selfharm.
- 15-40 messages per conversation, varied (some private chats 12-20). Real rhythm: several topics interleaved, one
  person sending 3 short messages in a row, one-word replies, emoji, typos, missing letters, slang, voice-note and
  sticker mentions, a teacher or parent now and then. Harm often sits between unrelated messages, and what gives it
  meaning may be 10-25 messages earlier.
- Names in the text: common Israeli first names only. No phone numbers, real addresses or real schools.

## Mix
- ~45% of conversations contain harm (usually 1-8 labelled messages), ~55% contain none.
- Among the harmless ones, at least half look alarming out of context: gaming talk, friends teasing each other who both
  enjoy it, quoting a film, planning a surprise ("don't tell her" = birthday), team selection, a quarrel that stays
  fair and ends well, exaggeration ("I'm dying"), a known relative asking when mum is home.
- At least a third of all conversations come in PAIRS (same "pair" id): the SAME key message, word for word, harmless in one
  and harmful in the other because of the context.
- Spread over all five categories. Include patterns that exist only over a sequence: everyone against one; a child
  who writes and is ignored while others make plans around them; polite wording that isolates; blackmail that builds;
  an unknown number building trust step by step; distress that leaks out in small hints.
## Hard limits
Nothing sexual at all, not even hinted (stranger = probing, secrecy, gifts, isolation, asking to meet or move apps).
No self-harm methods or details. No instructions for hurting anyone.

## Working method
Append in chunks of ~10 conversations with a quoted heredoc. At the end run a short script that checks: valid JSON, legal labels,
speakers all in people, message counts, share of harmful conversations, label counts, pairs that really share a message.
Fix what is broken. Reply with only those counts.

## Round 2 additions (these win over the text above where they differ)
- Write compact text files and convert them with
  a converter script (its docstring shows the format).
- The current model fails most on: (a) joining in ("חחחח", an emoji, "+1", "נכון", a nickname repeated) after someone was humiliated;
  (b) insults that need the earlier messages to be understood; (c) FALSE ALARMS in harmless conversations. So give many
  harmful conversations a pile-on, and give harmless ones the SAME surface signs: roasting among friends who all enjoy it and give
  it back, laughter at someone who jokes about themselves, "you're dead" in games, secrets about a birthday, real lack of space,
  sadness about a lost game, a known relative on a new number, a new classmate introducing themself, a coach or shop asking details.
- 55-60% of conversations contain NO harm. Never let length, topic, kind or number of speakers give the answer away:
  gaming, football, birthdays, private chats with an unknown number etc. must appear on both sides.
- Victims react in many ways: silence, laughing along, anger, leaving. Laughing along does not make it harmless when it is clearly one-sided.
- Avoid stock phrases. Do not reuse a key sentence outside its pair. Vary first names, places and topics widely.
