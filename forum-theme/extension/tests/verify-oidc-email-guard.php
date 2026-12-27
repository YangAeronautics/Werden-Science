<?php

declare(strict_types=1);

/**
 * Re-runnable verification for the OIDC email-conflict guard (Chief W514).
 *
 * Usage: php tests/verify-oidc-email-guard.php
 *
 * No Flarum bootstrap, database or network is needed: minimal stubs of
 * Flarum\Forum\Auth\{Registration,ResponseFactory}, Flarum\User\{LoginProvider,User}
 * and Laminas\Diactoros\Response\HtmlResponse reproduce Flarum 2.1's auth-callback
 * semantics (trusted email => auto-link existing account; otherwise registration),
 * then the real GuardedResponseFactory from src/Oidc is exercised against them.
 *
 * Scenarios covered:
 *   1. existing local email + NEW sub => 409 refusal page, no login_providers row, no new user, parent link step never run
 *   2. same with suggestEmail (untrusted email) => 409 refusal
 *   3. same with different email case => 409 refusal (case-insensitive)
 *   4. ALREADY linked sub (same provider+sub) => normal login, no conflict, no new link
 *   5. NEW email + new sub => handed to Flarum's registration flow (guard does not block)
 *   6. existing account already linked to another sub + new sub with same email => 409, existing link untouched
 *   7. non-oidc provider => pass-through to Flarum default behaviour
 *   8. empty/missing email => pass-through (Flarum still enforces unique email at sign-up)
 *   9. returnTo with attribute-breaking characters => 返回论坛 link falls back to "/" (escaped output)
 */

namespace Psr\Http\Message {
    interface ResponseInterface
    {
        public function getBody(): string;
        public function getStatusCode(): int;
        /** @return array<string, string|string[]> */
        public function getHeaders(): array;
    }
}

namespace Laminas\Diactoros\Response {
    class HtmlResponse implements \Psr\Http\Message\ResponseInterface
    {
        /** @param array<string, string|string[]> $headers */
        public function __construct(private string $body = '', private int $status = 200, private array $headers = [])
        {
        }

        public function getBody(): string
        {
            return $this->body;
        }

        public function getStatusCode(): int
        {
            return $this->status;
        }

        public function getHeaders(): array
        {
            return $this->headers;
        }
    }
}

namespace Flarum\Forum\Auth {
    class Registration
    {
        /** @var array<string, mixed> */
        protected array $provided = [];
        /** @var array<string, mixed> */
        protected array $suggested = [];
        protected mixed $payload = null;

        public function getProvided(): array
        {
            return $this->provided;
        }

        public function getSuggested(): array
        {
            return $this->suggested;
        }

        public function getPayload(): mixed
        {
            return $this->payload;
        }

        public function provide(string $key, mixed $value): self
        {
            $this->provided[$key] = $value;

            return $this;
        }

        public function provideTrustedEmail(string $email): self
        {
            return $this->provide('email', $email);
        }

        public function suggestEmail(string $email): self
        {
            return $this->suggest('email', $email);
        }

        public function suggest(string $key, mixed $value): self
        {
            $this->suggested[$key] = $value;

            return $this;
        }

        public function setPayload(mixed $payload): self
        {
            $this->payload = $payload;

            return $this;
        }
    }

    /**
     * Stub mirroring Flarum 2.1's ResponseFactory::make(): returning login -> trusted-email auto-link ->
     * registration. Every parent::make() call is recorded so tests can assert the guard never delegates
     * the conflict case to Flarum's linking step.
     */
    class ResponseFactory
    {
        /** @var list<array{provider: string, identifier: string, returnTo: string}> */
        public static array $calls = [];

        public function __construct(protected mixed $rememberer = null)
        {
        }

        public function make(string $provider, string $identifier, callable $configureRegistration, string $returnTo = '/'): \Psr\Http\Message\ResponseInterface
        {
            self::$calls[] = ['provider' => $provider, 'identifier' => $identifier, 'returnTo' => $returnTo];

            if (\Flarum\User\LoginProvider::logIn($provider, $identifier) !== null) {
                return self::resp('200:login-existing', $returnTo);
            }

            $registration = new Registration();
            $configureRegistration($registration);
            $provided = $registration->getProvided();

            if (! empty($provided['email'])) {
                $user = \Flarum\User\User::where('email', $provided['email'])->first();
                if ($user !== null) {
                    \Flarum\User\LoginProvider::create($provider, $identifier, (int) $user['id']);

                    return self::resp('200:linked-existing', $returnTo);
                }
            }

            return self::resp('200:register', $returnTo);
        }

        protected static function resp(string $body, string $returnTo): \Psr\Http\Message\ResponseInterface
        {
            return new \Laminas\Diactoros\Response\HtmlResponse($body, 200, ['X-Return-To' => $returnTo]);
        }
    }
}

namespace Flarum\User {
    class LoginProvider
    {
        /** @var array<string, array{user_id: int, provider: string, identifier: string}> */
        public static array $links = [];

        public static function logIn(string $provider, string $identifier): ?array
        {
            return self::$links[$provider . '|' . $identifier] ?? null;
        }

        public static function create(string $provider, string $identifier, int $userId): void
        {
            self::$links[$provider . '|' . $identifier] = ['user_id' => $userId, 'provider' => $provider, 'identifier' => $identifier];
        }
    }

    class User
    {
        /** @var list<array{id: int, email: string}> */
        public static array $rows = [];

        public static function where(string $column, mixed $value): object
        {
            return new class ($column, $value) {
                public function __construct(private string $column, private mixed $value)
                {
                }

                public function first(): ?array
                {
                    foreach (User::$rows as $row) {
                        if (($row[$this->column] ?? null) === $this->value) {
                            return $row;
                        }
                    }

                    return null;
                }
            };
        }

        public static function whereRaw(string $sql, array $bindings): object
        {
            return new class ($sql, $bindings) {
                /** @param list<mixed> $bindings */
                public function __construct(private string $sql, private array $bindings)
                {
                }

                public function exists(): bool
                {
                    if (stripos($this->sql, 'LOWER(email)') === false) {
                        return false;
                    }
                    $needle = mb_strtolower((string) ($this->bindings[0] ?? ''));
                    foreach (User::$rows as $row) {
                        if (mb_strtolower((string) ($row['email'] ?? '')) === $needle) {
                            return true;
                        }
                    }

                    return false;
                }
            };
        }
    }
}

namespace {
    require __DIR__ . '/../src/Oidc/GuardedResponseFactory.php';

    use Flarum\Forum\Auth\ResponseFactory as ParentResponseFactory;
    use Flarum\User\LoginProvider;
    use Flarum\User\User;
    use WerdenScience\Theme\Oidc\GuardedResponseFactory;

    $failures = [];
    $check = static function (bool $ok, string $message) use (&$failures): void {
        if (! $ok) {
            $failures[] = $message;
        }
        echo ($ok ? 'PASS ' : 'FAIL ') . $message . PHP_EOL;
    };

    $reset = static function (): void {
        User::$rows = [
            ['id' => 7, 'email' => 'local@example.com'],
            ['id' => 8, 'email' => 'Mixed.Case@Example.com'],
            ['id' => 9, 'email' => 'linked-other@example.com'],
        ];
        LoginProvider::$links = [
            'oidc-werden|sub-linked' => ['user_id' => 7, 'provider' => 'oidc-werden', 'identifier' => 'sub-linked'],
            'oidc-werden|sub-other' => ['user_id' => 9, 'provider' => 'oidc-werden', 'identifier' => 'sub-other'],
        ];
        ParentResponseFactory::$calls = [];
    };

    $make = static function (string $provider, string $identifier, ?string $email, bool $trusted, string $returnTo = '/'): \Psr\Http\Message\ResponseInterface {
        return (new GuardedResponseFactory())->make(
            $provider,
            $identifier,
            static function ($registration) use ($email, $trusted): void {
                if ($email === null) {
                    return;
                }
                if ($trusted) {
                    $registration->provideTrustedEmail($email);
                } else {
                    $registration->suggestEmail($email);
                }
            },
            $returnTo
        );
    };

    $parentSaw = static fn (string $identifier): bool => array_filter(ParentResponseFactory::$calls, static fn (array $c): bool => $c['identifier'] === $identifier) !== [];

    // ---- 1. existing local email + new sub (trusted email) -> refused, no link, no new user ----
    $reset();
    $usersBefore = count(User::$rows);
    $resp = $make('oidc-werden', 'sub-new-1', 'local@example.com', true, '/d/17?x=1');
    $body = $resp->getBody();
    $check($resp->getStatusCode() === 409, '1 conflict returns HTTP 409');
    $check(str_contains($body, '该邮箱已注册论坛账号'), '1 refusal page explains the email is already registered');
    $check(str_contains($body, 'hello@werdenai.com'), '1 refusal page shows admin contact hello@werdenai.com');
    $check(str_contains($body, '原先登录'), '1 refusal page asks the user to use the original login method');
    $check(! str_contains($body, '本地账号'), '1 refusal page no longer mentions local accounts (forum is OIDC-only since v1.2.6)');
    $check(str_contains($body, 'href="/d/17?x=1"'), '1 refusal page keeps a safe return path');
    $check(str_contains($body, '没有') && str_contains($body, '建立关联'), '1 refusal page says no link/account was created');
    $check(! str_contains($body, 'local@example.com'), '1 refusal page does not echo the email address');
    $check(LoginProvider::logIn('oidc-werden', 'sub-new-1') === null, '1 no login_providers link for the new sub');
    $check(count(User::$rows) === $usersBefore, '1 no user row created or removed');
    $check(! $parentSaw('sub-new-1'), '1 Flarum parent make()/findUserToLink was never called (no auto-link)');
    $check((LoginProvider::$links['oidc-werden|sub-linked']['user_id'] ?? null) === 7, '1 existing account link untouched');
    $headers = $resp->getHeaders();
    $check(($headers['Content-Type'] ?? null) === 'text/html; charset=utf-8' && ($headers['Cache-Control'] ?? null) === 'private, no-store', '1 refusal response is no-store HTML');

    // ---- 2. same with suggested (untrusted) email -> refused too ----
    $reset();
    $resp = $make('oidc-werden', 'sub-new-2', 'local@example.com', false);
    $check($resp->getStatusCode() === 409 && str_contains($resp->getBody(), '该邮箱已注册论坛账号'), '2 suggested (unverified) email also refused with 409');
    $check(LoginProvider::logIn('oidc-werden', 'sub-new-2') === null && ! $parentSaw('sub-new-2'), '2 suggested-email conflict creates no link and does not call parent');

    // ---- 3. email case differs -> refused (case-insensitive) ----
    $reset();
    $resp = $make('oidc-werden', 'sub-new-3', 'mixed.case@example.com', true);
    $check($resp->getStatusCode() === 409, '3 existing email matched case-insensitively (lower-case claim vs Mixed.Case row)');
    $check(LoginProvider::logIn('oidc-werden', 'sub-new-3') === null && count(User::$rows) === 3, '3 no link/user created for case-variant claim');
    $reset();
    $resp = $make('oidc-werden', 'sub-new-3b', 'LOCAL@EXAMPLE.COM', true);
    $check($resp->getStatusCode() === 409, '3 existing email matched case-insensitively (upper-case claim)');

    // ---- 4. same provider+sub already linked -> normal login even though the email matches ----
    $reset();
    $callsBefore = count(ParentResponseFactory::$calls);
    $linksBefore = count(LoginProvider::$links);
    $resp = $make('oidc-werden', 'sub-linked', 'local@example.com', true);
    $check($resp->getStatusCode() === 200 && str_contains($resp->getBody(), 'login-existing'), '4 already-linked sub logs in normally (no refusal)');
    $check(count(ParentResponseFactory::$calls) === $callsBefore + 1, '4 already-linked sub is delegated to Flarum parent');
    $check(count(LoginProvider::$links) === $linksBefore && count(User::$rows) === 3, '4 no extra link or user for returning sub');

    // ---- 5. brand-new email + new sub -> registration flow continues ----
    $reset();
    $resp = $make('oidc-werden', 'sub-new-4', 'brand-new@example.com', true);
    $check($resp->getStatusCode() === 200 && str_contains($resp->getBody(), 'register'), '5 new email is handed to Flarum registration flow');
    $check(LoginProvider::logIn('oidc-werden', 'sub-new-4') === null, '5 guard itself creates no login link (Flarum does after sign-up)');
    $check(count(User::$rows) === 3, '5 guard creates no user row');

    // ---- 6. existing account linked to another sub, new sub claims same email -> refused, existing link intact ----
    $reset();
    $resp = $make('oidc-werden', 'sub-new-5', 'linked-other@example.com', true);
    $check($resp->getStatusCode() === 409, '6 email owned by an account linked to a different sub is refused');
    $check(LoginProvider::logIn('oidc-werden', 'sub-new-5') === null, '6 no link for the second sub');
    $check((LoginProvider::$links['oidc-werden|sub-other']['user_id'] ?? null) === 9 && count(LoginProvider::$links) === 2, '6 original sub link remains the only link for that account');

    // ---- 7. non-oidc provider passes through to Flarum default behaviour ----
    $reset();
    $resp = $make('github', 'gh-user-1', 'local@example.com', true);
    $check($resp->getStatusCode() === 200 && str_contains($resp->getBody(), 'linked-existing'), '7 non-oidc providers are not touched by this guard');
    $check(LoginProvider::logIn('github', 'gh-user-1') !== null, '7 parent Flarum behaviour runs for non-oidc provider');

    // ---- 8. empty / missing email -> pass-through (Flarum rejects duplicate email later at sign-up) ----
    $reset();
    $resp = $make('oidc-werden', 'sub-new-6', null, true);
    $check($resp->getStatusCode() === 200 && str_contains($resp->getBody(), 'register'), '8 missing email -> Flarum registration flow (no guard crash)');
    $resp = $make('oidc-werden', 'sub-new-7', '   ', true);
    $check($resp->getStatusCode() === 200 && str_contains($resp->getBody(), 'register'), '8 blank email -> Flarum registration flow');

    // ---- 9. unsafe returnTo falls back to "/" and output stays escaped ----
    $reset();
    $resp = $make('oidc-werden', 'sub-new-8', 'local@example.com', true, '/x" onmouseover="alert(1)');
    $body = $resp->getBody();
    $check($resp->getStatusCode() === 409 && str_contains($body, 'href="/"'), '9 unsafe returnTo falls back to href="/"');
    $check(! str_contains($body, 'onmouseover='), '9 unsafe returnTo is not reflected into the page');
    $resp = $make('oidc-werden', 'sub-new-9', 'local@example.com', true, '//evil.example/x');
    $check(str_contains($resp->getBody(), 'href="/"'), '9 protocol-relative returnTo falls back to href="/"');

    echo PHP_EOL . (count($failures) === 0 ? 'ALL PASS' : count($failures) . ' FAILURE(S)') . PHP_EOL;
    exit(count($failures) === 0 ? 0 : 1);
}
