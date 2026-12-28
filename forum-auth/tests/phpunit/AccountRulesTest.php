<?php

declare(strict_types=1);

use PHPUnit\Framework\TestCase;
use Werden\ForumAuth\AccountRules;

final class AccountRulesTest extends TestCase
{
    public function testTrustedEmailFollowsFloxumVerificationRules(): void
    {
        $claims = ['email' => '  user@example.org ', 'email_verified' => true];
        self::assertSame('user@example.org', AccountRules::trustedEmail($claims));

        $claims['email_verified'] = 'true';
        self::assertSame('user@example.org', AccountRules::trustedEmail($claims));

        $claims['email_verified'] = false;
        self::assertNull(AccountRules::trustedEmail($claims));

        $claims['email_verified'] = 'false';
        self::assertNull(AccountRules::trustedEmail($claims));

        // Absent email_verified: only trusted when the operator opts in
        // (floxum's trust_unverified_email option).
        unset($claims['email_verified']);
        self::assertNull(AccountRules::trustedEmail($claims, false));
        self::assertSame('user@example.org', AccountRules::trustedEmail($claims, true));

        // A present but false/unknown value is never overridden by the opt-in.
        $claims['email_verified'] = 'unknown';
        self::assertNull(AccountRules::trustedEmail($claims, true));
    }

    public function testTrustedEmailRejectsMissingMalformedAndCustomClaim(): void
    {
        self::assertNull(AccountRules::trustedEmail(['email_verified' => true]));
        self::assertNull(AccountRules::trustedEmail(['email' => 'not-an-email', 'email_verified' => true]));
        self::assertNull(AccountRules::trustedEmail(['email' => '', 'email_verified' => true]));
        self::assertNull(AccountRules::trustedEmail(['email' => ['a@b.c'], 'email_verified' => true]));
        self::assertSame('alt@example.org', AccountRules::trustedEmail(
            ['alt_email' => 'alt@example.org', 'email_verified' => true],
            false,
            'alt_email'
        ));
    }

    public function testUsernameBaseSanitizesAndClamps(): void
    {
        self::assertSame('janedoe', AccountRules::usernameBase('jane doe!'));
        self::assertSame('weird-name_1', AccountRules::usernameBase('  weird-name_1  '));
        self::assertSame('member', AccountRules::usernameBase('!!!'));
        self::assertSame('a0', AccountRules::usernameBase('a'));
        self::assertSame(30, mb_strlen(AccountRules::usernameBase(str_repeat('x', 60)), 'UTF-8'));
        self::assertSame('x', AccountRules::usernameBase(str_repeat('x', 30))[0]);
        // W736: CJK usernames from Keycloak are kept, not stripped to "member".
        self::assertSame('寒江雪', AccountRules::usernameBase(' 寒 江雪 '));
        self::assertSame('寒雪', AccountRules::usernameBase('寒<雪'));
        self::assertSame('寒雪', AccountRules::usernameBase('寒·雪'));
        self::assertSame('zhansan01', AccountRules::usernameBase('zhan.san@01'));
        self::assertSame('寒0', AccountRules::usernameBase('寒'));
        self::assertSame(30, mb_strlen(AccountRules::usernameBase(str_repeat('寒', 40)), 'UTF-8'));
        self::assertLessThanOrEqual(100, strlen(AccountRules::usernameBase(str_repeat('寒', 40))));
    }

    public function testChineseUsernamePolicyMatchesKeycloakRealm(): void
    {
        foreach (['寒江雪', '张三', '李四', '王小明', '欧阳娜娜', '寒江雪Ada_01', 'user-01', 'a0', str_repeat('寒', 30)] as $ok) {
            self::assertTrue(AccountRules::isValidUsername($ok), $ok);
        }
        foreach (['', '寒', 'a', '-abc', '_abc', '寒 江雪', '寒<雪', '寒·雪', '寒.雪', '寒@雪', '寒😀', str_repeat('寒', 31)] as $bad) {
            self::assertFalse(AccountRules::isValidUsername($bad), $bad);
        }
    }

    public function testUsernameCandidateAddsSuffixWithinFlarumLimit(): void
    {
        self::assertSame('janedoe', AccountRules::usernameCandidate('janedoe', 0));
        self::assertSame('janedoe-ab12', AccountRules::usernameCandidate('janedoe', 1, 'ab12'));
        self::assertSame('janedoe-ab12', AccountRules::usernameCandidate('janedoe', 1, 'AB12!'));
        self::assertSame('寒江雪-ab12', AccountRules::usernameCandidate('寒江雪', 1, 'ab12'));
        $long = AccountRules::usernameCandidate(str_repeat('y', 30), 1, 'cdef');
        self::assertSame(30, strlen($long));
        self::assertStringEndsWith('-cdef', $long);
        // Mixed/CJK base: the stem must be trimmed by codepoints, not bytes.
        $longCjk = AccountRules::usernameCandidate(str_repeat('寒', 30), 1, 'cdef');
        self::assertSame(30, mb_strlen($longCjk, 'UTF-8'));
        self::assertStringEndsWith('寒-cdef', $longCjk);
        self::assertLessThanOrEqual(100, strlen($longCjk));
    }
}
