<?php

declare(strict_types=1);

namespace Werden\ForumAuth;

/**
 * A unified-account identity could not be resolved to a Flarum user. `code`
 * and `outcome` are safe for API responses and audit logs; no token, email or
 * subject is carried here.
 */
final class AccountDenied extends \RuntimeException
{
    public function __construct(
        public readonly int $status,
        public readonly string $errorCode,
        string $message,
        public readonly string $outcome
    ) {
        parent::__construct($message, 0, null);
    }
}
