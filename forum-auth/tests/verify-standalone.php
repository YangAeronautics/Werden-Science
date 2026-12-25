<?php

declare(strict_types=1);

/**
 * W219 P0: standalone verifier tests against a real Keycloak access token.
 * Runs with Flarum's vendor autoloader on the test host; never prints tokens.
 *
 * Env: W219_KC_TOKEN (required), W219_KC_ID_TOKEN (optional),
 *      W219_ALLOWED_CLIENTS (comma list), W219_AUDIENCE, W219_ISSUER.
 * Output: JSON summary on stdout; exit code 0 only when every case passes.
 */

$autoload = getenv('FLARUM_AUTOLOAD') ?: '/opt/flarum/vendor/autoload.php';
require $autoload;
require __DIR__ . '/../src/JwtRejected.php';
require __DIR__ . '/../src/KeycloakVerifier.php';

use GuzzleHttp\Client;
use Werden\ForumAuth\JwtRejected;
use Werden\ForumAuth\KeycloakVerifier;

$readSecret = static function (string $envName, string $fileEnvName): string {
    $file = getenv($fileEnvName);
    if (is_string($file) && $file !== '' && is_readable($file)) {
        return trim((string) file_get_contents($file));
    }

    return getenv($envName) ?: '';
};
$accessToken = $readSecret('W219_KC_TOKEN', 'W219_KC_TOKEN_FILE');
$idToken = $readSecret('W219_KC_ID_TOKEN', 'W219_KC_ID_TOKEN_FILE');
$allowedClients = array_values(array_filter(array_map('trim', explode(',', getenv('W219_ALLOWED_CLIENTS') ?: 'w219-spike'))));
$audience = getenv('W219_AUDIENCE') ?: '';
$issuer = getenv('W219_ISSUER') ?: 'https://accounts.werdenai.com/realms/werden';

if ($accessToken === '') {
    fwrite(STDERR, "W219_KC_TOKEN is required\n");
    exit(2);
}

$http = new Client(['timeout' => 15, 'connect_timeout' => 5, 'http_errors' => false]);
$cache = [];

$make = static function (array $overrides = []) use ($issuer, $allowedClients, $audience, $http, &$cache): KeycloakVerifier {
    return new KeycloakVerifier(
        $overrides['issuer'] ?? $issuer,
        $overrides['clients'] ?? $allowedClients,
        $overrides['audience'] ?? $audience,
        $overrides['role'] ?? '',
        '',
        static function (string $url) use ($http): array {
            $response = $http->get($url, ['headers' => ['Accept' => 'application/json']]);
            $json = json_decode((string) $response->getBody(), true);
            if (! is_array($json) || ! isset($json['keys']) || ! is_array($json['keys'])) {
                throw new RuntimeException('bad JWKS');
            }

            return $json;
        },
        static fn (string $key): mixed => $cache[$key] ?? null,
        static function (string $key, mixed $value, int $ttl) use (&$cache): void {
            $cache[$key] = $value;
        },
    );
};

$results = [];
$check = static function (string $name, string $expectedReason, callable $call) use (&$results): bool {
    try {
        $call();
        $results[] = ['name' => $name, 'expected' => $expectedReason, 'actual' => 'accepted', 'pass' => false];

        return false;
    } catch (JwtRejected $rejected) {
        $pass = $rejected->reason === $expectedReason;
        $results[] = ['name' => $name, 'expected' => $expectedReason, 'actual' => $rejected->reason, 'pass' => $pass];

        return $pass;
    }
};

// 1. Real access token accepted; record non-secret claim summary only.
try {
    $claims = $make()->verify($accessToken);
    $toTimestamp = static function (mixed $value): ?int {
        if ($value instanceof DateTimeInterface) {
            return $value->getTimestamp();
        }

        return is_numeric($value) ? (int) $value : null;
    };
    $exp = $toTimestamp($claims['exp'] ?? null);
    $iat = $toTimestamp($claims['iat'] ?? null);
    $results[] = [
        'name' => 'valid_access_token',
        'expected' => 'accepted',
        'actual' => 'accepted',
        'pass' => true,
        'claims' => [
            'iss' => $claims['iss'] ?? null,
            'azp' => $claims['azp'] ?? null,
            'aud' => $claims['aud'] ?? null,
            'typ' => $claims['typ'] ?? null,
            'sub' => $claims['sub'] ?? null,
            'email_verified' => $claims['email_verified'] ?? null,
            'has_realm_access' => isset($claims['realm_access']['roles']),
            'lifetime_seconds' => $exp !== null && $iat !== null ? $exp - $iat : null,
        ],
    ];
} catch (JwtRejected $rejected) {
    $results[] = ['name' => 'valid_access_token', 'expected' => 'accepted', 'actual' => $rejected->reason, 'pass' => false];
}

// 2. Tampered signature.
$parts = explode('.', $accessToken);
$sig = $parts[2] ?? '';
$tampered = $parts[0] . '.' . ($parts[1] ?? '') . '.' . substr($sig, 0, -1) . (str_ends_with($sig, 'A') ? 'B' : 'A');
$check('tampered_signature', 'invalid_signature', static fn () => $make()->verify($tampered));

// 3. Wrong issuer.
$check('wrong_issuer', 'bad_issuer', static fn () => $make(['issuer' => 'https://evil.example/realms/werden'])->verify($accessToken));

// 4. Client (azp) not in allow-list.
$check('client_not_allowed', 'bad_client', static fn () => $make(['clients' => ['some-other-client']])->verify($accessToken));

// 5. Audience required but absent/wrong.
if ($audience !== '') {
    $check('wrong_audience', 'bad_audience', static fn () => $make(['audience' => 'not-the-forum-audience'])->verify($accessToken));
}

// 6. Required realm role (test user only has werden_user).
$check('missing_required_role', 'missing_role', static fn () => $make(['role' => 'werden_admin'])->verify($accessToken));

// 7. Malformed / empty input.
$check('empty_token', 'malformed_token', static fn () => $make()->verify(''));
$check('garbage_token', 'malformed_token', static fn () => $make()->verify('not-a-jwt'));

// 8. ID token (if present) must be rejected as an API credential.
if ($idToken !== '') {
    try {
        $make()->verify($idToken);
        $results[] = ['name' => 'id_token_rejected', 'expected' => 'rejected', 'actual' => 'accepted', 'pass' => false];
    } catch (JwtRejected $rejected) {
        $results[] = ['name' => 'id_token_rejected', 'expected' => 'rejected', 'actual' => $rejected->reason, 'pass' => true];
    }
}

$passed = count(array_filter($results, static fn (array $r): bool => $r['pass'] === true));
$summary = [
    'issuer' => $issuer,
    'allowed_clients' => $allowedClients,
    'audience_required' => $audience !== '',
    'total' => count($results),
    'passed' => $passed,
    'results' => $results,
];

echo json_encode($summary, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES) . "\n";
exit($passed === count($results) ? 0 : 1);
