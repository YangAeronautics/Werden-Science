<?php

declare(strict_types=1);

use Flarum\Extend;
use Werden\ForumAuth\ForumAccessToken;
use Werden\ForumAuth\LogoutController;
use Werden\ForumAuth\MeController;
use Werden\ForumAuth\SessionController;

return [
    // Minimal token-exchange endpoints used only by the DSH host bridge.
    // They authenticate with a Keycloak access token (or the issued Flarum
    // token for logout) instead of a Flarum session, so CSRF is exempted for
    // exactly these two named routes.
    (new Extend\Routes('api'))
        ->post('/werden/forum/session', 'werden.forum.session', SessionController::class)
        ->post('/werden/forum/logout', 'werden.forum.logout', LogoutController::class)
        ->get('/werden/forum/me', 'werden.forum.me', MeController::class),

    (new Extend\Csrf())
        ->exemptRoute('werden.forum.session')
        ->exemptRoute('werden.forum.logout'),

    // A scoped token type: revoking native-shell tokens never touches the
    // user's browser session tokens (both are stored in access_tokens).
    (new Extend\AccessToken())
        ->type(ForumAccessToken::class),

    // Safe defaults. Production values require the Keycloak dsh-web /
    // dsh-desktop clients to carry the `werden-forum` audience mapper.
    (new Extend\Settings())
        ->default('werden-forum-auth.issuer', 'https://accounts.werdenai.com/realms/werden')
        ->default('werden-forum-auth.provider', 'werden')
        ->default('werden-forum-auth.allowed_clients', 'dsh-web,dsh-desktop')
        ->default('werden-forum-auth.audience', 'werden-forum')
        ->default('werden-forum-auth.required_role', 'werden_user')
        ->default('werden-forum-auth.jwks_uri', '')
        ->default('werden-forum-auth.auto_provision', '1')
        ->default('werden-forum-auth.trust_unverified_email', '0')
        ->default('werden-forum-auth.username_claim', 'preferred_username')
        ->default('werden-forum-auth.email_claim', 'email')
        ->default('werden-forum-auth.member_group_id', '0')
        ->default('werden-forum-auth.rate_limit_sub_per_minute', '20')
        ->default('werden-forum-auth.rate_limit_ip_per_minute', '60'),
];
