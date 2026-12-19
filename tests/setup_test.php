<?php
// Installation neuve, comme après le bouton « Deploy to Cloudflare » : un Worker sans famille ni code
// famille (docker/worker-blank.env), configuré entièrement depuis l'API d'administration.
declare(strict_types=1);

$apiUrl = getenv('BLANK_API_URL') ?: 'http://worker-blank:8787/api/messages.php';
$adminUrl = getenv('BLANK_ADMIN_URL') ?: 'http://worker-blank:8787/api/admin';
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

[$status, $json] = request('GET', '?config', null, null);
check('installation neuve : 503 qui renvoie vers /admin/', $status === 503 && str_contains($json['error'] ?? '', '/admin/'));
check('admin : famille pas encore configurée', admin('GET')[1] === ['configured' => false, 'family_code_set' => false, 'family' => null]);
check('code famille avant la famille → 409', admin('POST', ['action' => 'set_family_code', 'code' => 'un code assez long'])[0] === 409);

$family = ['child' => 'Léo', 'night' => ['start' => '21:00', 'end' => '09:00'], 'senders' => [['label' => 'Papa', 'theme' => 'prune']], 'quick_messages' => []];
check('première famille enregistrée', admin('POST', ['action' => 'save_family', 'family' => $family])[0] === 200);
foreach ([null, '', 'test', 'n’importe quoi'] as $code) {
    [$status, $json] = request('GET', '?config', null, $code);
    check('famille sans code famille : 503 pour ' . var_export($code, true), $status === 503 && str_contains($json['error'] ?? '', '/admin/'));
}
check('admin : famille configurée, code famille à choisir', (admin('GET')[1]['family_code_set'] ?? null) === false);

check('code famille choisi', admin('POST', ['action' => 'set_family_code', 'code' => 'un code assez long'])[0] === 200);
check('pages ouvertes avec ce code', (request('GET', '?config', null, 'un code assez long')[1]['family']['senders'][0]['key'] ?? null) === 'papa');
check('pages sans code → 401', request('GET', '?config', null, null)[0] === 401);

echo "$passes vérification(s) réussie(s), $failures échec(s).\n";
exit($failures === 0 ? 0 : 1);
