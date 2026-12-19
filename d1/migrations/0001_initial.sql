-- Schéma D1 (SQLite) du Worker Cloudflare, équivalent de database.sql (MySQL).
-- AUTOINCREMENT : un id n'est jamais réutilisé, l'iPad sonne quand le dernier id change.
-- Les longueurs (VARCHAR(32), 220 caractères) ne sont pas appliquées par SQLite : le Worker les contrôle.

CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sender TEXT NOT NULL,
  body TEXT NOT NULL,
  sound TEXT NOT NULL DEFAULT 'carillon' CHECK (sound IN ('doux', 'carillon', 'pop', 'urgent', 'aucun')),
  flash INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  acknowledged_at INTEGER,
  reply TEXT CHECK (reply IN ('compris', 'oui', 'non', 'ok')),
  history_cleared INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX idx_messages_created_at ON messages (created_at);

-- Unicité sur le texte lui-même : la collation BINARY de SQLite compare octet à octet (casse et
-- accents compris), ce que l'empreinte body_hash obtenait sous la collation insensible de MySQL.
CREATE TABLE saved_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sender TEXT NOT NULL,
  body TEXT NOT NULL,
  sound TEXT NOT NULL DEFAULT 'carillon' CHECK (sound IN ('doux', 'carillon', 'pop', 'urgent', 'aucun')),
  created_at INTEGER NOT NULL,
  UNIQUE (sender, body)
);

CREATE TABLE child_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipient TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX idx_child_messages_recipient ON child_messages (recipient);
