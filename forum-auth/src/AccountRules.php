<?php

declare(strict_types=1);

namespace Werden\ForumAuth;

/**
 * Pure rules shared by the adapter and its tests.
 *
 * The email trust rule mirrors floxum/flarum-ext-oidc: an email is trusted
 * only when the IdP marked it verified, or when `email_verified` is absent
 * and the operator opted into `trust_unverified_email` (floxum's option).
 */
final class AccountRules
{
    public const MIN_USERNAME_LENGTH = 3;
    public const MAX_USERNAME_LENGTH = 30;

    /** @param array<string, mixed> $claims */
    public static function trustedEmail(array $claims, bool $trustUnverified = false, string $emailClaim = 'email'): ?string
    {
        $email = $claims[$emailClaim] ?? null;
        if (! is_string($email)) {
            return null;
        }
        $email = trim($email);
        if ($email === '' || filter_var($email, FILTER_VALIDATE_EMAIL) === false) {
            return null;
        }

        $verified = $claims['email_verified'] ?? null;
        $isVerified = $verified === true || $verified === 'true';
        $isAbsent = $verified === null;

        if ($isVerified || ($isAbsent && $trustUnverified)) {
            return $email;
        }

        return null;
    }

    /** Normalize an IdP username suggestion into a Flarum-safe base. */
    public static function usernameBase(string $suggestion): string
    {
        $clean = preg_replace('/[^A-Za-z0-9_-]+/', '', $suggestion) ?? '';
        $clean = trim($clean, '_-');
        if ($clean === '') {
            $clean = 'member';
        }
        if (strlen($clean) < self::MIN_USERNAME_LENGTH) {
            $clean = str_pad($clean, self::MIN_USERNAME_LENGTH, '0', STR_PAD_RIGHT);
        }

        return substr($clean, 0, self::MAX_USERNAME_LENGTH);
    }

    /** Deterministic candidate for a collision attempt: base, base-xxxx, ... */
    public static function usernameCandidate(string $base, int $attempt, ?string $suffix = null): string
    {
        $base = self::usernameBase($base);
        if ($attempt <= 0) {
            return $base;
        }

        $suffix ??= substr(bin2hex(random_bytes(3)), 0, 4);
        $suffix = preg_replace('/[^a-z0-9]/', '', strtolower($suffix)) ?: 'x';
        $room = self::MAX_USERNAME_LENGTH - strlen($suffix) - 1;
        $stem = substr($base, 0, max(1, $room));

        return rtrim($stem, '_-') . '-' . $suffix;
    }
}
