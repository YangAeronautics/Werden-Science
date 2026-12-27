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
        self::assertSame('a00', AccountRules::usernameBase('a'));
        self::assertSame(30, strlen(AccountRules::usernameBase(str_repeat('x', 60))));
        self::assertSame('x', AccountRules::usernameBase(str_repeat('x', 30))[0]);
    }

    public function testUsernameCandidateAddsSuffixWithinFlarumLimit(): void
    {
        self::assertSame('janedoe', AccountRules::usernameCandidate('janedoe', 0));
        self::assertSame('janedoe-ab12', AccountRules::usernameCandidate('janedoe', 1, 'ab12'));
        self::assertSame('janedoe-ab12', AccountRules::usernameCandidate('janedoe', 1, 'AB12!'));
        $long = AccountRules::usernameCandidate(str_repeat('y', 30), 1, 'cdef');
        self::assertLessThanOrEqual(30, strlen($long));
        self::assertStringEndsWith('-cdef', $long);
    }
}
