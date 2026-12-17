CREATE TABLE IF NOT EXISTS appearance (
  uid INTEGER PRIMARY KEY REFERENCES users(uid) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  settings TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS appearance_parts (
  uid INTEGER NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  digest TEXT NOT NULL,
  payload TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  touched INTEGER NOT NULL,
  PRIMARY KEY (uid, digest)
);
CREATE INDEX IF NOT EXISTS appearance_age ON appearance_parts(touched);
CREATE INDEX IF NOT EXISTS appearance_size ON appearance_parts(uid,bytes);
