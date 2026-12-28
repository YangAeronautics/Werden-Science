<?php

declare(strict_types=1);

namespace WerdenScience\Theme\User;

/**
 * W736 — Chinese-friendly Flarum usernames, aligned with the Keycloak realm
 * (`werden`) username profile changed in W734.
 *
 * Flarum 2.1 validates user creation / username changes inside UserResource's
 * `username` field schema (Inline rules: required_without token on create,
 * unique, regex /^(?![0-9]*$)[a-z0-9_-]+$/i, min:3, max:30), NOT in
 * UserValidator (which only SavePasswordController uses, for passwords).
 * This class provides a public `Extend\ApiResource` field mutator that replaces
 * those rules without editing vendor core.
 *
 * Allowed: Han characters U+4E00–U+9FFF, ASCII letters/digits, "_" and "-";
 * first character must be a Han character, ASCII letter or digit; length
 * 2–30 characters (mbstring codepoints). Keycloak additionally allows "." and
 * "@"; they stay disallowed in Flarum (mention/email syntax), and forum-auth
 * strips them for directly provisioned accounts.
 */
final class UsernameRules
{
    public const MIN_LENGTH = 2;
    public const MAX_LENGTH = 30;

    public const PATTERN = '/^[\x{4E00}-\x{9FFF}A-Za-z0-9][\x{4E00}-\x{9FFF}A-Za-z0-9_-]*$/u';

    public const MESSAGE = '用户名只能包含中文、英文字母、数字、下划线和连字符（-），并以中文、英文字母或数字开头，长度 2–30 个字符。';

    public const DESCRIPTION = 'Unique handle of 2 to 30 characters: Chinese characters (U+4E00–U+9FFF), ASCII letters, digits, underscores or hyphens.';

    /** Matches the rule installed on UserResource (2–30 characters + PATTERN). */
    public static function isValid(string $username): bool
    {
        $length = mb_strlen($username, 'UTF-8');

        return $length >= self::MIN_LENGTH
            && $length <= self::MAX_LENGTH
            && preg_match(self::PATTERN, $username) === 1;
    }

    /**
     * ApiResource field mutator: replace the username field's validation rules
     * with the W736 CJK-friendly set while keeping Flarum's other semantics.
     *
     * Re-installed rules (same as core UserResource except regex/min):
     *  - string
     *  - required_without:token on create (OIDC registration tokens skip the username requirement)
     *  - unique:users,username ignoring the current model on update
     *  - regex: PATTERN (Chinese + ASCII letters/digits/_/-)
     *  - min:2 (allows 张三 / 李四) / max:30 (Flarum limit)
     * Writable/set callbacks (and the OIDC registration gate / avatar fields
     * registered elsewhere) are untouched.
     *
     * @param object $field Flarum\Api\Schema\Str
     */
    public static function configureField(object $field): object
    {
        return $field
            ->description(self::DESCRIPTION)
            ->rules('string', true, true)
            ->requiredOnCreateWithout(['token'])
            ->unique('users', 'username', true)
            ->regex(self::PATTERN)
            ->minLength(self::MIN_LENGTH)
            ->maxLength(self::MAX_LENGTH)
            ->validationMessages(['username.regex' => self::MESSAGE]);
    }
}
