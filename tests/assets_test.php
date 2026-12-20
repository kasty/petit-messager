<?php
// Fichiers servis par le Worker Cloudflare (dossier public/, en-têtes de public/_headers) : lancé par scripts/test.sh.
declare(strict_types=1);

$siteUrl = rtrim(getenv('SITE_URL') ?: 'http://worker:8787', '/');
$failures = 0;
$passes = 0;

// Statut et en-têtes (noms en minuscules) d'un GET, sans suivre les redirections.
function fetchHeaders(string $path): array
{
    global $siteUrl;
    $context = stream_context_create(['http' => ['ignore_errors' => true, 'follow_location' => 0, 'timeout' => 10]]);
    $response = @file_get_contents($siteUrl . $path, false, $context);
    $status = 0;
    $headers = [];
    foreach ($response === false ? [] : $http_response_header as $line) {
        if (preg_match('#^HTTP/\S+ (\d{3})#', $line, $match)) {
            $status = (int) $match[1];
        } elseif (strpos($line, ':') !== false) {
            [$name, $value] = explode(':', $line, 2);
            $headers[strtolower(trim($name))] = trim($value);
        }
    }
    return [$status, $headers];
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

// Pages et sons servis, pages jamais mises en cache.
foreach (['/', '/envoyer/', '/ipad/', '/admin/', '/sounds/carillon.wav', '/notification.wav'] as $path) {
    [$status, $headers] = fetchHeaders($path);
    check("$path servi", $status === 200);
    check("$path avec les en-têtes de sécurité", ($headers['x-frame-options'] ?? '') === 'DENY' && ($headers['x-content-type-options'] ?? '') === 'nosniff');
}
foreach (['/', '/envoyer/', '/ipad/', '/admin/'] as $path) {
    check("$path jamais mis en cache", strpos(fetchHeaders($path)[1]['cache-control'] ?? '', 'no-store') !== false);
}

// Tout le reste du dépôt est invisible, en particulier ce qui décrit la configuration.
$hidden = [
    '/wrangler.jsonc', '/package.json', '/src/worker.js', '/d1/migrations/0001_initial.sql',
    '/docker/worker.env', '/docker/worker-blank.env', '/README.md', '/CLAUDE.md', '/public/index.html',
    '/api/messages.php.bak', '/tests/api_test.php', '/scripts/test.sh', '/_headers',
    '/.git/config', '/.github/workflows/deploy.yml', '/.wrangler/',
];
foreach ($hidden as $path) {
    $status = fetchHeaders($path)[0];
    check("$path non servi (statut $status)", $status === 404);
}

echo "$passes vérification(s) réussie(s), $failures échec(s).\n";
exit($failures === 0 ? 0 : 1);
