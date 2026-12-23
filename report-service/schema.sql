-- Applied to the D1 database `yahad-reports`. Numbers and kinds only; no address, id or time of day.
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY, day TEXT NOT NULL, app TEXT NOT NULL, models TEXT NOT NULL, pack TEXT NOT NULL,
  days INTEGER NOT NULL, checked TEXT NOT NULL, more INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lines (
  report INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  told TEXT NOT NULL, parent TEXT NOT NULL, score INTEGER, also INTEGER NOT NULL, count INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS reports_day ON reports(day);
CREATE INDEX IF NOT EXISTS lines_report ON lines(report);
