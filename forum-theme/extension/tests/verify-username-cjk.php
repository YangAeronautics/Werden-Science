<?php

declare(strict_types=1);

/**
 * W736: standalone verification for Chinese usernames in werden-science/theme
 * (Flarum 2.1 UserResource username field rules). No Flarum/vendor/DB needed.
 * Run: php tests/verify-username-cjk.php
 */

require __DIR__.'/../src/User/UsernameRules.php';

use WerdenScience\Theme\User\UsernameRules;

$pass = 0;
$fail = 0;
$failures = [];
$check = static function (string $name, bool $ok, mixed $detail = null) use (&$pass, &$fail, &$failures): void {
    if ($ok) {
        $pass++;
        echo "PASS  {$name}\n";

        return;
    }
    $fail++;
    $failures[] = $name;
    echo "FAIL  {$name}".($detail === null ? '' : '  '.json_encode($detail, JSON_UNESCAPED_UNICODE))."\n";
};

$check('rules: constants min=2 max=30', UsernameRules::MIN_LENGTH === 2 && UsernameRules::MAX_LENGTH === 30);
$check('rules: pattern uses /u and Han range U+4E00–U+9FFF', str_contains(UsernameRules::PATTERN, '\x{4E00}-\x{9FFF}') && str_ends_with(UsernameRules::PATTERN, '/u'));
$check('rules: message mentions Chinese + length 2–30 + guidance', str_contains(UsernameRules::MESSAGE, '中文') && str_contains(UsernameRules::MESSAGE, '2–30') && str_contains(UsernameRules::MESSAGE, '数字'));

// Accepted usernames (W734 realm examples + mixed + ASCII preserved)
foreach (['寒江雪', '张三', '李四', '王小明', '欧阳娜娜', '寒江雪Ada_01', 'A寒9_-', 'user-01', 'ab', '0123', str_repeat('寒', 30), str_repeat('x', 30)] as $ok) {
    $check('valid: '.json_encode($ok, JSON_UNESCAPED_UNICODE), UsernameRules::isValid($ok) === true);
}
// Rejected: too short, leading punctuation, whitespace, HTML, Keycloak-only punctuation, emoji, CJK ext A, over 30
foreach (['', '寒', 'a', '1', '-寒', '_寒', '.寒', '@寒', '寒 江雪', '寒<雪', '寒>雪', '寒&雪', '寒"雪', "寒'雪", '寒.雪', '寒@雪', '寒·雪', '寒雪!', '寒😀', "\u{3400}雪", str_repeat('寒', 31), str_repeat('x', 31)] as $bad) {
    $check('invalid: '.json_encode($bad, JSON_UNESCAPED_UNICODE), UsernameRules::isValid($bad) === false);
}

// Simulate the ApiResource field mutator (Flarum\Api\Schema\Str API surface).
final class FakeUsernameField
{
    public array $calls = [];
    public array $state = [];

    public function description(string $description): static
    {
        $this->calls[] = ['description', $description];

        return $this;
    }

    public function rules(array|string $rules, bool|callable $condition, bool $override = true): static
    {
        $this->calls[] = ['rules', $rules, $condition, $override];
        $this->state['rules'] = is_string($rules) ? explode('|', $rules) : $rules;

        return $this;
    }

    public function requiredOnCreateWithout(array $fields): static
    {
        $this->calls[] = ['requiredOnCreateWithout', $fields];
        $this->state['required_without'] = $fields;

        return $this;
    }

    public function unique(string $table, string $column, bool $ignorable = false, bool|callable $condition = true): static
    {
        $this->calls[] = ['unique', $table, $column, $ignorable, $condition];

        return $this;
    }

    public function regex(string $pattern, bool|callable $condition = true): static
    {
        $this->calls[] = ['regex', $pattern, $condition];
        $this->state['regex'] = $pattern;

        return $this;
    }

    public function minLength(int $length, bool|callable $condition = true): static
    {
        $this->calls[] = ['minLength', $length, $condition];
        $this->state['min'] = $length;

        return $this;
    }

    public function maxLength(int $length, bool|callable $condition = true): static
    {
        $this->calls[] = ['maxLength', $length, $condition];
        $this->state['max'] = $length;

        return $this;
    }

    public function validationMessages(array $messages): static
    {
        $this->calls[] = ['validationMessages', $messages];
        $this->state['messages'] = $messages;

        return $this;
    }
}

$field = new FakeUsernameField();
$returned = UsernameRules::configureField($field);
$names = array_map(static fn ($c) => $c[0], $field->calls);
$rulesCall = array_values(array_filter($field->calls, static fn ($c) => $c[0] === 'rules'))[0] ?? null;
$uniqueCall = array_values(array_filter($field->calls, static fn ($c) => $c[0] === 'unique'))[0] ?? null;
$requiredCall = array_values(array_filter($field->calls, static fn ($c) => $c[0] === 'requiredOnCreateWithout'))[0] ?? null;
$regexCall = array_values(array_filter($field->calls, static fn ($c) => $c[0] === 'regex'))[0] ?? null;
$msgCall = array_values(array_filter($field->calls, static fn ($c) => $c[0] === 'validationMessages'))[0] ?? null;

$check('mutator: returns the same field instance (required by Flarum)', $returned === $field);
$check('mutator: call order is description → rules reset → required → unique → regex → min → max → messages', $names === ['description', 'rules', 'requiredOnCreateWithout', 'unique', 'regex', 'minLength', 'maxLength', 'validationMessages'], $names);
$check('mutator: rules() resets to ["string"] with override=true (old ASCII regex/min:3/max:30 replaced)', $rulesCall !== null && $rulesCall[1] === 'string' && $rulesCall[2] === true && $rulesCall[3] === true && $field->state['rules'] === ['string']);
$check('mutator: required_without token only on create preserved', $requiredCall !== null && $requiredCall[1] === ['token']);
$check('mutator: unique users.username ignoring current model preserved', $uniqueCall !== null && $uniqueCall[1] === 'users' && $uniqueCall[2] === 'username' && $uniqueCall[3] === true);
$check('mutator: new CJK regex installed', $regexCall !== null && $regexCall[1] === UsernameRules::PATTERN && $regexCall[2] === true);
$check('mutator: minLength=2 (allows 张三/李四) and maxLength=30', $field->state['min'] === 2 && $field->state['max'] === 30);
$check('mutator: username.regex message replaced with Chinese-friendly message', $msgCall !== null && ($msgCall[1]['username.regex'] ?? null) === UsernameRules::MESSAGE);

// Static wiring checks on the extension entry point.
$extendSrc = (string) file_get_contents(__DIR__.'/../extend.php');
$check('extend.php: registers ApiResource field mutator on UserResource username', str_contains($extendSrc, "(new Extend\\ApiResource(UserResource::class))") && str_contains($extendSrc, "->field('username', [UsernameRules::class, 'configureField'])"));
$check('extend.php: still registers OIDC create gate + avatar fields + guard provider', str_contains($extendSrc, 'OidcRegistrationGate::allows') && str_contains($extendSrc, 'UserAvatarFields::class') && str_contains($extendSrc, 'GuardServiceProvider::class'));
$check('extend.php: does not bind/override UserValidator', ! str_contains($extendSrc, 'UserValidator::class') && ! str_contains($extendSrc, 'new UserValidator'));

// Cross-package alignment with forum-auth AccountRules (when the sibling package is present, e.g. in the monorepo).
$accountRules = __DIR__.'/../../../forum-auth/src/AccountRules.php';
if (is_file($accountRules)) {
    require_once $accountRules;
    $check('alignment: theme UsernameRules::PATTERN equals forum-auth AccountRules::USERNAME_PATTERN', UsernameRules::PATTERN === \Werden\ForumAuth\AccountRules::USERNAME_PATTERN);
    $check('alignment: theme MIN/MAX equals forum-auth MIN/MAX (2/30)', UsernameRules::MIN_LENGTH === \Werden\ForumAuth\AccountRules::MIN_USERNAME_LENGTH && UsernameRules::MAX_LENGTH === \Werden\ForumAuth\AccountRules::MAX_USERNAME_LENGTH);
    $same = true;
    foreach (['寒江雪', '张三', '李四', '王小明', '欧阳娜娜', '寒江雪Ada_01', 'a0', 'user-01', 'x', '寒', '寒 雪', '寒.雪', str_repeat('寒', 31)] as $sample) {
        if (UsernameRules::isValid($sample) !== \Werden\ForumAuth\AccountRules::isValidUsername($sample)) {
            $same = false;
        }
    }
    $check('alignment: both packages accept/reject the same sample set', $same);
} else {
    echo "SKIP  alignment: forum-auth sibling not present (package-only run)\n";
}

echo "\nPASS={$pass} FAIL={$fail}\n";
if ($fail > 0) {
    echo 'Failures: '.implode(', ', $failures)."\n";
    exit(1);
}
echo "USERNAME_CJK_CHECK=OK\n";
exit(0);
