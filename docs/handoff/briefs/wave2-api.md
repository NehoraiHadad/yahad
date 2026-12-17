# Wave 2: new server contract

Implemented by `feat/family-api`; used by the UI sessions. All routes are under the existing session, origin and role checks. `/api/parent/*` is for parents only and scoped to the family. Errors use the existing `{ error, ref }` shape.

- `POST /api/parent/direct-lookup` `{ phone }` -> `{ exists: false }` or `{ exists: true, id, title, known }`. Rate limited. Sends nothing, grants nothing, adds nothing.
- `POST /api/parent/direct-grant` `{ childId, phone }` -> `{ id, title }`. Repeats the lookup on the server, adds the chat to the catalogue and grants it. The client never supplies a chat id that the server has not resolved.
- `DELETE /api/parent/children/:c` `{ password }` -> `{ ok: true }`. Deletes one child's account, grants, sessions and usage. Family messages and other children are untouched.
- `GET /api/parent/storage` -> `{ used, limit, media: { bytes, count }, database: { bytes }, full }`.
- `GET /api/parent/safety` -> `{ children: [{ childId, enabled, words: string[] }], unread }`.
- `PUT /api/parent/safety/:c` `{ enabled, words }` -> the same child entry. At most 200 words of 2 to 60 characters.
- `GET /api/parent/alerts?cursor=&kind=word|shown` -> `{ items: [{ id, kind, childId, groupId, groupTitle, messageId, time, read, words?: string[], message: PublicMessage | null }], cursor }`. `message` is read live from the store; `null` means it no longer exists.
- `POST /api/parent/alerts/read` `{ ids }` -> `{ unread }`.
- `POST /api/groups/:g/messages/:id/show-parent` -> `{ ok: true }`. Child only, for a chat the child may read. Idempotent.
- `GET /api/me` gains `safetyActive: boolean` for a child: word alerts are on. It never includes the words.
- `PublicMessage` gains optional `mentions: { start, length, name }[]` (ranges into `text`).
- SSE gains `event: alerts` with `{}`, sent to parents only.
