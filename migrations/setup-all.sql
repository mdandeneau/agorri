CREATE TABLE IF NOT EXISTS talk_items (
  key TEXT PRIMARY KEY,
  town TEXT NOT NULL,
  author TEXT NOT NULL,
  ip TEXT,
  kind TEXT NOT NULL,
  ref_t TEXT, ref_id TEXT, ref_label TEXT, ref_url TEXT,
  parent TEXT, stance TEXT, title TEXT, body TEXT, tag TEXT,
  name TEXT, anon INTEGER NOT NULL DEFAULT 0, verified INTEGER NOT NULL DEFAULT 0,
  at TEXT NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0,
  kept INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS talk_town_at ON talk_items (town, at);
CREATE INDEX IF NOT EXISTS talk_author_at ON talk_items (author, at);
CREATE TABLE IF NOT EXISTS talk_marks (
  key TEXT NOT NULL,
  author TEXT NOT NULL,
  mark TEXT NOT NULL,
  verified INTEGER NOT NULL DEFAULT 0,
  at TEXT NOT NULL,
  PRIMARY KEY (key, author, mark)
);
ALTER TABLE talk_items ADD COLUMN mod_status TEXT NOT NULL DEFAULT 'ok';
ALTER TABLE talk_items ADD COLUMN mod_cat TEXT;
ALTER TABLE talk_items ADD COLUMN mod_reason TEXT;
ALTER TABLE talk_items ADD COLUMN mod_by TEXT;
ALTER TABLE talk_items ADD COLUMN mod_at TEXT;
ALTER TABLE talk_items ADD COLUMN queued INTEGER NOT NULL DEFAULT 0;
ALTER TABLE talk_items ADD COLUMN appeal INTEGER NOT NULL DEFAULT 0;
ALTER TABLE talk_marks ADD COLUMN reason TEXT;
CREATE TABLE IF NOT EXISTS talk_modlog (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT, town TEXT, at TEXT NOT NULL,
  by TEXT NOT NULL,
  trigger TEXT,
  decision TEXT, cat TEXT, reason TEXT
);
CREATE INDEX IF NOT EXISTS talk_modlog_town_at ON talk_modlog (town, at);
CREATE TABLE IF NOT EXISTS talk_residents (
  author TEXT NOT NULL,
  town TEXT NOT NULL,
  addr TEXT NOT NULL,
  username TEXT NOT NULL,
  method TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (author, town)
);
CREATE INDEX IF NOT EXISTS talk_residents_addr ON talk_residents (town, addr);
CREATE UNIQUE INDEX IF NOT EXISTS talk_residents_name ON talk_residents (town, username);
CREATE TABLE IF NOT EXISTS talk_config (k TEXT PRIMARY KEY, v TEXT NOT NULL);
-- Today's question answers (also created automatically by /api/question)
CREATE TABLE IF NOT EXISTS q_answers (qid TEXT NOT NULL, town TEXT NOT NULL, author TEXT NOT NULL, choice TEXT NOT NULL, verified INTEGER DEFAULT 0, at TEXT NOT NULL, PRIMARY KEY (qid, author));
-- Email updates on starred items (also created automatically by /api/follow and /api/notify)
CREATE TABLE IF NOT EXISTS mail_subscribers (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, token TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'pending', created TEXT NOT NULL, last_sent TEXT);
CREATE TABLE IF NOT EXISTS mail_devices (key_hash TEXT PRIMARY KEY, sub_id INTEGER NOT NULL, author TEXT, confirmed INTEGER NOT NULL DEFAULT 0, confirm_token TEXT UNIQUE, created TEXT NOT NULL, confirmed_at TEXT, ip TEXT, pending TEXT);
CREATE TABLE IF NOT EXISTS mail_follows (id INTEGER PRIMARY KEY AUTOINCREMENT, sub_id INTEGER NOT NULL, town TEXT NOT NULL, ref_t TEXT NOT NULL, ref_id TEXT NOT NULL, label TEXT, href TEXT, url TEXT, created TEXT NOT NULL, snap TEXT, fp TEXT, checked TEXT, reminded INTEGER NOT NULL DEFAULT 0, gone INTEGER NOT NULL DEFAULT 0, UNIQUE (sub_id, town, ref_t, ref_id));
CREATE TABLE IF NOT EXISTS mail_log (id INTEGER PRIMARY KEY AUTOINCREMENT, sub_id INTEGER, ip TEXT, kind TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS view_counts (town TEXT NOT NULL, ref_t TEXT NOT NULL, ref_id TEXT NOT NULL, day TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (town, ref_t, ref_id, day));
CREATE TABLE IF NOT EXISTS view_seen (author TEXT NOT NULL, town TEXT NOT NULL, ref_t TEXT NOT NULL, ref_id TEXT NOT NULL, day TEXT NOT NULL, ip TEXT, PRIMARY KEY (author, town, ref_t, ref_id, day));
-- The borrow board (also created automatically by /api/borrow)
CREATE TABLE IF NOT EXISTS borrow_items (id INTEGER PRIMARY KEY AUTOINCREMENT, town TEXT NOT NULL, author TEXT NOT NULL, sub_id INTEGER NOT NULL, kind TEXT NOT NULL, item TEXT NOT NULL, note TEXT, area TEXT, status TEXT NOT NULL DEFAULT 'open', hidden INTEGER NOT NULL DEFAULT 0, reports INTEGER NOT NULL DEFAULT 0, msgs INTEGER NOT NULL DEFAULT 0, token TEXT NOT NULL UNIQUE, ip TEXT, created TEXT NOT NULL, closed TEXT);
CREATE INDEX IF NOT EXISTS borrow_town ON borrow_items (town, status, created);
CREATE TABLE IF NOT EXISTS borrow_log (id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER, author TEXT, ip TEXT, kind TEXT NOT NULL, token TEXT, reason TEXT, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS borrow_blocks (sub_id INTEGER NOT NULL, author TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (sub_id, author));
-- The school carpool (also created automatically by /api/carpool)
CREATE TABLE IF NOT EXISTS pool_members (id INTEGER PRIMARY KEY AUTOINCREMENT, town TEXT NOT NULL, school TEXT NOT NULL, author TEXT NOT NULL, sub_id INTEGER NOT NULL, first TEXT NOT NULL, initial TEXT NOT NULL, area TEXT, status TEXT NOT NULL DEFAULT 'pending', attested TEXT NOT NULL, created TEXT NOT NULL, approved TEXT, approved_by TEXT, reports INTEGER NOT NULL DEFAULT 0, ip TEXT, UNIQUE (town, school, author));
CREATE TABLE IF NOT EXISTS pool_vouches (member_id INTEGER NOT NULL, by_id INTEGER NOT NULL, at TEXT NOT NULL, PRIMARY KEY (member_id, by_id));
CREATE TABLE IF NOT EXISTS pool_reports (member_id INTEGER NOT NULL, by_id INTEGER NOT NULL, reason TEXT, at TEXT NOT NULL, PRIMARY KEY (member_id, by_id));
CREATE TABLE IF NOT EXISTS pool_rides (id INTEGER PRIMARY KEY AUTOINCREMENT, town TEXT NOT NULL, school TEXT NOT NULL, member_id INTEGER NOT NULL, kind TEXT NOT NULL, dir TEXT NOT NULL, days TEXT NOT NULL, time TEXT, area TEXT, seats INTEGER, note TEXT, status TEXT NOT NULL DEFAULT 'open', created TEXT NOT NULL, closed TEXT);
CREATE TABLE IF NOT EXISTS pool_log (id INTEGER PRIMARY KEY AUTOINCREMENT, member_id INTEGER, ride_id INTEGER, author TEXT, ip TEXT, kind TEXT NOT NULL, token TEXT, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS pool_blocks (member_id INTEGER NOT NULL, author TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (member_id, author));

-- 0009: Layout 13's poll and the resident's ward
ALTER TABLE talk_residents ADD COLUMN ward INTEGER;   -- ward number from the Census 2020 voting district, never the address
CREATE TABLE IF NOT EXISTS poll_votes (pid TEXT NOT NULL, town TEXT NOT NULL, author TEXT NOT NULL, choice TEXT NOT NULL, verified INTEGER NOT NULL DEFAULT 0, ward INTEGER, at TEXT NOT NULL, PRIMARY KEY (pid, author));
CREATE INDEX IF NOT EXISTS poll_votes_town_pid ON poll_votes (town, pid);
-- 0010: the borrow board's pictures, pickup times and loans, and the interest counter for features not built yet
-- (all also created automatically by /api/borrow and /api/interest on first use)
ALTER TABLE borrow_items ADD COLUMN photo INTEGER;                    -- borrow_photos.id
ALTER TABLE borrow_items ADD COLUMN avail TEXT;                       -- JSON: days, from, to, optional start and end dates
ALTER TABLE borrow_items ADD COLUMN lent INTEGER NOT NULL DEFAULT 0;  -- borrow_loans.id while the item is out
CREATE TABLE IF NOT EXISTS borrow_photos (id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER NOT NULL, mime TEXT NOT NULL, data TEXT NOT NULL, bytes INTEGER NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS borrow_reqs (id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER NOT NULL, town TEXT NOT NULL, author TEXT NOT NULL, sub_id INTEGER NOT NULL, name TEXT NOT NULL, want TEXT, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS borrow_loans (id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER NOT NULL, town TEXT NOT NULL, item TEXT NOT NULL, lender TEXT NOT NULL, lender_sub INTEGER NOT NULL, lender_name TEXT NOT NULL, borrower TEXT NOT NULL, borrower_sub INTEGER NOT NULL, borrower_name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'out', due TEXT, note TEXT, at TEXT NOT NULL, flagged TEXT, closed TEXT);
CREATE INDEX IF NOT EXISTS borrow_loans_who ON borrow_loans (town, borrower_sub, status);
CREATE TABLE IF NOT EXISTS interest_taps (id INTEGER PRIMARY KEY AUTOINCREMENT, town TEXT NOT NULL, feature TEXT NOT NULL, key TEXT NOT NULL, step TEXT NOT NULL, author TEXT NOT NULL, ip TEXT, at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS interest_town ON interest_taps (town, feature, key);

-- The weekly email (lib/digest.js, /api/digest). Also created on first use by ensureSchema.
CREATE TABLE IF NOT EXISTS mail_digest (id INTEGER PRIMARY KEY AUTOINCREMENT, sub_id INTEGER NOT NULL, town TEXT NOT NULL, street TEXT, school TEXT, confirmed INTEGER NOT NULL DEFAULT 0, confirm_token TEXT UNIQUE, key_hash TEXT, created TEXT NOT NULL, confirmed_at TEXT, last_sent TEXT, UNIQUE (sub_id, town));
