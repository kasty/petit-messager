<?php
// Vérification d'un site publié, lancée par .github/workflows/deploy.yml et par scripts/test.sh.
// Une installation neuve n'a pas encore de famille : c'est un avertissement, pas une erreur.
// Les lignes « ::warning:: » s'affichent comme avertissements dans le résumé de GitHub Actions.
declare(strict_types=1);

$siteUrl = rtrim(getenv('SITE_URL') ?: 'http://worker:8787', '/');

// Statut et corps d'un GET sans code. Une nouvelle version met quelques secondes à arriver partout :
// on réessaie jusqu'à obtenir un des statuts attendus.
function probe(string $path, array $expected): array
{
    global $siteUrl;
    $result = [0, ''];
    for ($try = 0; $try < 12; $try++) {
        $body = @file_get_contents($siteUrl . $path, false, stream_context_create(['http' => ['ignore_errors' => true, 'timeout' => 10]]));
        $status = 0;
        foreach ($body === false ? [] : $http_response_header as $header) {
            if (preg_match('#^HTTP/\S+ (\d{3})#', $header, $match)) {
                $status = (int) $match[1];
            }
        }
        $result = [$status, (string) $body];
        if (in_array($status, $expected, true)) {
            return $result;
        }
        sleep(5);
    }
    return $result;
}

// Sans code famille, l'API refuse (401) ; 503 « rendez-vous sur /admin/ » si la famille ou le code famille
// ne sont pas encore enregistrés. Tout autre 503 (base absente) est une erreur.
[$status, $body] = probe('/api/messages.php', [401, 503]);
if ($status === 503 && str_contains($body, '/admin/')) {
    echo "::warning::Famille ou code famille pas encore enregistrés : ouvrez /admin/ sur le site. Si l'installation utilisait le secret FAMILY, sa reprise a échoué : voir les journaux du Worker.\n";
} elseif ($status !== 401) {
    fwrite(STDERR, "L'API répond $status au lieu de 401 : vérifiez la base D1 et le déploiement (README).\n");
    exit(1);
}

// Sans code administrateur, le backoffice refuse (401) ; 503 si le secret ADMIN_CODE manque.
[$status] = probe('/api/admin', [401, 503]);
if ($status === 503) {
    echo "::warning::Le secret ADMIN_CODE n'est pas enregistré : npx wrangler secret put ADMIN_CODE (README).\n";
} elseif ($status !== 401) {
    fwrite(STDERR, "L'API d'administration répond $status au lieu de 401.\n");
    exit(1);
}

echo "Site publié vérifié.\n";
