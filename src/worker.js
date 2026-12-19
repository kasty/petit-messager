// API du Petit messager sur Cloudflare Workers + D1. Portée de l'ancienne version PHP, dont elle
// garde le contrat JSON, le chemin (/api/messages.php, appelé par les pages) et certaines
// conversions (trim, empty). Les pages et les sons sont des static assets (public/), servis
// sans passer par ce code (voir wrangler.jsonc).

const SOUNDS = ['doux', 'carillon', 'pop', 'urgent', 'aucun'];
// Thèmes de couleur des expéditrices, définis dans le CSS des pages (classes theme-*).
const THEMES = ['prune', 'menthe', 'corail', 'ciel'];
const REPLIES = ['compris', 'oui', 'non', 'ok'];
const KEPT_MESSAGES = 30;

const API_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
};

function respond(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...API_HEADERS, ...extraHeaders } });
}

// Conversion d'une valeur JSON en chaîne, comme le (string) de PHP pour les scalaires.
// Un tableau ou un objet donne '' : la validation le refuse au lieu d'enregistrer « Array ».
function toText(value) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  if (value === true) return '1';
  return '';
}

// trim() de PHP : seuls ces caractères, pas les espaces Unicode que retire String.prototype.trim.
const PHP_TRIM = /^[ \t\n\r\0\x0B]+|[ \t\n\r\0\x0B]+$/g;

// 220 caractères comptés en points de code, comme mb_substr : slice() compterait un emoji pour deux.
function normalizeBody(value) {
  return Array.from(toText(value).replace(PHP_TRIM, '')).slice(0, 220).join('');
}

// empty() de PHP, pour le champ flash.
function isEmpty(value) {
  return value === undefined || value === null || value === false || value === 0 || value === '' || value === '0'
    || (Array.isArray(value) && value.length === 0);
}

// filter_var(FILTER_VALIDATE_INT, min_range 1) : entier positif, ou chaîne qui en contient un.
function positiveId(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 1 ? value : null;
  if (typeof value !== 'string' || !/^[ \t\n\r\v]*\+?\d+[ \t\n\r\v]*$/.test(value)) return null;
  const id = Number(value.trim());
  return Number.isSafeInteger(id) && id >= 1 ? id : null;
}

function isObject(value) {
  return typeof value === 'object' && value !== null;
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

// Comparaison à temps constant du code famille, comme hash_equals. Les empreintes SHA-256 ont
// une taille fixe, exigée par timingSafeEqual : la longueur du code ne fuit pas non plus.
async function sameSecret(expected, provided) {
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
    crypto.subtle.digest('SHA-256', encoder.encode(provided)),
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
}

// Expéditrices de la famille, chacune { label, theme } sous sa clé.
// Objet vide si une seule entrée est invalide : une faute de frappe se voit tout de suite (503)
// au lieu de faire disparaître une expéditrice. Un thème inconnu se rabat sur « prune ».
function validSenders(senders) {
  const valid = {};
  for (const [key, sender] of Object.entries(senders)) {
    // Lettre initiale : une clé numérique serait réordonnée par JavaScript et confondue avec un index.
    const label = isObject(sender) ? toText(sender.label).replace(PHP_TRIM, '') : '';
    if (!/^[a-z][a-z0-9_-]{0,31}$/.test(key) || label === '') {
      return {};
    }
    const theme = isObject(sender) ? toText(sender.theme) : '';
    valid[key] = { label, theme: THEMES.includes(theme) ? theme : 'prune' };
  }
  return valid;
}

// Heure « HH:MM » en minutes depuis minuit ; null si le format est incorrect.
function minutesOfDay(value) {
  const match = typeof value === 'string' ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value) : null;
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

// Famille lue dans le secret FAMILY (JSON), normalisée ; null si elle est inutilisable.
function familyConfig(json) {
  const family = parseJson(json || '');
  if (!isObject(family) || !isObject(family.senders)) {
    return null;
  }
  const child = toText(family.child).replace(PHP_TRIM, '');
  const senders = validSenders(family.senders);
  // Sans horaires déclarés, l'iPad dort de 21 h à 9 h ; des horaires mal écrits sont une erreur.
  const night = isObject(family.night) ? family.night : { start: '21:00', end: '09:00' };
  const nightStart = minutesOfDay(night.start);
  const nightEnd = minutesOfDay(night.end);
  if (child === '' || Object.keys(senders).length === 0 || nightStart === null || nightEnd === null) {
    return null;
  }

  const items = Array.isArray(family.quick_messages) ? family.quick_messages
    : isObject(family.quick_messages) ? Object.values(family.quick_messages) : [];
  const quickMessages = [];
  for (const item of items) {
    const body = normalizeBody(isObject(item) ? item.body : item);
    const sound = isObject(item) ? toText(item.sound) : '';
    if (body !== '') {
      quickMessages.push({ body, sound: SOUNDS.includes(sound) ? sound : 'carillon' });
    }
  }

  return { child, senders, quick_messages: quickMessages, night: { start: nightStart, end: nightEnd } };
}

// Envoie le message de l'enfant par WhatsApp (CallMeBot) au téléphone de sa destinataire, déclaré
// dans le secret WHATSAPP. Chaque téléphone a sa propre clé CallMeBot, qui n'autorise l'envoi que
// vers son propre numéro. CallMeBot ne documente pas sa réponse : un 2xx n'est pas une preuve de
// remise, un autre statut est journalisé. Le message reste lisible sur la page d'envoi.
async function notifyPhone(env, origin, child, recipient, body) {
  const whatsapp = parseJson(env.WHATSAPP || '{}');
  const target = isObject(whatsapp) && isObject(whatsapp[recipient]) ? whatsapp[recipient] : {};
  const phone = toText(target.phone).trim();
  const apiKey = toText(target.apikey).trim();
  if (phone === '' || apiKey === '') {
    return;
  }

  const replyUrl = origin + '/envoyer/?de=' + encodeURIComponent(recipient);
  const text = child + ' a écrit : ' + body + '\n\nRépondre : ' + replyUrl;
  const query = new URLSearchParams({ phone, text, apikey: apiKey }).toString().replace(/\+/g, '%20');
  try {
    const response = await fetch('https://api.callmebot.com/whatsapp.php?' + query, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) {
      // L'URL contient la clé : seule la destinataire est journalisée.
      console.error('Messager WhatsApp notification to ' + recipient + ' failed: HTTP ' + response.status);
    }
  } catch (error) {
    console.error('Messager WhatsApp notification to ' + recipient + ' failed: ' + error.name);
  }
}

// Exécute une requête D1 ; une erreur est journalisée et devient une réponse 500 au message donné.
async function query(label, errorMessage, run) {
  try {
    return { value: await run() };
  } catch (error) {
    console.error('Messager ' + label + ': ' + error.message);
    return { error: respond({ error: errorMessage }, 500) };
  }
}

async function handleApi(request, env, ctx) {
  if (!env.FAMILY_CODE || !env.DB) {
    return respond({ error: 'Configuration incorrecte.' }, 503);
  }
  const family = familyConfig(env.FAMILY);
  if (family === null) {
    return respond({ error: 'Configuration de la famille incorrecte.' }, 503);
  }
  const senderKeys = Object.keys(family.senders);

  const providedCode = request.headers.get('X-Family-Code') || '';
  if (providedCode === '' || !(await sameSecret(env.FAMILY_CODE, providedCode))) {
    return respond({ error: 'Code famille incorrect.' }, 401);
  }

  const params = new URL(request.url).searchParams;
  const db = env.DB;

  if (request.method === 'GET') {
    // Famille vue par les pages : champs listés un à un, jamais les secrets (code, WhatsApp).
    if (params.has('config')) {
      const senders = senderKeys.map((key) => ({ key, label: family.senders[key].label, theme: family.senders[key].theme }));
      return respond({ family: { child: family.child, senders, quick_messages: family.quick_messages, night: family.night } });
    }

    if (params.has('saved')) {
      const sender = params.get('saved');
      if (!senderKeys.includes(sender)) return respond({ error: 'Expéditeur inconnu.' }, 400);
      const result = await query('saved messages read', 'Impossible de lire les messages sauvegardés.', () =>
        db.prepare('SELECT id, body, sound FROM saved_messages WHERE sender = ? ORDER BY id DESC').bind(sender).all());
      return result.error || respond({ saved: result.value.results });
    }

    if (params.has('history')) {
      const sender = params.get('history');
      if (!senderKeys.includes(sender)) return respond({ error: 'Expéditeur inconnu.' }, 400);
      const result = await query('history read', 'Impossible de lire l’historique.', () =>
        db.prepare('SELECT id, body, sound, flash, created_at, acknowledged_at, reply FROM messages WHERE sender = ? AND history_cleared = 0 ORDER BY id DESC').bind(sender).all());
      return result.error || respond({ history: result.value.results });
    }

    if (params.has('child')) {
      const recipient = params.get('child');
      if (!senderKeys.includes(recipient)) return respond({ error: 'Destinataire inconnue.' }, 400);
      const result = await query('child messages read', 'Impossible de lire les messages reçus.', () =>
        db.prepare('SELECT id, body, created_at FROM child_messages WHERE recipient = ? ORDER BY id DESC').bind(recipient).all());
      return result.error || respond({ child: result.value.results });
    }

    const result = await query('messages read', 'Impossible de lire les messages.', () =>
      db.prepare('SELECT id, sender, body, sound, flash, created_at, acknowledged_at, reply FROM messages ORDER BY id DESC LIMIT 1').first());
    return result.error || respond({ message: result.value || null });
  }

  if (request.method !== 'POST') {
    return respond({ error: 'Méthode non autorisée.' }, 405, { Allow: 'GET, POST' });
  }

  const input = parseJson(await request.text());
  if (!isObject(input)) {
    return respond({ error: 'Requête incorrecte.' }, 400);
  }

  const action = toText(input.action);
  const now = Date.now();

  if (action === 'send') {
    const sender = toText(input.sender);
    const body = normalizeBody(input.body);
    const sound = input.sound == null ? 'carillon' : toText(input.sound);
    const flash = isEmpty(input.flash) ? 0 : 1;
    if (!senderKeys.includes(sender) || !SOUNDS.includes(sound) || body === '') {
      return respond({ error: 'Le message est incomplet.' }, 400);
    }
    // Insertion et purge dans un même lot : D1 l'exécute comme une transaction.
    const result = await query('messages send', 'Impossible d’envoyer le message.', () => db.batch([
      db.prepare('INSERT INTO messages (sender, body, sound, flash, created_at) VALUES (?, ?, ?, ?, ?)').bind(sender, body, sound, flash, now),
      db.prepare('DELETE FROM messages WHERE id NOT IN (SELECT id FROM messages ORDER BY id DESC LIMIT ?)').bind(KEPT_MESSAGES),
    ]));
    return result.error || respond({ ok: true, id: result.value[0].meta.last_row_id, created_at: now }, 201);
  }

  if (action === 'child_send') {
    // L'enfant écrit à l'une des expéditrices : ce sont les seules destinataires possibles.
    const recipient = toText(input.recipient);
    const body = normalizeBody(input.body);
    if (!senderKeys.includes(recipient) || body === '') {
      return respond({ error: 'Le message est incomplet.' }, 400);
    }
    // Table à part : l'iPad affiche la dernière ligne de `messages`, il ne doit pas recevoir ses propres messages.
    const result = await query('child messages send', 'Impossible d’envoyer le message.', () => db.batch([
      db.prepare('INSERT INTO child_messages (recipient, body, created_at) VALUES (?, ?, ?)').bind(recipient, body, now),
      db.prepare('DELETE FROM child_messages WHERE id NOT IN (SELECT id FROM child_messages ORDER BY id DESC LIMIT ?)').bind(KEPT_MESSAGES),
    ]));
    if (result.error) return result.error;
    // L'iPad n'attend pas WhatsApp : l'appel à CallMeBot continue après la réponse.
    ctx.waitUntil(notifyPhone(env, new URL(request.url).origin, family.child, recipient, body));
    return respond({ ok: true, id: result.value[0].meta.last_row_id, created_at: now }, 201);
  }

  if (action === 'acknowledge') {
    const id = positiveId(input.id);
    const reply = input.reply == null ? 'compris' : toText(input.reply);
    if (id === null || !REPLIES.includes(reply)) {
      return respond({ error: 'Message incorrect.' }, 400);
    }
    const result = await query('messages acknowledge', 'Impossible de confirmer le message.', () =>
      db.prepare('UPDATE messages SET acknowledged_at = COALESCE(acknowledged_at, ?), reply = COALESCE(reply, ?) WHERE id = ?').bind(now, reply, id).run());
    return result.error || respond({ ok: true, acknowledged_at: now });
  }

  if (action === 'save') {
    const sender = toText(input.sender);
    const body = normalizeBody(input.body);
    const sound = input.sound == null ? 'carillon' : toText(input.sound);
    if (!senderKeys.includes(sender) || !SOUNDS.includes(sound) || body === '') {
      return respond({ error: 'Le message est incomplet.' }, 400);
    }
    // Sauvegarder deux fois le même texte met simplement à jour son son.
    const result = await query('saved messages save', 'Impossible de sauvegarder le message.', () =>
      db.prepare('INSERT INTO saved_messages (sender, body, sound, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (sender, body) DO UPDATE SET sound = excluded.sound').bind(sender, body, sound, now).run());
    return result.error || respond({ ok: true }, 201);
  }

  if (action === 'unsave') {
    const sender = toText(input.sender);
    const id = positiveId(input.id);
    if (!senderKeys.includes(sender) || id === null) {
      return respond({ error: 'Message incorrect.' }, 400);
    }
    // Le filtre sur l'expéditeur évite qu'une page supprime par erreur un message de l'autre personne.
    // Ce n'est pas un contrôle d'accès : l'expéditeur est déclaré par le client, seul le code famille protège l'API.
    const result = await query('saved messages delete', 'Impossible de supprimer le message.', () =>
      db.prepare('DELETE FROM saved_messages WHERE id = ? AND sender = ?').bind(id, sender).run());
    return result.error || respond({ ok: true });
  }

  if (action === 'clear_history') {
    const sender = toText(input.sender);
    if (!senderKeys.includes(sender)) {
      return respond({ error: 'Expéditeur inconnu.' }, 400);
    }
    // Masquer plutôt que supprimer : l'iPad affiche la dernière ligne de la table et sonne quand son id change.
    // Effacer le dernier message ferait réapparaître un message plus ancien, joué comme s'il était nouveau.
    const result = await query('history clear', 'Impossible de supprimer l’historique.', () =>
      db.prepare('UPDATE messages SET history_cleared = 1 WHERE sender = ?').bind(sender).run());
    return result.error || respond({ ok: true });
  }

  return respond({ error: 'Action inconnue.' }, 400);
}

export default {
  async fetch(request, env, ctx) {
    // Seul /api/* atteint ce code (run_worker_first) ; le reste est servi par les static assets.
    if (new URL(request.url).pathname === '/api/messages.php') {
      return handleApi(request, env, ctx);
    }
    return respond({ error: 'Introuvable.' }, 404);
  },
};
