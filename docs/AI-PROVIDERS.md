# A second opinion from an AI the family has

Optional, off by default, parent only. A parent connects an AI they already use; Yahad can
then ask it whether one suspicious message is really a concern. **Nothing calls it yet**:
the word alerts in `src/safety` are unchanged. When a caller is added, also update the
"not used yet" sentence in `web/parent/AiSettings.tsx`, and show the screen in the settings menu
again: until then `web/parent/Settings.tsx` lists it only for a family that already connected one.

The screen leads with a key or a server at home. Installed programs and subscriptions are
under a closed "מתקדם" section with a warning, because the companies' terms are unclear about
this use. It also says that Yahad's own alerts, checked on the computer, are the main ones and
need no AI. Today those are the word alerts and "show my parent"; keep that text true.

## For the caller

`createApp()` returns `ai` (`AiConnections`, `src/ai/service.ts`):

```ts
const result = await ai.classify(familyId, {
  messages: [                                   // oldest first, up to 12 are used
    { sender: jidA, text: '...' },
    { sender: jidB, text: '...', suspicious: true }, // exactly one: the message to judge
  ],
  people: [{ id: jidA, names: ['Dana Cohen'] }], // every known name, so it can be replaced
});
// { ok: true, answer: { concern, kind, certainty } } | { ok: false, reason }
```

- It never throws and takes up to 90 seconds. Do not hold a transaction or delivery for it.
- `ok: false` means "no answer". Go on exactly as if the feature did not exist.
- Do not let `concern: false` erase what the local detector found: a message can try to talk
  the AI into saying so. Use it to order or soften, not to hide.
- Kinds match the local model's labels: insult, exclusion, threat, selfharm, stranger, none.
- Pass children's and participants' names in `people`. A name that is not passed is sent.
- Check that the child's alerts and the message still exist after the wait.

## What is sent and kept

People become letters; links, e-mail addresses and numbers of 7 digits or more become
placeholders; each text is cut at 600 characters. No ids, times, chat titles or family names.
The rest of the text is sent as written and may still identify someone.

The connection is one row in `ai_connections` (additive; `DATABASE_SCHEMA` unchanged). The
key is sealed with the master key, like the WhatsApp credentials, and is in encrypted backups
in the same way. A program's sign-in is in `DATA_DIR/ai/<family>/`, which backups do not
include: sign in again after a restore. Disconnecting deletes both. Texts, prompts, keys and
company replies are never logged or kept, only a reason such as `quota`.

Limits: one question at a time, 10 a minute, 200 a day per family, 15 minutes' pause after a
lasting fault. The answer has no free text and is checked strictly; anything else is no answer.

## Installed programs

Claude Code, Codex and OpenCode are agents with a shell. They run without a shell in between,
in an empty temporary folder, with a small environment, the text on stdin, a 90 second limit
for the whole process group and an output cap. Tools, MCP servers, hooks, memory, project
and user settings are off (`src/ai/cli.ts`).

The arguments are not trusted alone. Before a program is used, and again whenever its file
changes, Yahad runs it the same way against a listener on 127.0.0.1 with a made-up key and
reads which tools it offers its model. Any unexpected tool: the program is not used (`unsafe`).
This was needed: Codex keeps file editing and a script runner on whatever the feature switches
say, and only a model catalogue of our own removes them. What remains there is
`request_user_input`, a question to a person who is not present.

Checked on Linux x64 on 2026-12-22 with Claude Code 2.1.356, Codex 0.179.0 and OpenCode
1.19.6 (the minimum versions). Repeat with
`YAHAD_REAL_AI_PROGRAMS=<folder with the programs> node --import tsx --test tests/ai-providers.test.ts`.
The check uses a made-up API key; with a real subscription sign-in the company could still
offer something else, and then any attempt to act discards the answer.

Gemini CLI is not included; see the terms below.

### Which account

The systemd service is its own user with `ProtectHome=true`, so it sees neither the desktop
user's programs under `/home` nor their sign-in. That stays so. Instead:

- The program must be installed for the whole computer (`/usr/local/bin` or `/usr/bin`).
- Yahad has its own sign-in, once. Codex: from the screen, on OpenAI's own page with a code.
  Claude Code and OpenCode: the screen shows one command for the person who installed Yahad.
- Where the family's user runs Yahad themselves (development), an existing Claude Code sign-in
  is used as it is. Codex and OpenCode always use their own folder, because their user-level
  instructions or MCP servers cannot all be switched off.

A helper that runs as the desktop user would avoid the second sign-in, but adds a second
service with access to that user's files. It was not built.

## Terms, read on 2026-12-22

| Way | What the company says | Here |
| --- | --- | --- |
| Ollama or another server at home | No company involved | Best for privacy |
| Anthropic key | Automated use with a key is allowed; [extra guidelines](https://www.anthropic.com/legal/aup) for products serving minors | Fine |
| OpenAI key | [Do not process personal data of children under 13](https://developers.openai.com/api/docs/guides/safety-checks/under-18-api-guidance) without zero data retention | Said before connecting |
| OpenRouter key | [18 or older](https://openrouter.ai/terms); the receiving company's terms also apply. Asked with `data_collection: deny` | Said before connecting |
| Google key | [Not for an app likely to be accessed by under-18s](https://ai.google.dev/gemini-api/terms), nor for consumer use; the unpaid tier may be used to improve products | Works, advised against |
| Claude subscription through Claude Code | [Apps should use a key and may not route requests through plan credentials for their users](https://code.claude.com/docs/en/legal-and-compliance); the same page allows a person to sign in to the unmodified program. [Consumer terms](https://www.anthropic.com/legal/consumer-terms) bar automated access unless permitted | Unclear, not recommended |
| ChatGPT subscription through Codex | [A key is the recommended default for automation](https://developers.openai.com/codex/auth); no clear permission found | Unclear, not recommended |
| OpenCode | The terms of whichever company was signed in to | Depends |
| Gemini CLI with a Google account | [Third-party use of the service behind it violates the terms](https://github.com/google-gemini/gemini-cli/blob/main/docs/resources/tos-privacy.md) | Not included |

Yahad refuses a pasted Claude sign-in token (`sk-ant-oat…`): Anthropic does not let other apps
hold one. This table is a reading of public pages, not legal advice.
