<?php

declare(strict_types=1);

/**
 * W736: standalone verification for AccountRules (no Flarum/PHPUnit/network needed).
 * Run: php tests/verify-account-rules.php
 */

require __DIR__.'/../src/AccountRules.php';

use Werden\ForumAuth\AccountRules;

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

// trustedEmail rules remain intact (OIDC guard / email trust unchanged).
$check('email: verified true accepted + trimmed', AccountRules::trustedEmail(['email' => '  user@example.org ', 'email_verified' => true]) === 'user@example.org');
$check('email: unverified rejected unless opt-in', AccountRules::trustedEmail(['email' => 'user@example.org', 'email_verified' => false]) === null && AccountRules::trustedEmail(['email' => 'user@example.org', 'email_verified' => false], true) === null);
$check('email: absent verified follows trust_unverified_email', AccountRules::trustedEmail(['email' => 'user@example.org']) === null && AccountRules::trustedEmail(['email' => 'user@example.org'], true) === 'user@example.org');
$check('email: malformed/missing rejected', AccountRules::trustedEmail(['email_verified' => true]) === null && AccountRules::trustedEmail(['email' => 'bad', 'email_verified' => true]) === null);

// usernameBase: ASCII behavior preserved, CJK now preserved.
$check('base: ASCII sanitization unchanged (jane doe!)', AccountRules::usernameBase('jane doe!') === 'janedoe');
$check('base: ASCII trims spaces/underscores', AccountRules::usernameBase('  weird-name_1  ') === 'weird-name_1');
$check('base: all-invalid falls back to member', AccountRules::usernameBase('!!!') === 'member');
$check('base: 1-char ASCII padded to 2 chars (a → a0)', AccountRules::usernameBase('a') === 'a0');
$check('base: Chinese name preserved verbatim (寒江雪)', AccountRules::usernameBase('寒江雪') === '寒江雪');
$check('base: two-character Chinese name preserved (张三 / 李四 / 王小明 / 欧阳娜娜)', AccountRules::usernameBase('张三') === '张三' && AccountRules::usernameBase('李四') === '李四' && AccountRules::usernameBase('王小明') === '王小明' && AccountRules::usernameBase('欧阳娜娜') === '欧阳娜娜');
$check('base: mixed Chinese + ASCII + _ - preserved', AccountRules::usernameBase('寒江雪Ada_01-x') === '寒江雪Ada_01-x');
$check('base: spaces stripped inside Chinese name (寒 江雪 → 寒江雪)', AccountRules::usernameBase(' 寒 江雪 ') === '寒江雪');
$check('base: "<" and "·" stripped (寒<雪 / 寒·雪 → 寒雪)', AccountRules::usernameBase('寒<雪') === '寒雪' && AccountRules::usernameBase('寒·雪') === '寒雪');
$check('base: Keycloak "." "@" stripped (zhan.san@01 → zhansan01)', AccountRules::usernameBase('zhan.san@01') === 'zhansan01');
$check('base: emoji/angle brackets stripped', AccountRules::usernameBase('寒😀<b>雪') === '寒b雪');
$check('base: single Chinese char padded to 2 (寒 → 寒0)', AccountRules::usernameBase('寒') === '寒0');
$check('base: ASCII clamped to 30 chars', strlen(AccountRules::usernameBase(str_repeat('x', 60))) === 30);
$check('base: CJK clamped to 30 codepoints (not bytes)', mb_strlen(AccountRules::usernameBase(str_repeat('寒', 40)), 'UTF-8') === 30 && strlen(AccountRules::usernameBase(str_repeat('寒', 40))) === 90);
$check('base: 30-char CJK fits Flarum varchar(100) bytes', strlen(AccountRules::usernameBase(str_repeat('寒', 30))) === 90 && strlen(AccountRules::usernameBase(str_repeat('寒', 30))) <= 100);
$check('base: invalid UTF-8 falls back safely to member', AccountRules::usernameBase("\xFF\xFE") === 'member');

// isValidUsername: mirrors the Flarum UserResource rule installed by the theme extension.
foreach (['寒江雪', '张三', '李四', '王小明', '欧阳娜娜', '寒江雪Ada_01', 'user-01', 'a0', '0123', str_repeat('寒', 30), '寒A9_-'] as $ok) {
    $check("valid: {$ok}", AccountRules::isValidUsername($ok) === true);
}
foreach (['', '寒', 'a', '-abc', '_abc', '寒 江雪', '寒<雪', '寒·雪', '寒.雪', '寒@雪', '寒😀', '寒雪!', '寒雪#', str_repeat('寒', 31), str_repeat('x', 31)] as $bad) {
    $check('invalid: '.json_encode($bad, JSON_UNESCAPED_UNICODE), AccountRules::isValidUsername($bad) === false);
}

// usernameCandidate: collision suffix logic preserved, CJK-safe truncation.
$check('candidate: attempt 0 returns base', AccountRules::usernameCandidate('寒江雪', 0) === '寒江雪');
$check('candidate: Chinese collision suffix (寒江雪-ab12)', AccountRules::usernameCandidate('寒江雪', 1, 'ab12') === '寒江雪-ab12');
$check('candidate: ASCII suffix sanitized (AB12! → ab12)', AccountRules::usernameCandidate('janedoe', 1, 'AB12!') === 'janedoe-ab12');
$longAscii = AccountRules::usernameCandidate(str_repeat('y', 30), 1, 'cdef');
$check('candidate: ASCII long base ≤30 chars ending -cdef', strlen($longAscii) === 30 && str_ends_with($longAscii, '-cdef'));
$longCjk = AccountRules::usernameCandidate(str_repeat('寒', 30), 1, 'cdef');
$check('candidate: CJK long base trimmed by chars → 25 CJK + -cdef (30 codepoints, 80 bytes)', mb_strlen($longCjk, 'UTF-8') === 30 && $longCjk === str_repeat('寒', 25).'-cdef' && strlen($longCjk) === 80);
$check('candidate: mixed base stays valid and ≤30', AccountRules::isValidUsername(AccountRules::usernameCandidate('寒江雪Ada_01', 1, 'ab12')) === true && mb_strlen(AccountRules::usernameCandidate('寒江雪Ada_01', 1, 'ab12'), 'UTF-8') <= 30);
$check('candidate: suffix-only fallback is a single char', str_ends_with(AccountRules::usernameCandidate('寒', 1, '!!!'), '-x'));

echo "\nPASS={$pass} FAIL={$fail}\n";
if ($fail > 0) {
    echo 'Failures: '.implode(', ', $failures)."\n";
    exit(1);
}
echo "ACCOUNT_RULES_CHECK=OK\n";
exit(0);
