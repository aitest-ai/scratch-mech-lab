CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  role TEXT NOT NULL,               -- student / teacher / admin
  login TEXT UNIQUE,                -- 老師、管理員的帳號；學生是 cls#seat
  name TEXT NOT NULL,
  cls TEXT, seat INTEGER, sid TEXT,
  pw_hash TEXT, salt TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS classes (cls TEXT PRIMARY KEY, owner_id INTEGER, created_at INTEGER);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, created_at INTEGER NOT NULL, last_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS saves (user_id INTEGER PRIMARY KEY, data TEXT, project TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS loadouts (
  user_id INTEGER PRIMARY KEY, ver INTEGER NOT NULL DEFAULT 0, ir TEXT, look TEXT, stats TEXT,
  ready INTEGER NOT NULL DEFAULT 0, rating REAL NOT NULL DEFAULT 1000, games INTEGER NOT NULL DEFAULT 0, wins INTEGER NOT NULL DEFAULT 0,
  last_pvp INTEGER, updated_at INTEGER
);
CREATE TABLE IF NOT EXISTS loadout_vers (user_id INTEGER NOT NULL, ver INTEGER NOT NULL, ir TEXT, look TEXT, created_at INTEGER, PRIMARY KEY (user_id, ver));
CREATE TABLE IF NOT EXISTS versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, kind TEXT NOT NULL,
  project TEXT, stats TEXT, result TEXT, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS versions_user ON versions(user_id, id);
CREATE TABLE IF NOT EXISTS telemetry (
  user_id INTEGER NOT NULL, day TEXT NOT NULL, active_ms INTEGER NOT NULL DEFAULT 0, edits INTEGER NOT NULL DEFAULT 0,
  tests INTEGER NOT NULL DEFAULT 0, uploads INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, day)
);
CREATE TABLE IF NOT EXISTS pvp (
  id INTEGER PRIMARY KEY AUTOINCREMENT, a INTEGER NOT NULL, a_ver INTEGER, b INTEGER, b_ver INTEGER, npc TEXT, seed INTEGER NOT NULL,
  ra REAL, rb REAL, status TEXT NOT NULL DEFAULT 'pending', winner INTEGER, wins_a INTEGER, wins_b INTEGER, steps_a REAL, steps_b REAL, delta REAL,
  created_at INTEGER NOT NULL, done_at INTEGER
);
CREATE INDEX IF NOT EXISTS pvp_a ON pvp(a, id);
CREATE INDEX IF NOT EXISTS pvp_b ON pvp(b, id);
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, status TEXT, data TEXT, created_by INTEGER, created_at INTEGER, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS event_matches (
  event_id INTEGER NOT NULL, mkey TEXT NOT NULL, label TEXT, a INTEGER, b INTEGER, winner INTEGER, wave INTEGER, start_at INTEGER, dur INTEGER, result TEXT,
  PRIMARY KEY (event_id, mkey)
);
CREATE TABLE IF NOT EXISTS settings (owner_id INTEGER NOT NULL, key TEXT NOT NULL, value TEXT, PRIMARY KEY (owner_id, key));
