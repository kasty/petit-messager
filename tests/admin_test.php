<?php
// Tests de l'API d'administration (/api/admin), lancés par scripts/test.sh après api_test.php,
// sur la famille de test reprise du secret FAMILY de docker/worker.env.
declare(strict_types=1);

$apiUrl = getenv('API_URL') ?: 'http://worker:8787/api/messages.php';
$adminUrl = getenv('ADMIN_URL') ?: 'http://worker:8787/api/admin';
$failures = 0;
$passes = 0;

function call(string $url, string $method, ?array $body, array $headers): array
{
    $headers[] = 'Content-Type: application/json';
    $options = ['method' => $method, 'header' => implode("\r\n", $headers), 'ignore_errors' => true, 'timeout' => 10];
    if ($body !== null) {
        $options['content'] = json_encode($body);
    }
    $response = @file_get_contents($url, false, stream_context_create(['http' => $options]));
    $status = 0;
    foreach ($response === false ? [] : $http_response_header as $header) {
        if (preg_match('#^HTTP/\S+ (\d{3})#', $header, $match)) {
            $status = (int) $match[1];
        }
    }
    return [$status, $response === false ? null : json_decode($response, true), (string) $response];
}

// API publique, avec le code famille.
function request(string $method, string $query = '', ?array $body = null, ?string $code = 'test'): array
{
    global $apiUrl;
    return call($apiUrl . $query, $method, $body, $code === null ? [] : ['X-Family-Code: ' . $code]);
}

// API d'administration, avec le code administrateur.
function admin(string $method, ?array $body = null, ?string $code = 'admin-test'): array
{
    global $adminUrl;
    return call($adminUrl, $method, $body, $code === null ? [] : ['X-Admin-Code: ' . $code]);
}

function save(array $family): array
{
    return admin('POST', ['action' => 'save_family', 'family' => $family]);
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

function child(): ?string
{
    return request('GET', '?config')[1]['family']['child'] ?? null;
}

// Codes séparés
check('admin sans code → 401', admin('GET', null, null)[0] === 401);
check('admin avec un mauvais code → 401', admin('GET', null, 'faux')[0] === 401);
check('admin avec le code famille → 401', admin('GET', null, 'test')[0] === 401);
check('API publique avec le code admin → 401', request('GET', '?config', null, 'admin-test')[0] === 401);

// Lecture : famille reprise, aucun secret
[$status, $json, $raw] = admin('GET');
check('famille reprise lue', $status === 200 && ($json['configured'] ?? null) === true && ($json['family_code_set'] ?? null) === true && ($json['family']['child'] ?? null) === 'Léo');
check('personnes avec clé, nom, couleur, archivage et WhatsApp', ($json['family']['senders'][1] ?? null) === ['key' => 'mamie', 'label' => 'Mamie', 'theme' => 'menthe', 'archived' => false, 'whatsapp_phone' => null, 'whatsapp_apikey_set' => false]);
check('horaires au format HH:MM', ($json['family']['night'] ?? null) === ['start' => '21:00', 'end' => '09:00']);
check('aucun secret renvoyé', !preg_match('/"whatsapp_apikey"|code_hash|code_salt|admin-test/', $raw));
$doc = $json['family'];

// Enregistrement, sans nouvelle reprise des secrets
$doc['child'] = 'Zoé';
check('enregistrement accepté', save($doc)[0] === 200);
check('prénom modifié visible par les pages, reprise non rejouée', child() === 'Zoé');
check('emoji des messages rapides intact après enregistrement', (request('GET', '?config')[1]['family']['quick_messages'][0]['body'] ?? null) === 'À table ! 🍝');

// Une famille invalide n'écrit rien
$bad = $doc;
$bad['child'] = 'Autre';
$bad['night']['start'] = '25:00';
$bad['senders'][0]['theme'] = 'rouge';
[$status, $json] = save($bad);
check('famille invalide → 400 champ par champ', $status === 400 && isset($json['fields']['night.start'], $json['fields']['senders.0.theme']) && !isset($json['fields']['child']));
check('famille invalide : rien écrit', child() === 'Zoé');
$bad = $doc;
$bad['child'] = '  ';
check('enfant vide → 400', (save($bad)[1]['fields']['child'] ?? null) !== null);
$bad = $doc;
$bad['quick_messages'][0]['sound'] = 'tambour';
check('son inconnu → 400', isset(save($bad)[1]['fields']['quick_messages.0.sound']));
$bad = $doc;
$bad['senders'][0]['archived'] = true;
$bad['senders'][1]['archived'] = true;
check('toutes les personnes archivées → 400', isset(save($bad)[1]['fields']['senders']));
$bad = $doc;
array_pop($bad['senders']);
check('personne retirée au lieu d’être archivée → 400', isset(save($bad)[1]['fields']['senders']));
check('personne retirée : rien écrit', array_column(request('GET', '?config')[1]['family']['senders'], 'key') === ['papa', 'mamie']);
$bad = $doc;
$bad['senders'][0]['key'] = 'inconnue';
check('clé inventée → 400', isset(save($bad)[1]['fields']['senders.0.key']));

// Clés
$add = $doc;
$add['senders'][] = ['label' => 'Tata Élodie', 'theme' => 'corail'];
$add['senders'][] = ['label' => 'Tata Élodie', 'theme' => 'ciel'];
[$status, $json] = save($add);
check('clés tirées du nom, sans doublon', $status === 200 && array_column($json['family']['senders'] ?? [], 'key') === ['papa', 'mamie', 'tata-elodie', 'tata-elodie-2']);
$doc = $json['family'];
$doc['senders'][0]['label'] = 'Papounet';
[$status, $json] = save($doc);
check('renommer garde la clé', $status === 200 && ($json['family']['senders'][0]['key'] ?? null) === 'papa' && ($json['family']['senders'][0]['label'] ?? null) === 'Papounet');
check('renommer garde l’historique', request('GET', '?history=papa')[0] === 200);
$doc = $json['family'];

// Ordre
$moved = $doc;
[$moved['senders'][2], $moved['senders'][3]] = [$moved['senders'][3], $moved['senders'][2]];
save($moved);
check('ordre des personnes enregistré', array_column(request('GET', '?config')[1]['family']['senders'], 'key') === ['papa', 'mamie', 'tata-elodie-2', 'tata-elodie']);
save($doc);

// Archivage
request('POST', '', ['action' => 'save', 'sender' => 'mamie', 'body' => 'Message gardé', 'sound' => 'pop']);
$archived = $doc;
$archived['senders'][1]['archived'] = true;
check('archivage accepté', save($archived)[0] === 200);
check('personne archivée absente des pages', !in_array('mamie', array_column(request('GET', '?config')[1]['family']['senders'], 'key'), true));
check('personne archivée : envoi refusé', request('POST', '', ['action' => 'send', 'sender' => 'mamie', 'body' => 'x'])[0] === 400);
check('personne archivée : l’enfant ne peut plus lui écrire', request('POST', '', ['action' => 'child_send', 'recipient' => 'mamie', 'body' => 'x'])[0] === 400);
check('personne archivée visible dans le backoffice', (admin('GET')[1]['family']['senders'][1]['archived'] ?? null) === true);
check('restauration acceptée', save($doc)[0] === 200);
check('personne restaurée avec ses messages sauvegardés', array_column(request('GET', '?saved=mamie')[1]['saved'] ?? [], 'body') === ['Message gardé']);

// WhatsApp : la clé CallMeBot ne ressort jamais
$whatsapp = $doc;
$whatsapp['senders'][0]['whatsapp_phone'] = '+33 6 00 00 00 00';
$whatsapp['senders'][0]['whatsapp_apikey'] = '123456';
[$status, $json, $raw] = save($whatsapp);
check('WhatsApp enregistré', $status === 200 && ($json['family']['senders'][0]['whatsapp_phone'] ?? null) === '+33600000000' && ($json['family']['senders'][0]['whatsapp_apikey_set'] ?? null) === true);
check('clé CallMeBot jamais renvoyée', !str_contains($raw, '123456') && !str_contains(admin('GET')[2], '123456'));
$keep = $json['family'];
check('réenregistrer sans la clé la garde', (save($keep)[1]['family']['senders'][0]['whatsapp_apikey_set'] ?? null) === true);
$bad = $keep;
$bad['senders'][1]['whatsapp_phone'] = '+33611111111';
check('téléphone sans clé → 400', isset(save($bad)[1]['fields']['senders.1.whatsapp_apikey']));
$bad = $keep;
$bad['senders'][0]['whatsapp_phone'] = '06 00 00 00 00';
check('téléphone sans indicatif → 400', isset(save($bad)[1]['fields']['senders.0.whatsapp_phone']));
$clear = $keep;
$clear['senders'][0]['whatsapp_phone'] = '';
$clear['senders'][0]['clear_whatsapp_apikey'] = true;
[$status, $json] = save($clear);
$cleared = $json['family']['senders'][0] ?? [];
check('clé CallMeBot effacée', $status === 200 && ($cleared['whatsapp_apikey_set'] ?? null) === false && array_key_exists('whatsapp_phone', $cleared) && $cleared['whatsapp_phone'] === null);

// Requêtes incorrectes
check('action inconnue → 400', admin('POST', ['action' => 'danser'])[0] === 400);
check('corps sans famille → 400', admin('POST', ['action' => 'save_family'])[0] === 400);
check('méthode non autorisée → 405', admin('PUT', [])[0] === 405);

// Code famille, en dernier : il change le code des pages
check('code famille trop court → 400', isset(admin('POST', ['action' => 'set_family_code', 'code' => 'court'])[1]['fields']['code']));
check('nouveau code famille accepté', admin('POST', ['action' => 'set_family_code', 'code' => 'un code assez long'])[0] === 200);
check('ancien code famille refusé', request('GET', '?config')[0] === 401);
check('nouveau code famille accepté par les pages', request('GET', '?config', null, 'un code assez long')[0] === 200);
check('code famille toujours absent des réponses', !str_contains(admin('GET')[2], 'un code assez long'));

echo "$passes vérification(s) réussie(s), $failures échec(s).\n";
exit($failures === 0 ? 0 : 1);
