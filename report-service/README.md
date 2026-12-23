# Yahad report service

A Cloudflare Worker that receives the message-check report a parent chose to send
(`docs/MESSAGE-CHECK.md`). `POST /v1/report` takes the report's text and answers `204`; anything that is
not exactly the shape in `src/safety/report-format.ts` is `400`. Also `429` (5 a minute per address) and
`503` (daily cap, or storage). It keeps the report and the day it came. It never stores the sender's
address, and request logs are off; Cloudflare itself handles the address, as for any site.

There are no accounts, so anyone can send a false report. Read the totals as a direction, not as a
measurement.

Tests: `tests/report-service.test.ts`.

## Deploy (maintainer)

The D1 database exists and has `schema.sql`. From this folder:

```sh
npx wrangler@4.157.0 deploy
```

## Read

```sql
-- What was told, what parents said, how often.
SELECT r.models, r.pack, l.told, l.parent, sum(l.count) AS n FROM lines l JOIN reports r ON r.id=l.report
GROUP BY 1,2,3,4 ORDER BY n DESC;
```
