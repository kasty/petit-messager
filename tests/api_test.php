<?php
// Tests de l'API par HTTP, sans framework : lancés par scripts/test.sh sur une base neuve.
declare(strict_types=1);

$apiUrl = getenv('API_URL') ?: 'http://worker:8787/api/messages.php';
$failures = 0;
$passes = 0;

function request(string $method, string $query = '', ?array $body = null, ?string $code = 'test', ?string $rawBody = null): array
{
    global $apiUrl;
    $headers = ['Content-Type: application/json'];
    if ($code !== null) {
        $headers[] = 'X-Family-Code: ' . $code;
    }
    $options = ['method' => $method, 'header' => implode("\r\n", $headers), 'ignore_errors' => true, 'timeout' => 10];
    if ($rawBody !== null || $body !== null) {
        $options['content'] = $rawBody ?? json_encode($body);
    }
    $response = @file_get_contents($apiUrl . $query, false, stream_context_create(['http' => $options]));
    $status = 0;
    foreach ($response === false ? [] : $http_response_header as $header) {
        if (preg_match('#^HTTP/\S+ (\d{3})#', $header, $match)) {
            $status = (int) $match[1];
        }
    }
    return [$status, $response === false ? null : json_decode($response, true)];
}

function check(string $label, bool $condition): void
{
    global $failures, $passes;
    if ($condition) {
        $passes++;
        return;
    }
    $failures++;
    fwrite(STDERR, "ÉCHEC : $label\n");
}

function send(string $sender, string $body, string $sound = 'carillon', bool $flash = false): int
{
    [$status, $json] = request('POST', '', ['action' => 'send', 'sender' => $sender, 'body' => $body, 'sound' => $sound, 'flash' => $flash]);
    check("envoi « $body » accepté", $status === 201 && isset($json['id']));
    return (int) ($json['id'] ?? 0);
}

function latest(): ?array
{
    return request('GET')[1]['message'] ?? null;
}

// Attendre que le site réponde, sans appeler l'API : le premier appel déclenche la reprise de la famille.
$siteUrl = preg_replace('#/api/.*$#', '/', $apiUrl);
for ($try = 0; $try < 30 && @file_get_contents($siteUrl) === false; $try++) {
    sleep(1);
}

// Reprise simultanée : l'iPad et un téléphone peuvent appeler l'API au même instant après le déploiement.
$multi = curl_multi_init();
$handles = [];
for ($i = 0; $i < 5; $i++) {
    $handle = curl_init($apiUrl . '?config');
    curl_setopt_array($handle, [CURLOPT_RETURNTRANSFER => true, CURLOPT_HTTPHEADER => ['X-Family-Code: test'], CURLOPT_TIMEOUT => 10]);
    curl_multi_add_handle($multi, $handle);
    $handles[] = $handle;
}
do {
    curl_multi_exec($multi, $running);
    curl_multi_select($multi);
} while ($running > 0);
$statuses = array_map(fn($handle) => curl_getinfo($handle, CURLINFO_HTTP_CODE), $handles);
check('reprise simultanée : 5 réponses 200 (' . implode(', ', $statuses) . ')', $statuses === array_fill(0, 5, 200));
[$status, $json] = request('GET', '?config');
check('reprise simultanée : 2 personnes, sans doublon', $status === 200 && array_column($json['family']['senders'] ?? [], 'key') === ['papa', 'mamie']);
check('reprise simultanée : 2 messages rapides', count($json['family']['quick_messages'] ?? []) === 2);
if (request('GET')[0] !== 200) {
    fwrite(STDERR, "API injoignable à $apiUrl\n");
    exit(1);
}

// Authentification
check('sans code famille → 401', request('GET', '', null, null)[0] === 401);
check('mauvais code famille → 401', request('GET', '', null, 'faux')[0] === 401);
check('configuration sans code famille → 401', request('GET', '?config', null, null)[0] === 401);

// Famille de test déclarée dans docker/worker.env
[$status, $json] = request('GET', '?config');
$family = $json['family'] ?? [];
check('configuration lue', $status === 200 && ($family['child'] ?? null) === 'Léo');
check('expéditrices dans l’ordre déclaré', array_column($family['senders'] ?? [], 'key') === ['papa', 'mamie']);
check('libellé et thème transmis', ($family['senders'][1] ?? null) === ['key' => 'mamie', 'label' => 'Mamie', 'theme' => 'menthe']);
check('messages rapides transmis', ($family['quick_messages'][0] ?? null) === ['body' => 'À table ! 🍝', 'sound' => 'carillon']);
check('horaires de nuit en minutes', ($family['night'] ?? null) === ['start' => 21 * 60, 'end' => 9 * 60]);
check('aucun secret dans la configuration', array_keys($json) === ['family'] && array_keys($family) === ['child', 'senders', 'quick_messages', 'night']);

// Envoi et validation
check('expéditrice inconnue → 400', request('POST', '', ['action' => 'send', 'sender' => 'tonton', 'body' => 'x'])[0] === 400);
check('son inconnu → 400', request('POST', '', ['action' => 'send', 'sender' => 'papa', 'body' => 'x', 'sound' => 'klaxon'])[0] === 400);
check('texte vide → 400', request('POST', '', ['action' => 'send', 'sender' => 'papa', 'body' => '   '])[0] === 400);

$id = send('papa', '  À table !  ', 'aucun', true);
$message = latest();
check('le dernier message est celui envoyé', ($message['id'] ?? null) == $id);
check('texte nettoyé des espaces', ($message['body'] ?? null) === 'À table !');
check('son et clignotement conservés', ($message['sound'] ?? null) === 'aucun' && ($message['flash'] ?? null) == 1);
check('expéditrice conservée', ($message['sender'] ?? null) === 'papa');

send('mamie', str_repeat('é', 300));
check('texte tronqué à 220 caractères', mb_strlen((string) (latest()['body'] ?? ''), 'UTF-8') === 220);

// Accusé de lecture : la première réponse de l'enfant n'est pas écrasée
$id = send('papa', 'Viens nous voir');
check('réponse inconnue → 400', request('POST', '', ['action' => 'acknowledge', 'id' => $id, 'reply' => 'peut-être'])[0] === 400);
check('id invalide → 400', request('POST', '', ['action' => 'acknowledge', 'id' => 0])[0] === 400);
check('accusé accepté', request('POST', '', ['action' => 'acknowledge', 'id' => $id, 'reply' => 'oui'])[0] === 200);
request('POST', '', ['action' => 'acknowledge', 'id' => $id, 'reply' => 'non']);
$message = latest();
check('première réponse conservée', ($message['reply'] ?? null) === 'oui' && !empty($message['acknowledged_at']));

// Historique : effacer masque sans changer ce que lit l'iPad
check('historique d’une inconnue → 400', request('GET', '?history=tonton')[0] === 400);
$history = request('GET', '?history=papa')[1]['history'] ?? [];
check('historique de Papa limité à ses messages', count($history) === 2 && $history[0]['id'] == $id);
check('effacement accepté', request('POST', '', ['action' => 'clear_history', 'sender' => 'papa'])[0] === 200);
check('historique de Papa vide', (request('GET', '?history=papa')[1]['history'] ?? null) === []);
check('historique de Mamie intact', count(request('GET', '?history=mamie')[1]['history'] ?? []) === 1);
check('l’iPad lit toujours le dernier message', (latest()['id'] ?? null) == $id);

// Messages sauvegardés
check('sauvegardés d’une inconnue → 400', request('GET', '?saved=tonton')[0] === 400);
check('sauvegarde acceptée', request('POST', '', ['action' => 'save', 'sender' => 'papa', 'body' => 'Bonne nuit', 'sound' => 'doux'])[0] === 201);
request('POST', '', ['action' => 'save', 'sender' => 'papa', 'body' => 'Bonne nuit', 'sound' => 'pop']);
$saved = request('GET', '?saved=papa')[1]['saved'] ?? [];
check('un texte sauvegardé deux fois n’existe qu’une fois, avec le dernier son', count($saved) === 1 && $saved[0]['sound'] === 'pop');
$savedId = (int) ($saved[0]['id'] ?? 0);
request('POST', '', ['action' => 'unsave', 'sender' => 'mamie', 'id' => $savedId]);
check('Mamie ne supprime pas un message de Papa', count(request('GET', '?saved=papa')[1]['saved'] ?? []) === 1);
request('POST', '', ['action' => 'unsave', 'sender' => 'papa', 'id' => $savedId]);
check('Papa supprime son message', (request('GET', '?saved=papa')[1]['saved'] ?? null) === []);

// Messages de l'enfant : jamais dans la table que lit l'iPad
$before = latest();
check('destinataire inconnue → 400', request('POST', '', ['action' => 'child_send', 'recipient' => 'tonton', 'body' => 'x'])[0] === 400);
[$status] = request('POST', '', ['action' => 'child_send', 'recipient' => 'papa', 'body' => 'Coucou Papa']);
check('message de l’enfant accepté', $status === 201);
$received = request('GET', '?child=papa')[1]['child'] ?? [];
check('Papa lit le message de l’enfant', count($received) === 1 && $received[0]['body'] === 'Coucou Papa');
check('Mamie ne le lit pas', (request('GET', '?child=mamie')[1]['child'] ?? null) === []);
check('l’iPad ne reçoit pas le message de l’enfant', latest() === $before);

// Seuls les 30 derniers messages sont conservés, toutes expéditrices confondues :
// le message de Papa envoyé juste avant les 31 de Mamie doit disparaître.
send('papa', 'Bientôt purgé');
for ($i = 1; $i <= 31; $i++) {
    send('mamie', "Message $i");
}
check('30 messages conservés au plus', count(request('GET', '?history=mamie')[1]['history'] ?? []) === 30);
check('purge commune aux deux expéditrices', (request('GET', '?history=papa')[1]['history'] ?? null) === []);

// Idem pour les messages de l'enfant : ceux adressés à Papa partent avec les 31 suivants pour Mamie.
for ($i = 1; $i <= 31; $i++) {
    request('POST', '', ['action' => 'child_send', 'recipient' => 'mamie', 'body' => "Coucou $i"]);
}
check('30 messages de l’enfant conservés au plus', count(request('GET', '?child=mamie')[1]['child'] ?? []) === 30);
check('purge commune aux deux destinataires', (request('GET', '?child=papa')[1]['child'] ?? null) === []);

// Requêtes incorrectes
check('action inconnue → 400', request('POST', '', ['action' => 'danser'])[0] === 400);
check('JSON invalide → 400', request('POST', rawBody: '{')[0] === 400);
check('méthode non autorisée → 405', request('PUT', '', [])[0] === 405);

echo "$passes vérification(s) réussie(s), $failures échec(s).\n";
exit($failures === 0 ? 0 : 1);
