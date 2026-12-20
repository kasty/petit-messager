// API du backoffice (/api/admin, page public/admin/) : lecture et enregistrement de la famille,
// choix du code famille. Protégée par le secret ADMIN_CODE, distinct du code famille.

import {
  PHP_TRIM, MIN_FAMILY_CODE, toText, isObject, parseJson, timeOfDay,
  loadOrImportFamily, validateFamilyDocument, saveFamily, setFamilyCode,
} from './family.js';
import { respond, query, sameSecret } from './http.js';

// Famille vue par le backoffice : jamais la clé CallMeBot ni l'empreinte du code famille.
function adminView(family) {
  if (family === null) return { configured: false, family_code_set: false, family: null };
  return {
    configured: true,
    family_code_set: family.code !== null,
    family: {
      child: family.child,
      night: { start: timeOfDay(family.night.start), end: timeOfDay(family.night.end) },
      senders: family.senders.map((sender) => ({
        key: sender.key,
        label: sender.label,
        theme: sender.theme,
        archived: sender.archived,
        whatsapp_phone: sender.whatsapp_phone || null,
        whatsapp_apikey_set: Boolean(sender.whatsapp_apikey),
      })),
      quick_messages: family.quick_messages.map((message) => ({ body: message.body, sound: message.sound })),
    },
  };
}

export async function handleAdmin(request, env) {
  if (!env.DB || !env.ADMIN_CODE) {
    return respond({ error: 'Code administrateur non configuré.' }, 503);
  }
  if (!(await sameSecret(env.ADMIN_CODE, request.headers.get('X-Admin-Code') || ''))) {
    return respond({ error: 'Code administrateur incorrect.' }, 401);
  }
  const db = env.DB;
  // La reprise des anciens secrets passe aussi par ici : un premier enregistrement depuis le
  // backoffice ne doit pas empêcher de reprendre le code famille.
  const loaded = await query('admin family read', 'Impossible de lire la famille.', () => loadOrImportFamily(db, env));
  if (loaded.error) return loaded.error;

  if (request.method === 'GET') {
    return respond(adminView(loaded.value));
  }
  if (request.method !== 'POST') {
    return respond({ error: 'Méthode non autorisée.' }, 405, { Allow: 'GET, POST' });
  }

  const input = parseJson(await request.text());
  if (!isObject(input)) {
    return respond({ error: 'Requête incorrecte.' }, 400);
  }
  const action = toText(input.action);

  if (action === 'save_family') {
    const result = validateFamilyDocument(input.family, loaded.value ? loaded.value.senders : []);
    if (result.fields) {
      return respond({ error: 'Certains champs sont incorrects.', fields: result.fields }, 400);
    }
    const saved = await query('admin family save', 'Impossible d’enregistrer la famille.', async () => {
      await saveFamily(db, result.family);
      return loadOrImportFamily(db, env);
    });
    return saved.error || respond({ ok: true, family: adminView(saved.value).family });
  }

  if (action === 'set_family_code') {
    // Même nettoyage que la porte de code des pages, qui retire les espaces autour du code saisi.
    const code = toText(input.code).replace(PHP_TRIM, '');
    if (Array.from(code).length < MIN_FAMILY_CODE) {
      return respond({ error: 'Certains champs sont incorrects.', fields: { code: `${MIN_FAMILY_CODE} caractères au moins.` } }, 400);
    }
    const result = await query('admin family code', 'Impossible de changer le code famille.', () => setFamilyCode(db, code));
    if (result.error) return result.error;
    return result.value ? respond({ ok: true }) : respond({ error: 'Enregistrez d’abord la famille.' }, 409);
  }

  return respond({ error: 'Action inconnue.' }, 400);
}
