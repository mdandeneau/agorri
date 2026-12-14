-- The borrow board (/api/borrow). The function also creates these on first use.
CREATE TABLE IF NOT EXISTS borrow_items (id INTEGER PRIMARY KEY AUTOINCREMENT, town TEXT NOT NULL, author TEXT NOT NULL, sub_id INTEGER NOT NULL, kind TEXT NOT NULL, item TEXT NOT NULL, note TEXT, area TEXT, status TEXT NOT NULL DEFAULT 'open', hidden INTEGER NOT NULL DEFAULT 0, reports INTEGER NOT NULL DEFAULT 0, msgs INTEGER NOT NULL DEFAULT 0, token TEXT NOT NULL UNIQUE, ip TEXT, created TEXT NOT NULL, closed TEXT);
CREATE INDEX IF NOT EXISTS borrow_town ON borrow_items (town, status, created);
CREATE TABLE IF NOT EXISTS borrow_log (id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER, author TEXT, ip TEXT, kind TEXT NOT NULL, token TEXT, reason TEXT, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS borrow_blocks (sub_id INTEGER NOT NULL, author TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (sub_id, author));
