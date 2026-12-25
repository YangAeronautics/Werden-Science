<?php

declare(strict_types=1);

namespace Werden\ForumAuth;

/**
 * A Keycloak access token was rejected. `reason` is a stable machine code
 * safe to return to the caller; it never contains token material.
 */
final class JwtRejected extends \RuntimeException
{
    public function __construct(
        public readonly string $reason,
        string $detail = ''
    ) {
        parent::__construct($detail !== '' ? $detail : $reason);
    }
}
