-- Record views for "Most viewed this week" (/api/views). The function also creates these on first use.
CREATE TABLE IF NOT EXISTS view_counts (town TEXT NOT NULL, ref_t TEXT NOT NULL, ref_id TEXT NOT NULL, day TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (town, ref_t, ref_id, day));
CREATE TABLE IF NOT EXISTS view_seen (author TEXT NOT NULL, town TEXT NOT NULL, ref_t TEXT NOT NULL, ref_id TEXT NOT NULL, day TEXT NOT NULL, ip TEXT, PRIMARY KEY (author, town, ref_t, ref_id, day));
