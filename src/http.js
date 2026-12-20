// Réponses JSON de l'API, communes aux pages (/api/messages.php) et au backoffice (/api/admin).

const API_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
};

export function respond(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...API_HEADERS, ...extraHeaders } });
}

// Exécute une requête D1 ; une erreur est journalisée et devient une réponse 500 au message donné.
export async function query(label, errorMessage, run) {
  try {
    return { value: await run() };
  } catch (error) {
    console.error('Messager ' + label + ': ' + error.message);
    return { error: respond({ error: errorMessage }, 500) };
  }
}

// Comparaison à temps constant d'un code, comme hash_equals. Les empreintes SHA-256 ont
// une taille fixe, exigée par timingSafeEqual : la longueur du code ne fuit pas non plus.
export async function sameSecret(expected, provided) {
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
    crypto.subtle.digest('SHA-256', encoder.encode(provided)),
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
}
