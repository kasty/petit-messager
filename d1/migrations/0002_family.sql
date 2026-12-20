-- Famille gérée depuis le backoffice (/admin/), qui remplace le secret FAMILY.
-- Migration additive : la version précédente du Worker ignore ces tables.

-- Une seule ligne (id = 1). Le code famille n'est gardé que sous forme d'empreinte :
-- SHA-256 du sel (hexadécimal) suivi du code, voir src/family.js.
CREATE TABLE family (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  child TEXT NOT NULL,
  night_start INTEGER NOT NULL,
  night_end INTEGER NOT NULL,
  code_salt TEXT,
  code_hash TEXT,
  updated_at INTEGER NOT NULL
);

-- La clé est définitive : messages, saved_messages et child_messages y sont rattachés.
-- Une personne n'est jamais supprimée, seulement archivée.
CREATE TABLE senders (
  key TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  theme TEXT NOT NULL CHECK (theme IN ('prune', 'menthe', 'corail', 'ciel')),
  position INTEGER NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0,
  whatsapp_phone TEXT,
  whatsapp_apikey TEXT,
  created_at INTEGER NOT NULL
);

-- id = position + 1 : un second import simultané retombe sur les mêmes id et n'ajoute rien.
CREATE TABLE quick_messages (
  id INTEGER PRIMARY KEY,
  body TEXT NOT NULL,
  sound TEXT NOT NULL CHECK (sound IN ('doux', 'carillon', 'pop', 'urgent', 'aucun')),
  position INTEGER NOT NULL
);
