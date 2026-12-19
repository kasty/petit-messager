// La famille (enfant, personnes, WhatsApp, messages rapides, horaires de nuit, code famille),
// enregistrée dans D1 (tables de d1/migrations/0002_family.sql) et gérée depuis /admin/.
// Une seule validation sert au backoffice et à la reprise des anciens secrets FAMILY et WHATSAPP.

export const SOUNDS = ['doux', 'carillon', 'pop', 'urgent', 'aucun'];
// Thèmes de couleur des personnes, définis dans le CSS des pages (classes theme-*).
export const THEMES = ['prune', 'menthe', 'corail', 'ciel'];

const KEY_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;
const MAX_NAME = 40;
const MAX_SENDERS = 20;
const MAX_QUICK_MESSAGES = 30;
export const MIN_FAMILY_CODE = 12;

// Conversion d'une valeur JSON en chaîne, comme le (string) de PHP pour les scalaires.
// Un tableau ou un objet donne '' : la validation le refuse au lieu d'enregistrer « Array ».
export function toText(value) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  if (value === true) return '1';
  return '';
}

// trim() de PHP : seuls ces caractères, pas les espaces Unicode que retire String.prototype.trim.
export const PHP_TRIM = /^[ \t\n\r\0\x0B]+|[ \t\n\r\0\x0B]+$/g;

// 220 caractères comptés en points de code, comme mb_substr : slice() compterait un emoji pour deux.
export function normalizeBody(value) {
  return Array.from(toText(value).replace(PHP_TRIM, '')).slice(0, 220).join('');
}

export function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function length(text) {
  return Array.from(text).length;
}

// Heure « HH:MM » en minutes depuis minuit ; null si le format est incorrect.
export function minutesOfDay(value) {
  const match = typeof value === 'string' ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value) : null;
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function timeOfDay(minutes) {
  return String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
}

// Clé tirée du nom affiché : « Tata Élodie » → « tata-elodie », puis « tata-elodie-2 » si elle est prise.
export function keyFromLabel(label, takenKeys) {
  let base = toText(label).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (base === '') base = 'personne';
  else if (!/^[a-z]/.test(base)) base = 'p-' + base;
  base = base.slice(0, 28).replace(/-+$/, '');
  let key = base;
  for (let n = 2; takenKeys.has(key); n++) key = base + '-' + n;
  return key;
}

// Valide un document de famille, tel que l'envoie /admin/ :
//   { child, night: { start: 'HH:MM', end: 'HH:MM' },
//     senders: [{ key?, label, theme, archived?, whatsapp_phone?, whatsapp_apikey?, clear_whatsapp_apikey? }],
//     quick_messages: [{ body, sound }] }
// existingSenders : personnes déjà en base (loadFamily). Une personne sans clé est une création.
// legacy : reprise des anciens secrets, dont les clés sont nouvelles. Seul est refusé ce que l'ancien code
// refusait déjà : les limites du backoffice (longueurs, nombres, format du téléphone et de la clé CallMeBot)
// ne s'appliquent pas, pour qu'une famille en service ne soit jamais bloquée par la mise à jour.
// Rend { family } prête pour saveFamily, ou { fields: { chemin: message } } avec toutes les erreurs.
// Dans family.senders, whatsapp_apikey vaut null pour garder la clé enregistrée et '' pour l'effacer.
export function validateFamilyDocument(doc, existingSenders = [], { legacy = false } = {}) {
  const fields = {};
  if (!isObject(doc)) return { fields: { family: 'La famille est incomplète.' } };

  const child = toText(doc.child).replace(PHP_TRIM, '');
  if (child === '') fields.child = 'Le prénom est obligatoire.';
  else if (!legacy && length(child) > MAX_NAME) fields.child = `${MAX_NAME} caractères au plus.`;

  const night = isObject(doc.night) ? doc.night : {};
  const nightStart = minutesOfDay(night.start);
  const nightEnd = minutesOfDay(night.end);
  if (nightStart === null) fields['night.start'] = 'Heure attendue au format HH:MM.';
  if (nightEnd === null) fields['night.end'] = 'Heure attendue au format HH:MM.';

  const existing = new Map(existingSenders.map((sender) => [sender.key, sender]));
  const items = Array.isArray(doc.senders) ? doc.senders : [];
  if (items.length === 0) fields.senders = 'Ajoutez au moins une personne.';
  else if (!legacy && items.length > MAX_SENDERS) fields.senders = `${MAX_SENDERS} personnes au plus.`;

  // Clés fournies d'abord, pour que les clés créées ne les reprennent pas.
  const taken = new Set(existing.keys());
  const seen = new Set();
  items.forEach((item, index) => {
    const key = isObject(item) ? toText(item.key) : '';
    if (key === '') return;
    const known = legacy ? KEY_PATTERN.test(key) && !existing.has(key) : existing.has(key);
    if (!known || seen.has(key)) fields[`senders.${index}.key`] = 'Personne inconnue.';
    seen.add(key);
    taken.add(key);
  });

  const senders = items.map((item, index) => {
    const path = `senders.${index}`;
    const sender = isObject(item) ? item : {};
    const label = toText(sender.label).replace(PHP_TRIM, '');
    if (label === '') fields[`${path}.label`] = 'Le nom est obligatoire.';
    else if (!legacy && length(label) > MAX_NAME) fields[`${path}.label`] = `${MAX_NAME} caractères au plus.`;
    const theme = toText(sender.theme);
    if (!THEMES.includes(theme)) fields[`${path}.theme`] = 'Couleur inconnue.';

    let key = toText(sender.key);
    if (key === '') {
      key = keyFromLabel(label, taken);
      taken.add(key);
    }

    const phone = toText(sender.whatsapp_phone).replace(/\s+/g, '');
    if (phone !== '' && !legacy && !/^\+[0-9]{6,15}$/.test(phone)) {
      fields[`${path}.whatsapp_phone`] = 'Numéro au format international, par exemple +33612345678.';
    }
    const apikeyInput = toText(sender.whatsapp_apikey).trim();
    let apikey = null;
    if (sender.clear_whatsapp_apikey === true) apikey = '';
    if (apikeyInput !== '') {
      if (!legacy && (/\s/.test(apikeyInput) || length(apikeyInput) > 64)) fields[`${path}.whatsapp_apikey`] = 'Clé CallMeBot incorrecte.';
      apikey = apikeyInput;
    }
    const storedApikey = Boolean(existing.get(key)?.whatsapp_apikey);
    const hasApikey = apikey === null ? storedApikey : apikey !== '';
    if (phone !== '' && !hasApikey && !fields[`${path}.whatsapp_apikey`]) {
      fields[`${path}.whatsapp_apikey`] = 'La clé CallMeBot de ce téléphone est nécessaire.';
    }

    return { key, label, theme, archived: sender.archived === true, whatsapp_phone: phone === '' ? null : phone, whatsapp_apikey: apikey };
  });

  if (!fields.senders) {
    const missing = [...existing.keys()].filter((key) => !senders.some((sender) => sender.key === key));
    if (missing.length > 0) fields.senders = 'Une personne a disparu : archivez-la plutôt.';
    else if (items.length > 0 && senders.every((sender) => sender.archived)) fields.senders = 'Gardez au moins une personne active.';
  }

  const quickItems = Array.isArray(doc.quick_messages) ? doc.quick_messages : [];
  if (doc.quick_messages !== undefined && !Array.isArray(doc.quick_messages)) fields.quick_messages = 'Liste attendue.';
  if (!legacy && quickItems.length > MAX_QUICK_MESSAGES) fields.quick_messages = `${MAX_QUICK_MESSAGES} messages rapides au plus.`;
  const quickMessages = quickItems.map((item, index) => {
    const body = normalizeBody(isObject(item) ? item.body : '');
    const sound = isObject(item) ? toText(item.sound) : '';
    if (body === '') fields[`quick_messages.${index}.body`] = 'Le texte est obligatoire.';
    if (!SOUNDS.includes(sound)) fields[`quick_messages.${index}.sound`] = 'Son inconnu.';
    return { body, sound };
  });

  if (Object.keys(fields).length > 0) return { fields };
  return { family: { child, night: { start: nightStart, end: nightEnd }, senders, quick_messages: quickMessages } };
}

// Famille enregistrée, ou null si elle ne l'est pas encore. Personnes et messages dans l'ordre affiché.
export async function loadFamily(db) {
  const [familyRows, senderRows, quickRows] = await db.batch([
    db.prepare('SELECT child, night_start, night_end, code_salt, code_hash FROM family WHERE id = 1'),
    db.prepare('SELECT key, label, theme, archived, whatsapp_phone, whatsapp_apikey FROM senders ORDER BY position, key'),
    db.prepare('SELECT body, sound FROM quick_messages ORDER BY position, id'),
  ]);
  const row = familyRows.results[0];
  if (!row) return null;
  return {
    child: row.child,
    night: { start: row.night_start, end: row.night_end },
    senders: senderRows.results.map((sender) => ({ ...sender, archived: sender.archived === 1 })),
    quick_messages: quickRows.results,
    code: row.code_hash ? { salt: row.code_salt, hash: row.code_hash } : null,
  };
}

// Écrit une famille validée en une transaction (db.batch). Avec onlyIfEmpty (reprise des secrets),
// toutes les écritures sont des INSERT OR IGNORE : une reprise simultanée n'écrit rien de plus.
export async function saveFamily(db, family, { onlyIfEmpty = false, familyCode = '' } = {}) {
  const now = Date.now();
  const statements = [
    db.prepare(onlyIfEmpty
      ? 'INSERT OR IGNORE INTO family (id, child, night_start, night_end, updated_at) VALUES (1, ?, ?, ?, ?)'
      : 'INSERT INTO family (id, child, night_start, night_end, updated_at) VALUES (1, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET child = excluded.child, night_start = excluded.night_start, night_end = excluded.night_end, updated_at = excluded.updated_at')
      .bind(family.child, family.night.start, family.night.end, now),
  ];
  family.senders.forEach((sender, position) => {
    const apikey = sender.whatsapp_apikey === '' ? null : sender.whatsapp_apikey;
    statements.push(db.prepare(onlyIfEmpty
      ? 'INSERT OR IGNORE INTO senders (key, label, theme, position, archived, whatsapp_phone, whatsapp_apikey, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?9)'
      // ?8 : 1 pour effacer la clé CallMeBot ; une clé absente (NULL) garde celle qui est enregistrée.
      : 'INSERT INTO senders (key, label, theme, position, archived, whatsapp_phone, whatsapp_apikey, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?9) ON CONFLICT (key) DO UPDATE SET label = excluded.label, theme = excluded.theme, position = excluded.position, archived = excluded.archived, whatsapp_phone = excluded.whatsapp_phone, whatsapp_apikey = CASE WHEN ?8 = 1 THEN NULL ELSE COALESCE(excluded.whatsapp_apikey, senders.whatsapp_apikey) END')
      .bind(sender.key, sender.label, sender.theme, position, sender.archived ? 1 : 0, sender.whatsapp_phone, apikey, sender.whatsapp_apikey === '' ? 1 : 0, now));
  });
  if (!onlyIfEmpty) statements.push(db.prepare('DELETE FROM quick_messages'));
  family.quick_messages.forEach((message, position) => {
    statements.push(db.prepare(`INSERT ${onlyIfEmpty ? 'OR IGNORE ' : ''}INTO quick_messages (id, body, sound, position) VALUES (?, ?, ?, ?)`)
      .bind(position + 1, message.body, message.sound, position));
  });
  if (familyCode !== '') {
    // Le code n'est posé que s'il manque : une reprise simultanée ne remplace pas le premier sel.
    statements.push(await familyCodeStatement(db, familyCode, 'AND code_hash IS NULL'));
  }
  await db.batch(statements);
}

// Reprise unique des anciens secrets FAMILY, WHATSAPP et FAMILY_CODE, quand la base n'a pas encore de
// famille. Ensuite ces secrets sont ignorés. Un secret FAMILY invalide est journalisé et ignoré.
export async function importFromSecrets(db, env) {
  const legacy = parseJson(env.FAMILY || '');
  if (!isObject(legacy) || !isObject(legacy.senders)) return;
  const whatsapp = parseJson(env.WHATSAPP || '{}');
  const quickItems = Array.isArray(legacy.quick_messages) ? legacy.quick_messages
    : isObject(legacy.quick_messages) ? Object.values(legacy.quick_messages) : [];

  const doc = {
    child: legacy.child,
    night: isObject(legacy.night) ? legacy.night : { start: '21:00', end: '09:00' },
    senders: Object.entries(legacy.senders).map(([key, sender]) => {
      const target = isObject(whatsapp) && isObject(whatsapp[key]) ? whatsapp[key] : {};
      const theme = isObject(sender) ? toText(sender.theme) : '';
      return {
        key,
        label: isObject(sender) ? sender.label : '',
        theme: THEMES.includes(theme) ? theme : 'prune',
        whatsapp_phone: toText(target.phone).trim() !== '' && toText(target.apikey).trim() !== '' ? target.phone : '',
        whatsapp_apikey: target.apikey,
      };
    }),
    quick_messages: quickItems
      .map((item) => ({ body: isObject(item) ? item.body : item, sound: isObject(item) ? toText(item.sound) : '' }))
      .filter((item) => normalizeBody(item.body) !== '')
      .map((item) => ({ body: item.body, sound: SOUNDS.includes(item.sound) ? item.sound : 'carillon' })),
  };

  const result = validateFamilyDocument(doc, [], { legacy: true });
  if (result.fields) {
    console.error('Messager family import skipped: ' + Object.keys(result.fields).join(', '));
    return;
  }
  await saveFamily(db, result.family, { onlyIfEmpty: true, familyCode: env.FAMILY_CODE || '' });
}

// Famille en base ; sans elle, reprise unique des anciens secrets puis nouvelle lecture.
export async function loadOrImportFamily(db, env) {
  const family = await loadFamily(db);
  if (family !== null) return family;
  await importFromSecrets(db, env);
  return loadFamily(db);
}

async function sha256(text) {
  return crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
}

function toHex(buffer) {
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

// Empreinte du code famille : SHA-256 du sel (hexadécimal) suivi du code. Pas de PBKDF2 : chaque requête
// de l'iPad vérifie le code, et l'offre gratuite limite le calcul à 10 ms par requête.
export async function hashFamilyCode(code, saltHex) {
  return toHex(await sha256(saltHex + code));
}

export async function checkFamilyCode(family, provided) {
  if (!family.code || provided === '' || !/^[0-9a-f]{64}$/.test(family.code.hash)) return false;
  const expected = new Uint8Array(family.code.hash.match(/../g).map((byte) => parseInt(byte, 16)));
  return crypto.subtle.timingSafeEqual(await sha256(family.code.salt + provided), expected);
}

async function familyCodeStatement(db, code, condition = '') {
  const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
  return db.prepare(`UPDATE family SET code_salt = ?, code_hash = ?, updated_at = ? WHERE id = 1 ${condition}`)
    .bind(salt, await hashFamilyCode(code, salt), Date.now());
}

// Remplace le code famille ; false si la famille n'est pas encore enregistrée.
export async function setFamilyCode(db, code) {
  const result = await (await familyCodeStatement(db, code)).run();
  return result.meta.changes > 0;
}
