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
