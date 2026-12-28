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
    /**
     * W736: aligned with the Keycloak realm's CJK username policy so a first
     * OIDC login keeps the user's Chinese username (e.g. 寒江雪 / 张三) instead
     * of a "member" fallback. Two-character Chinese names are allowed.
     */
    public const MIN_USERNAME_LENGTH = 2;

    /**
     * Flarum's user-create/update validation caps usernames at 30 characters.
     * users.username is varchar(100); 30 CJK characters are 90 UTF-8 bytes,
     * so a 30-codepoint username always fits the column.
     */
    public const MAX_USERNAME_LENGTH = 30;

    /**
     * Forum usernames accept Han characters U+4E00–U+9FFF, ASCII letters/digits
     * and "_"/"-". First character must be a Han character, letter or digit
     * (same first-character rule as the Keycloak realm). Punctuation Keycloak
     * also permits (".", "@") is intentionally not allowed in Flarum usernames
     * (it would clash with mention/email syntax) and is stripped on provisioning.
     */
    public const USERNAME_PATTERN = '/^[\x{4E00}-\x{9FFF}A-Za-z0-9][\x{4E00}-\x{9FFF}A-Za-z0-9_-]*$/u';

    public static function isValidUsername(string $username): bool
    {
        $length = mb_strlen($username, 'UTF-8');

        return $length >= self::MIN_USERNAME_LENGTH
            && $length <= self::MAX_USERNAME_LENGTH
            && preg_match(self::USERNAME_PATTERN, $username) === 1;
    }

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

    /**
     * Normalize an IdP username suggestion into a Flarum-safe base.
     *
     * Keeps Han characters (U+4E00–U+9FFF), ASCII letters/digits and "_"/"-";
     * strips everything else (spaces, "<", ">", ".", "@", emoji, …). Length is
     * counted in characters (mbstring), not bytes, so two-character Chinese
     * names stay intact and CJK names clamp at 30 codepoints.
     */
    public static function usernameBase(string $suggestion): string
    {
        $clean = preg_replace('/[^\x{4E00}-\x{9FFF}A-Za-z0-9_-]+/u', '', $suggestion) ?? '';
        $clean = trim($clean, '_-');
        if ($clean === '') {
            $clean = 'member';
        }
        $length = mb_strlen($clean, 'UTF-8');
        if ($length < self::MIN_USERNAME_LENGTH) {
            $clean .= str_repeat('0', self::MIN_USERNAME_LENGTH - $length);
        }

        return mb_substr($clean, 0, self::MAX_USERNAME_LENGTH, 'UTF-8');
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
        // Suffix, "-" and room are ASCII bytes; trim the Chinese/mixed stem by
        // characters so the candidate is at most 30 codepoints (≤ 90 bytes).
        $room = self::MAX_USERNAME_LENGTH - strlen($suffix) - 1;
        $stem = mb_substr($base, 0, max(1, $room), 'UTF-8');

        return rtrim($stem, '_-') . '-' . $suffix;
    }
}
