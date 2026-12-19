<?php
// Reprise d'une ancienne installation (docker/worker-legacy.env) : tout ce que l'ancien code acceptait dans
// les secrets FAMILY, WHATSAPP et FAMILY_CODE doit être repris, téléphones WhatsApp compris.
declare(strict_types=1);

$apiUrl = getenv('LEGACY_API_URL') ?: 'http://worker-legacy:8787/api/messages.php';
$adminUrl = getenv('LEGACY_ADMIN_URL') ?: 'http://worker-legacy:8787/api/admin';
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

[$status, $json] = request('GET', '?config');
$family = $json['family'] ?? [];
check('ancienne famille reprise, même code famille', $status === 200 && ($family['child'] ?? null) === 'Léo-Alexandre-Maximilien de la Grande Famille');
check('21 personnes reprises', count($family['senders'] ?? []) === 21);
check('nom long repris tel quel', ($family['senders'][1]['label'] ?? null) === 'Mamie de la maison au bord de la mer, la vraie');
check('31 messages rapides repris', count($family['quick_messages'] ?? []) === 31);
check('horaires de nuit repris', ($family['night'] ?? null) === ['start' => 20 * 60 + 30, 'end' => 7 * 60 + 45]);

[$status, $json, $raw] = admin('GET');
$senders = $json['family']['senders'] ?? [];
check('WhatsApp de Papa repris', ($senders[0]['whatsapp_phone'] ?? null) === '+33600000001' && ($senders[0]['whatsapp_apikey_set'] ?? null) === true);
check('WhatsApp de Mamie repris, clé avec espace comprise', ($senders[1]['whatsapp_phone'] ?? null) === '+33600000002' && ($senders[1]['whatsapp_apikey_set'] ?? null) === true);
check('personne sans WhatsApp', array_key_exists('whatsapp_phone', $senders[2] ?? []) && $senders[2]['whatsapp_phone'] === null && $senders[2]['whatsapp_apikey_set'] === false);
check('clés CallMeBot reprises jamais renvoyées', !str_contains($raw, '111111') && !str_contains($raw, '22 22'));

echo "$passes vérification(s) réussie(s), $failures échec(s).\n";
exit($failures === 0 ? 0 : 1);
