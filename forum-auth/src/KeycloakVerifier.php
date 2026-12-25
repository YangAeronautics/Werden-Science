<?php

declare(strict_types=1);

namespace Werden\ForumAuth;

use DateInterval;
use GuzzleHttp\Client;
use Illuminate\Contracts\Cache\Repository as CacheRepository;
use Lcobucci\Clock\SystemClock;
use Lcobucci\JWT\Encoding\JoseEncoder;
use Lcobucci\JWT\Signer\Key\InMemory;
use Lcobucci\JWT\Signer\Rsa\Sha256;
use Lcobucci\JWT\Signer\Rsa\Sha384;
use Lcobucci\JWT\Signer\Rsa\Sha512;
use Lcobucci\JWT\Token\Parser;
use Lcobucci\JWT\UnencryptedToken;
use Lcobucci\JWT\Validation\Constraint\LooseValidAt;
use Lcobucci\JWT\Validation\Constraint\SignedWith;
use Lcobucci\JWT\Validation\RequiredConstraintsViolated;
use Lcobucci\JWT\Validation\Validator;

/**
 * Verifies a Keycloak *access token* (RS256/384/512) against the realm JWKS.
 *
 * Checks: signature (JWKS key selected by kid, cached 1h, refreshed once on
 * an unknown kid), issuer, expiry/not-before/issued-at (60s leeway), subject,
 * authorized party (azp, an explicit allow-list of OIDC clients), optional
 * audience, optional realm role, and rejects non-Bearer token types (so an
 * ID token can never be used as an API credential).
 *
 * All dependencies on Flarum are confined to `fromFlarum()` so the verifier
 * can be exercised standalone against a real Keycloak.
 */
final class KeycloakVerifier
{
    /** Allowed asymmetric algorithms (Keycloak default is RS256). */
    private const ALGS = [
        'RS256' => Sha256::class,
        'RS384' => Sha384::class,
        'RS512' => Sha512::class,
    ];

    private const LEEWAY = 'PT60S';

    /**
     * @param list<string> $allowedClients
     * @param \Closure(string): array<string, mixed> $fetchJson
     * @param \Closure(string): mixed $cacheGet
     * @param \Closure(string, mixed, int): void $cachePut
     */
    public function __construct(
        private readonly string $issuer,
        private readonly array $allowedClients,
        private readonly string $audience,
        private readonly string $requiredRole,
        private readonly string $jwksUri,
        private readonly \Closure $fetchJson,
        private readonly \Closure $cacheGet,
        private readonly \Closure $cachePut,
    ) {
    }

    public static function fromFlarum(
        \Flarum\Settings\SettingsRepositoryInterface $settings,
        CacheRepository $cache,
        ?Client $http = null
    ): self {
        $http ??= new Client(['timeout' => 10, 'connect_timeout' => 5, 'http_errors' => false]);

        $issuer = rtrim((string) $settings->get('werden-forum-auth.issuer', 'https://accounts.werdenai.com/realms/werden'), '/');
        $clients = array_values(array_filter(
            array_map('trim', explode(',', (string) $settings->get('werden-forum-auth.allowed_clients', 'dsh-web,dsh-desktop'))),
            static fn (string $v): bool => $v !== ''
        ));

        return new self(
            $issuer,
            $clients,
            trim((string) $settings->get('werden-forum-auth.audience', '')),
            trim((string) $settings->get('werden-forum-auth.required_role', '')),
            trim((string) $settings->get('werden-forum-auth.jwks_uri', '')),
            static function (string $url) use ($http): array {
                $response = $http->get($url, ['headers' => ['Accept' => 'application/json']]);
                if ($response->getStatusCode() !== 200) {
                    throw new \RuntimeException('JWKS endpoint returned HTTP ' . $response->getStatusCode());
                }
                $json = json_decode((string) $response->getBody(), true);
                if (!is_array($json) || !isset($json['keys']) || !is_array($json['keys'])) {
                    throw new \RuntimeException('JWKS response is not a JSON object with a keys array');
                }

                return $json;
            },
            static fn (string $key): mixed => $cache->get($key),
            static function (string $key, mixed $value, int $ttl) use ($cache): void {
                $cache->put($key, $value, $ttl);
            },
        );
    }

    /**
     * @return array<string, mixed> verified claims
     * @throws JwtRejected with a stable, token-free reason code
     */
    public function verify(string $jwt): array
    {
        if ($jwt === '' || strlen($jwt) > 16384) {
            throw new JwtRejected('malformed_token');
        }

        try {
            $token = (new Parser(new JoseEncoder()))->parse($jwt);
        } catch (\Throwable) {
            throw new JwtRejected('malformed_token');
        }

        if (! $token instanceof UnencryptedToken) {
            throw new JwtRejected('unsupported_token');
        }

        $alg = $token->headers()->get('alg');
        if (! is_string($alg) || ! isset(self::ALGS[$alg])) {
            throw new JwtRejected('unsupported_alg');
        }
        $kid = $token->headers()->get('kid');
        $kid = is_string($kid) && $kid !== '' ? $kid : null;

        $claims = $token->claims()->all();

        if (! is_string($claims['iss'] ?? null) || rtrim($claims['iss'], '/') !== $this->issuer) {
            throw new JwtRejected('bad_issuer');
        }
        if (! is_string($claims['sub'] ?? null) || $claims['sub'] === '' || strlen($claims['sub']) > 255) {
            throw new JwtRejected('missing_subject');
        }
        // Keycloak access tokens carry typ=Bearer; ID tokens carry typ=ID and
        // must never be accepted as an API credential.
        if (isset($claims['typ']) && $claims['typ'] !== 'Bearer') {
            throw new JwtRejected('wrong_token_type');
        }
        // lcobucci/jwt turns exp/nbf/iat into DateTimeImmutable when parsing;
        // accept either that or a raw numeric timestamp.
        $expiry = $claims['exp'] ?? null;
        if (! ($expiry instanceof \DateTimeInterface) && ! is_numeric($expiry)) {
            throw new JwtRejected('missing_expiry');
        }

        $azp = $claims['azp'] ?? null;
        if (! is_string($azp) || ! in_array($azp, $this->allowedClients, true)) {
            throw new JwtRejected('bad_client');
        }

        if ($this->audience !== '') {
            $aud = $claims['aud'] ?? [];
            $aud = is_array($aud) ? $aud : [$aud];
            if (! in_array($this->audience, $aud, true)) {
                throw new JwtRejected('bad_audience');
            }
        }

        if ($this->requiredRole !== '') {
            $roles = $claims['realm_access']['roles'] ?? [];
            if (! is_array($roles) || ! in_array($this->requiredRole, $roles, true)) {
                throw new JwtRejected('missing_role');
            }
        }

        // Signature first, then time validity, so each failure has a precise reason.
        $signerClass = self::ALGS[$alg];
        $signer = new $signerClass();
        $key = InMemory::plainText($this->publicKeyPem($alg, $kid));
        $validator = new Validator();

        try {
            $validator->assert($token, new SignedWith($signer, $key));
        } catch (RequiredConstraintsViolated) {
            throw new JwtRejected('invalid_signature');
        }

        try {
            $validator->assert($token, new LooseValidAt(SystemClock::fromUTC(), new DateInterval(self::LEEWAY)));
        } catch (RequiredConstraintsViolated $e) {
            $message = strtolower($e->getMessage());
            if (str_contains($message, 'expired')) {
                throw new JwtRejected('token_expired');
            }
            if (str_contains($message, 'future') || str_contains($message, 'not yet')) {
                throw new JwtRejected('token_not_yet_valid');
            }
            throw new JwtRejected('invalid_time');
        }

        return $claims;
    }

    private function publicKeyPem(string $alg, ?string $kid): string
    {
        $jwksUri = $this->jwksUri !== '' ? $this->jwksUri : $this->issuer . '/protocol/openid-connect/certs';
        $cacheKey = 'werden_forum_auth_jwks_' . md5($jwksUri);

        $jwks = ($this->cacheGet)($cacheKey);
        $fresh = false;
        if (! is_array($jwks) || ! isset($jwks['keys']) || ! is_array($jwks['keys'])) {
            $jwks = $this->fetchJwks($jwksUri);
            $fresh = true;
        }

        $jwk = $this->selectKey($jwks, $alg, $kid);

        // Unknown kid: the provider may have rotated keys since the cache was
        // written; refresh exactly once.
        if ($jwk === null && ! $fresh) {
            $jwks = $this->fetchJwks($jwksUri);
            $fresh = true;
            $jwk = $this->selectKey($jwks, $alg, $kid);
        }

        if ($fresh) {
            ($this->cachePut)($cacheKey, $jwks, 3600);
        }

        if ($jwk === null) {
            throw new JwtRejected('unknown_signing_key');
        }

        if (isset($jwk['x5c'][0]) && is_string($jwk['x5c'][0])) {
            return "-----BEGIN CERTIFICATE-----\n" . chunk_split($jwk['x5c'][0], 64, "\n") . '-----END CERTIFICATE-----';
        }

        if (($jwk['kty'] ?? null) === 'RSA' && isset($jwk['n'], $jwk['e']) && is_string($jwk['n']) && is_string($jwk['e'])) {
            return $this->rsaJwkToPem($jwk['n'], $jwk['e']);
        }

        throw new JwtRejected('unsupported_signing_key');
    }

    /** @return array<string, mixed> */
    private function fetchJwks(string $url): array
    {
        try {
            return ($this->fetchJson)($url);
        } catch (\Throwable) {
            throw new JwtRejected('jwks_unavailable');
        }
    }

    /**
     * @param array<string, mixed> $jwks
     * @return array<string, mixed>|null
     */
    private function selectKey(array $jwks, string $alg, ?string $kid): ?array
    {
        $candidates = [];
        foreach ($jwks['keys'] ?? [] as $key) {
            if (! is_array($key)
                || ($key['kty'] ?? null) !== 'RSA'
                || ($key['use'] ?? 'sig') !== 'sig'
                || (isset($key['alg']) && $key['alg'] !== $alg)) {
                continue;
            }
            if ($kid !== null) {
                if (($key['kid'] ?? null) === $kid) {
                    return $key;
                }
                continue;
            }
            $candidates[] = $key;
        }

        return count($candidates) === 1 ? $candidates[0] : null;
    }

    private function rsaJwkToPem(string $n, string $e): string
    {
        $modulus = base64_decode(strtr($n, '-_', '+/'), true);
        $exponent = base64_decode(strtr($e, '-_', '+/'), true);
        if ($modulus === false || $exponent === false || $modulus === '' || $exponent === '') {
            throw new JwtRejected('unsupported_signing_key');
        }

        // Unsigned big-endian INTEGER: prepend 0x00 when the high bit is set.
        if (ord($modulus[0]) > 0x7f) {
            $modulus = "\x00" . $modulus;
        }

        $encodeLength = static function (int $length): string {
            if ($length < 0x80) {
                return chr($length);
            }
            if ($length < 0x100) {
                return "\x81" . chr($length);
            }

            return "\x82" . pack('n', $length);
        };
        $encodeInteger = static fn (string $bytes): string => "\x02" . $encodeLength(strlen($bytes)) . $bytes;

        // RSAPublicKey ::= SEQUENCE { modulus INTEGER, publicExponent INTEGER }
        $rsaKey = $encodeInteger($modulus) . $encodeInteger($exponent);
        $rsaKey = "\x30" . $encodeLength(strlen($rsaKey)) . $rsaKey;

        // BIT STRING (0 unused bits) + rsaEncryption AlgorithmIdentifier
        $bitString = "\x00" . $rsaKey;
        $bitString = "\x03" . $encodeLength(strlen($bitString)) . $bitString;
        $algorithmId = "\x30\x0d\x06\x09\x2a\x86\x48\x86\xf7\x0d\x01\x01\x01\x05\x00";

        $spki = $algorithmId . $bitString;
        $spki = "\x30" . $encodeLength(strlen($spki)) . $spki;

        return "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode($spki), 64, "\n") . '-----END PUBLIC KEY-----';
    }
}
