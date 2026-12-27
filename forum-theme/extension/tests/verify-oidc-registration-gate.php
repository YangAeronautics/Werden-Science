<?php

declare(strict_types=1);

/**
 * Standalone verification for the OIDC registration gate (Chief W514 plan B, theme v1.2.8).
 *
 * Usage: php tests/verify-oidc-registration-gate.php
 *
 * No Flarum bootstrap, database or network is needed: minimal stubs of
 * Flarum\Api\Context, Flarum\Settings\SettingsRepositoryInterface, Flarum\User\RegistrationToken
 * and the global app() helper reproduce what Flarum 2.1 exposes to a UserResource Create
 * endpoint visibility closure; then the real OidcRegistrationGate from src/Oidc is exercised
 * against them. Scenarios (allow_sign_up='0' unless stated):
 *
 *   1. allow_sign_up on  => allowed (original behaviour; body never read)
 *   2. admin actor       => allowed without any token (original behaviour)
 *   3. guest without/empty/malformed body or token => refused
 *   4. guest with unknown / guessed / expired / already-consumed token => refused
 *   5. guest with valid oidc-* registration token in data.attributes.token => allowed
 *   6. token whose provider is not oidc-* => refused
 *   7. token only in query / another body location => refused (only data.attributes.token counts)
 *   8. storage failure inside validOrFail => fail-closed (refused)
 */

namespace Flarum\Settings {
    interface SettingsRepositoryInterface
    {
        public function get(string $key): mixed;
    }
}

namespace Flarum\User\Exception {
    class InvalidConfirmationTokenException extends \RuntimeException
    {
    }
}

namespace Flarum\User {
    use Flarum\User\Exception\InvalidConfirmationTokenException;

    /** Stub of Flarum 2.1's RegistrationToken (token => provider + created_at; consumed = deleted). */
    final class RegistrationToken
    {
        public const TTL = 86400;

        /** @var array<string, array{provider: string, created_at: int, consumed?: bool}> */
        public static array $records = [];
        /** @var list<string> */
        public static array $lookups = [];
        public static int $now = 1800000000;
        public static bool $failStorage = false;

        public string $provider = '';

        public static function validOrFail(string $token): self
        {
            self::$lookups[] = $token;

            if (self::$failStorage) {
                throw new \RuntimeException('storage unavailable');
            }

            $row = self::$records[$token] ?? null;

            if (
                $row === null
                || ($row['consumed'] ?? false) === true
                || ($row['created_at'] ?? 0) < self::$now - self::TTL
            ) {
                throw new InvalidConfirmationTokenException('Not a valid confirmation token.');
            }

            $record = new self();
            $record->provider = $row['provider'];

            return $record;
        }
    }
}

namespace Flarum\Api {
    final class Context
    {
        public function __construct(public object $actor, public mixed $payload)
        {
        }

        public function getActor(): object
        {
            return $this->actor;
        }

        public function body(): mixed
        {
            return $this->payload;
        }
    }
}

namespace {
    require __DIR__ . '/../src/Oidc/OidcRegistrationGate.php';

    use Flarum\Api\Context;
    use Flarum\Settings\SettingsRepositoryInterface;
    use Flarum\User\RegistrationToken;
    use WerdenScience\Theme\Oidc\OidcRegistrationGate;

    final class GateTestSettings implements SettingsRepositoryInterface
    {
        public function __construct(public mixed $allowSignUp = '0')
        {
        }

        public function get(string $key): mixed
        {
            return $key === 'allow_sign_up' ? $this->allowSignUp : null;
        }
    }

    final class GateTestActor
    {
        public function __construct(public bool $admin = false)
        {
        }

        public function isAdmin(): bool
        {
            return $this->admin;
        }
    }

    $GLOBALS['gate_settings'] = new GateTestSettings();

    function app($make = null, $parameters = [])
    {
        if ($make === SettingsRepositoryInterface::class) {
            return $GLOBALS['gate_settings'];
        }

        throw new \RuntimeException('unexpected app() target: ' . (string) $make);
    }

    $failures = [];
    $check = static function (bool $ok, string $message) use (&$failures): void {
        if (! $ok) {
            $failures[] = $message;
        }
        echo ($ok ? 'PASS ' : 'FAIL ') . $message . PHP_EOL;
    };

    $guest = new GateTestActor(false);
    $admin = new GateTestActor(true);

    $ctx = static fn (object $actor, mixed $payload): Context => new Context($actor, $payload);

    $bodyWithToken = static fn (mixed $token): array => [
        'data' => [
            'type' => 'users',
            'attributes' => [
                'username' => 'new-scholar',
                'email' => 'new-scholar@example.com',
                'token' => $token,
            ],
        ],
    ];

    $reset = static function (): void {
        RegistrationToken::$records = [
            'tok-oidc-valid' => ['provider' => 'oidc-werden', 'created_at' => RegistrationToken::$now - 60],
            'tok-oidc-fresh' => ['provider' => 'oidc-werden', 'created_at' => RegistrationToken::$now - 86399],
            'tok-oidc-expired' => ['provider' => 'oidc-werden', 'created_at' => RegistrationToken::$now - 86401],
            'tok-oidc-consumed' => ['provider' => 'oidc-werden', 'created_at' => RegistrationToken::$now - 60, 'consumed' => true],
            'tok-oidc-prefix-only' => ['provider' => 'oidc-', 'created_at' => RegistrationToken::$now - 60],
            'tok-local' => ['provider' => 'local', 'created_at' => RegistrationToken::$now - 60],
            'tok-github' => ['provider' => 'github', 'created_at' => RegistrationToken::$now - 60],
            'tok-near-miss' => ['provider' => 'x-oidc-werden', 'created_at' => RegistrationToken::$now - 60],
        ];
        RegistrationToken::$lookups = [];
        RegistrationToken::$failStorage = false;
        $GLOBALS['gate_settings']->allowSignUp = '0';
    };

    // ---- 1. allow_sign_up on: original behaviour, no token needed, body untouched ----
    $reset();
    $GLOBALS['gate_settings']->allowSignUp = '1';
    $check(OidcRegistrationGate::allows($ctx($guest, null)) === true, '1 allow_sign_up=1 guest without body is allowed (original logic)');
    $check(RegistrationToken::$lookups === [], '1 allow_sign_up=1 never touches registration tokens');
    $GLOBALS['gate_settings']->allowSignUp = true;
    $check(OidcRegistrationGate::allows($ctx($guest, false)) === true, '1 allow_sign_up=true (bool) guest is allowed');
    $GLOBALS['gate_settings']->allowSignUp = '';
    $check(OidcRegistrationGate::allows($ctx($guest, null)) === false, '1 empty allow_sign_up behaves as closed (original logic)');

    // ---- 2. admin: original behaviour, allowed without any token ----
    $reset();
    $check(OidcRegistrationGate::allows($ctx($admin, null)) === true, '2 admin is allowed with allow_sign_up=0 and no body');
    $check(RegistrationToken::$lookups === [], '2 admin path never touches registration tokens');
    $check(OidcRegistrationGate::allows($ctx($admin, ['data' => ['attributes' => ['token' => 'garbage']]])) === true, '2 admin is allowed regardless of body token');

    // ---- 3. guest: missing / malformed / empty token -> refused ----
    $reset();
    $check(OidcRegistrationGate::allows($ctx($guest, null)) === false, '3 guest with null body is refused');
    $check(OidcRegistrationGate::allows($ctx($guest, [])) === false, '3 guest with empty array body is refused');
    $check(OidcRegistrationGate::allows($ctx($guest, 'not-an-array')) === false, '3 guest with non-array body is refused');
    $check(OidcRegistrationGate::allows($ctx($guest, ['data' => ['attributes' => ['username' => 'u']]])) === false, '3 guest without data.attributes.token is refused');
    $check(OidcRegistrationGate::allows($ctx($guest, ['data' => ['attributes' => []]])) === false, '3 guest with empty attributes is refused');
    $check(OidcRegistrationGate::allows($ctx($guest, $bodyWithToken(''))) === false, '3 guest with empty string token is refused');
    $check(OidcRegistrationGate::allows($ctx($guest, $bodyWithToken('   '))) === false, '3 guest with whitespace token is refused');
    $check(OidcRegistrationGate::allows($ctx($guest, $bodyWithToken(12345))) === false, '3 guest with non-string token is refused');
    $check(OidcRegistrationGate::allows($ctx($guest, $bodyWithToken(['tok-oidc-valid']))) === false, '3 guest with array token is refused');
    $check(OidcRegistrationGate::allows($ctx($guest, $bodyWithToken(null))) === false, '3 guest with null token is refused');

    // ---- 4. guest: unknown / expired / consumed token -> refused ----
    $reset();
    $check(OidcRegistrationGate::allows($ctx($guest, $bodyWithToken(str_repeat('A', 40)))) === false, '4 guest with a guessed 40-char token is refused');
    $check(OidcRegistrationGate::allows($ctx($guest, $bodyWithToken('tok-oidc-expired'))) === false, '4 guest with an expired (>24h) oidc token is refused');
    $check(OidcRegistrationGate::allows($ctx($guest, $bodyWithToken('tok-oidc-consumed'))) === false, '4 guest with an already-consumed oidc token is refused');
    $check(OidcRegistrationGate::allows($ctx($guest, $bodyWithToken('tok-unknown'))) === false, '4 guest with an unknown token is refused');
    $check(in_array('tok-oidc-expired', RegistrationToken::$lookups, true), '4 the body token is the value handed to RegistrationToken::validOrFail');

    // ---- 5. guest with a valid oidc-* registration token -> allowed ----
    $reset();
    $check(OidcRegistrationGate::allows($ctx($guest, $bodyWithToken('tok-oidc-valid'))) === true, '5 guest with a valid oidc-werden registration token is allowed');
    $check(RegistrationToken::$lookups === ['tok-oidc-valid'], '5 validOrFail is called with exactly the body token');
    $check(OidcRegistrationGate::allows($ctx($guest, $bodyWithToken('tok-oidc-fresh'))) === true, '5 token inside the 24h window (86399s old) is allowed');
    $check(OidcRegistrationGate::allows($ctx($guest, $bodyWithToken('tok-oidc-prefix-only'))) === true, '5 any provider starting with oidc- is accepted (prefix rule)');
    $check(OidcRegistrationGate::allows($ctx($admin, $bodyWithToken('tok-oidc-valid'))) === true, '5 admin with a valid token is allowed');

    // ---- 6. token whose provider is not oidc-* -> refused ----
    $reset();
    $check(OidcRegistrationGate::allows($ctx($guest, $bodyWithToken('tok-local'))) === false, '6 token with provider=local is refused');
    $check(OidcRegistrationGate::allows($ctx($guest, $bodyWithToken('tok-github'))) === false, '6 token with provider=github is refused');
    $check(OidcRegistrationGate::allows($ctx($guest, $bodyWithToken('tok-near-miss'))) === false, '6 provider must start with oidc- (x-oidc-werden is refused)');

    // ---- 7. token outside data.attributes.token is ignored ----
    $reset();
    $check(
        OidcRegistrationGate::allows($ctx($guest, ['token' => 'tok-oidc-valid', 'data' => ['attributes' => []]])) === false,
        '7 token at body root is ignored'
    );
    $check(
        OidcRegistrationGate::allows($ctx($guest, ['data' => ['attributes' => ['username' => 'u']], 'query' => ['token' => 'tok-oidc-valid']])) === false,
        '7 token in another body location is ignored'
    );
    $check(RegistrationToken::$lookups === [], '7 ignored token never reaches validOrFail');
    $check(
        OidcRegistrationGate::allows($ctx($guest, ['token' => 'ignored', 'data' => ['attributes' => ['token' => 'tok-oidc-valid']]])) === true,
        '7 only data.attributes.token grants access even when other fields differ'
    );

    // ---- 8. storage failure inside validOrFail -> fail-closed ----
    $reset();
    RegistrationToken::$failStorage = true;
    $check(OidcRegistrationGate::allows($ctx($guest, $bodyWithToken('tok-oidc-valid'))) === false, '8 unexpected storage error is fail-closed (refused)');
    RegistrationToken::$failStorage = false;

    echo PHP_EOL . (count($failures) === 0 ? 'ALL PASS' : count($failures) . ' FAILURE(S)') . PHP_EOL;
    exit(count($failures) === 0 ? 0 : 1);
}
