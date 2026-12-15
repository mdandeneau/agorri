-- Layout 13's anchored poll: Support or Oppose on a tracked decision, with the resident's ward. Both are also created
-- automatically by /api/poll and /api/verify on first use; this file is for setting up a database by hand.
ALTER TABLE talk_residents ADD COLUMN ward INTEGER;   -- ward number from the Census 2020 voting district, never the address
CREATE TABLE IF NOT EXISTS poll_votes (pid TEXT NOT NULL, town TEXT NOT NULL, author TEXT NOT NULL, choice TEXT NOT NULL, verified INTEGER NOT NULL DEFAULT 0, ward INTEGER, at TEXT NOT NULL, PRIMARY KEY (pid, author));
CREATE INDEX IF NOT EXISTS poll_votes_town_pid ON poll_votes (town, pid);
