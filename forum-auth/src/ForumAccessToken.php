<?php

declare(strict_types=1);

namespace Werden\ForumAuth;

use Flarum\Http\AccessToken;

/**
 * Scoped Flarum API token issued only to the Werden native forum bridge.
 *
 * It is registered as its own token type through `Extend\AccessToken`, so:
 * - revoking it on logout never touches the user's browser session tokens;
 * - its lifetime (3600s by default, sliding on last activity like every
 *   Flarum access token) is independent from the forum web session.
 */
final class ForumAccessToken extends AccessToken
{
    public static string $type = 'werden-forum';

    protected static int $lifetime = 3600;
}
