-- Base D1 de la webapp BTS MCO : comptes, sessions, journaux.
CREATE TABLE IF NOT EXISTS classes (
  id TEXT PRIMARY KEY,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nom TEXT NOT NULL,
  classe TEXT NOT NULL,
  code_hash TEXT,
  activated_at TEXT,
  fails INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (nom, classe)
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  role TEXT NOT NULL,                -- 'eleve' ou 'prof'
  student_id INTEGER,
  status TEXT NOT NULL DEFAULT 'active', -- active | replaced | revoked
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_student ON sessions (student_id, status);
CREATE TABLE IF NOT EXISTS connexions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER,
  nom TEXT NOT NULL,
  classe TEXT NOT NULL,
  ts TEXT NOT NULL,
  type TEXT NOT NULL                 -- activation | connexion | echec | verrouille | deconnexion_forcee
);
CREATE INDEX IF NOT EXISTS idx_connexions_ts ON connexions (ts);
CREATE TABLE IF NOT EXISTS consultations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER,
  nom TEXT NOT NULL,
  classe TEXT NOT NULL,
  page TEXT NOT NULL,
  titre TEXT,
  ts TEXT NOT NULL,
  duree INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_consultations_ts ON consultations (ts);
CREATE TABLE IF NOT EXISTS throttle (
  k TEXT PRIMARY KEY,
  fails INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT
);

-- Module « Tests en ligne » (tests.js) : un test = des données, aucune nouvelle base ni nouveau Worker.
-- Ces tables sont aussi créées automatiquement au premier appel (CREATE TABLE IF NOT EXISTS).
CREATE TABLE IF NOT EXISTS tests (id TEXT PRIMARY KEY, titre TEXT NOT NULL, classes TEXT NOT NULL, cfg_json TEXT NOT NULL, code TEXT, stopped_at INTEGER, published_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, prof_hash TEXT);
CREATE TABLE IF NOT EXISTS test_attempts (test_id TEXT NOT NULL, student_id INTEGER NOT NULL, nom TEXT NOT NULL, classe TEXT NOT NULL, started_at INTEGER NOT NULL, deadline INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'progress', order_json TEXT, answers_json TEXT, scores_json TEXT, overrides_json TEXT, incidents_json TEXT, attest_at INTEGER, submit_kind TEXT, submitted_at INTEGER, last_seen INTEGER, PRIMARY KEY (test_id, student_id));
