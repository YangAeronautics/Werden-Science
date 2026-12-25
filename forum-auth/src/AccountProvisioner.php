<?php

declare(strict_types=1);

namespace Werden\ForumAuth;

use Carbon\Carbon;
use Flarum\Group\Group;
use Flarum\Settings\SettingsRepositoryInterface;
use Flarum\User\LoginProvider;
use Flarum\User\User;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\QueryException;

/**
 * Resolves a verified Keycloak subject to a Flarum user for the native shell.
 *
 * Order of resolution:
 * 1. existing floxum mapping (`login_providers`: provider `oidc-<name>`, identifier `sub`);
 * 2. if auto-provision is enabled and the IdP email passes floxum's trust rule:
 *    a. link the mapping to the Flarum account with that verified email (unless
 *       it is already linked to another subject of the same provider -> 409);
 *    b. otherwise create a new Flarum user, attach the Members group and write
 *       the mapping in one DB transaction.
 * 3. otherwise deny with a stable code (404 unlinked / 409 not verified or conflict).
 *
 * Concurrency: a new mapping + user are written inside one transaction. Unique
 * indexes (`login_providers(provider, identifier)`, `users.email`,
 * `users.username`) make concurrent first logins race safely: the loser gets a
 * QueryException, rolls back, and the resolver re-runs and reuses the winner.
 */
final class AccountProvisioner
{
    private const MAX_ATTEMPTS = 3;

    public function __construct(
        private readonly SettingsRepositoryInterface $settings,
        private readonly ConnectionInterface $db,
    ) {
    }

    /**
     * @param array<string, mixed> $claims verified Keycloak access-token claims
     * @return array{user: User, account: 'existing'|'linked'|'created'}
     * @throws AccountDenied
     */
    public function resolve(array $claims): array
    {
        $provider = 'oidc-' . (string) $this->settings->get('werden-forum-auth.provider', 'werden');
        $sub = is_string($claims['sub'] ?? null) ? $claims['sub'] : '';
        if ($sub === '') {
            throw new AccountDenied(401, 'FORUM_AUTH_INVALID_TOKEN', 'The token has no subject.', 'missing_subject');
        }

        $mapped = LoginProvider::logIn($provider, $sub);
        if ($mapped instanceof User) {
            return ['user' => $mapped, 'account' => 'existing'];
        }

        if (! $this->boolSetting('werden-forum-auth.auto_provision', true)) {
            throw new AccountDenied(404, 'FORUM_ACCOUNT_NOT_LINKED', 'No Flarum account is linked to this identity yet.', 'unlinked');
        }

        $email = AccountRules::trustedEmail(
            $claims,
            $this->boolSetting('werden-forum-auth.trust_unverified_email', false),
            (string) $this->settings->get('werden-forum-auth.email_claim', 'email')
        );
        if ($email === null) {
            throw new AccountDenied(409, 'FORUM_EMAIL_NOT_VERIFIED', 'A verified email address is required to create or link a forum account.', 'email_not_verified');
        }

        $usernameClaim = (string) $this->settings->get('werden-forum-auth.username_claim', 'preferred_username');
        $suggestion = $claims[$usernameClaim] ?? $claims['preferred_username'] ?? $claims['name'] ?? '';
        $base = AccountRules::usernameBase(is_string($suggestion) ? $suggestion : '');

        for ($attempt = 1; $attempt <= self::MAX_ATTEMPTS; $attempt++) {
            try {
                return $this->db->transaction(fn (): array => $this->resolveInTransaction($provider, $sub, $email, $base));
            } catch (AccountDenied $denied) {
                throw $denied;
            } catch (QueryException) {
                // Unique constraint raced with a concurrent first login: retry
                // resolution so the winning mapping/user is reused.
                usleep(20_000 * $attempt);
            }
        }

        throw new AccountDenied(409, 'FORUM_ACCOUNT_CONFLICT', 'The forum account could not be created or linked because of a conflict. Try again.', 'conflict');
    }

    /**
     * @return array{user: User, account: 'existing'|'linked'|'created'}
     * @throws AccountDenied
     */
    private function resolveInTransaction(string $provider, string $sub, string $email, string $base): array
    {
        $mapped = LoginProvider::logIn($provider, $sub);
        if ($mapped instanceof User) {
            return ['user' => $mapped, 'account' => 'existing'];
        }

        $existing = User::query()->whereRaw('LOWER(email) = ?', [mb_strtolower($email)])->first();
        if ($existing instanceof User) {
            $other = LoginProvider::query()
                ->where('user_id', $existing->id)
                ->where('provider', $provider)
                ->first();
            if ($other !== null) {
                // Same provider, different identifier: never silently merge.
                throw new AccountDenied(409, 'FORUM_ACCOUNT_CONFLICT', 'This forum account is already linked to another unified account.', 'conflict');
            }
            $existing->loginProviders()->create(['provider' => $provider, 'identifier' => $sub]);

            return ['user' => $existing, 'account' => 'linked'];
        }

        $group = $this->memberGroup();
        if (! $group instanceof Group) {
            throw new AccountDenied(503, 'FORUM_PROVISIONING_UNAVAILABLE', 'The Members group is not configured for forum account creation.', 'unavailable');
        }

        $user = new User();
        $user->username = $this->availableUsername($base);
        $user->email = $email;
        // Unknown random password: OIDC-only account, never disclosed or used.
        $user->password = bin2hex(random_bytes(24));
        $user->joined_at = Carbon::now();
        $user->activate();
        $user->save();
        $user->groups()->syncWithoutDetaching([(int) $group->id]);
        $user->loginProviders()->create(['provider' => $provider, 'identifier' => $sub]);

        return ['user' => $user, 'account' => 'created'];
    }

    private function availableUsername(string $base): string
    {
        for ($attempt = 0; $attempt < 8; $attempt++) {
            $candidate = AccountRules::usernameCandidate($base, $attempt);
            if (! User::query()->whereRaw('LOWER(username) = ?', [strtolower($candidate)])->exists()) {
                return $candidate;
            }
        }

        return AccountRules::usernameCandidate($base, 1, substr(bin2hex(random_bytes(4)), 0, 6));
    }

    private function memberGroup(): ?Group
    {
        $configured = (int) $this->settings->get('werden-forum-auth.member_group_id', 0);
        if ($configured > 0) {
            $group = Group::query()->find($configured);

            return $group instanceof Group ? $group : null;
        }

        $group = Group::query()->where('name_plural', 'Members')->first();

        return $group instanceof Group ? $group : null;
    }

    private function boolSetting(string $key, bool $default): bool
    {
        $raw = $this->settings->get($key, $default);
        if (is_bool($raw)) {
            return $raw;
        }
        if ($raw === null || $raw === '') {
            return $default;
        }

        return filter_var($raw, FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE) ?? $default;
    }
}
