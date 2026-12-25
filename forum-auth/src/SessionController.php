<?php

declare(strict_types=1);

namespace Werden\ForumAuth;

use Flarum\Settings\SettingsRepositoryInterface;
use Flarum\User\User;
use Illuminate\Contracts\Cache\Repository as CacheRepository;
use Illuminate\Database\ConnectionInterface;
use Laminas\Diactoros\Response\JsonResponse;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use Psr\Http\Server\RequestHandlerInterface;
use Psr\Log\LoggerInterface;

/**
 * POST /api/werden/forum/session
 *
 * Authorization: Bearer <Keycloak access token>
 *
 * 1. Per-IP and per-subject (hashed) rate limits; 429 carries Retry-After.
 * 2. Verifies the Keycloak access token (JWKS/RS256, iss, exp, sub, azp,
 *    audience, role, typ=Bearer).
 * 3. Resolves the Flarum user through the floxum login-provider mapping, or
 *    auto-provisions one from a verified email on first in-app login
 *    (AccountProvisioner; 404 unlinked when disabled, 409 on unverified email
 *    or conflicts).
 * 4. Issues a scoped `werden-forum` Flarum API token (3600s, sliding).
 *
 * Audit logs contain outcome codes, user id, azp, and hashed sub/IP only —
 * never tokens, emails, authorization headers or post content.
 */
final class SessionController implements RequestHandlerInterface
{
    public function __construct(
        private readonly SettingsRepositoryInterface $settings,
        private readonly CacheRepository $cache,
        private readonly ConnectionInterface $db,
        private readonly LoggerInterface $logger,
    ) {
    }

    public function handle(ServerRequestInterface $request): ResponseInterface
    {
        $ip = (string) ($request->getAttribute('ipAddress') ?? 'unknown');
        $limiter = new RateLimiter(new FlarumRateLimitStore($this->cache));

        // Per-IP limit first so invalid tokens cannot drive unlimited work.
        $ipDecision = $limiter->hit(
            RateLimiter::bucket('session-ip', $ip),
            (int) $this->settings->get('werden-forum-auth.rate_limit_ip_per_minute', 60),
            60
        );
        if ($ipDecision->limited) {
            $this->audit('rate_limited', [
                'scope' => 'ip',
                'ip_hash' => $this->hash($ip),
                'retry_after' => $ipDecision->retryAfterSeconds,
            ]);

            return $this->tooMany($ipDecision->retryAfterSeconds);
        }

        $authorization = $request->getHeaderLine('authorization');
        if (! preg_match('/^Bearer\s+(\S+)$/i', $authorization, $matches)) {
            $this->audit('session_rejected', ['reason' => 'missing_bearer', 'ip_hash' => $this->hash($ip)]);

            return $this->unauthorized('missing_bearer');
        }

        try {
            $claims = KeycloakVerifier::fromFlarum($this->settings, $this->cache)->verify($matches[1]);
        } catch (JwtRejected $rejected) {
            $this->audit('session_rejected', ['reason' => $rejected->reason, 'ip_hash' => $this->hash($ip)]);

            return $this->unauthorized($rejected->reason);
        }

        $sub = (string) $claims['sub'];
        $azp = (string) ($claims['azp'] ?? '');

        $subDecision = $limiter->hit(
            RateLimiter::bucket('session-sub', $sub),
            (int) $this->settings->get('werden-forum-auth.rate_limit_sub_per_minute', 20),
            60
        );
        if ($subDecision->limited) {
            $this->audit('rate_limited', [
                'scope' => 'sub',
                'sub_hash' => $this->hash($sub),
                'azp' => $azp,
                'retry_after' => $subDecision->retryAfterSeconds,
            ]);

            return $this->tooMany($subDecision->retryAfterSeconds);
        }

        try {
            $resolved = (new AccountProvisioner($this->settings, $this->db))->resolve($claims);
        } catch (AccountDenied $denied) {
            $this->audit('session_denied', [
                'outcome' => $denied->outcome,
                'code' => $denied->errorCode,
                'sub_hash' => $this->hash($sub),
                'azp' => $azp,
                'ip_hash' => $this->hash($ip),
            ]);

            return $this->json($denied->status, [
                'code' => $denied->errorCode,
                'message' => $denied->getMessage(),
            ]);
        }

        $user = $resolved['user'];
        $account = $resolved['account'];

        if (! (bool) $user->is_email_confirmed) {
            $this->audit('session_denied', [
                'outcome' => 'email_not_confirmed',
                'code' => 'FORUM_EMAIL_NOT_CONFIRMED',
                'user_id' => (int) $user->id,
                'sub_hash' => $this->hash($sub),
                'azp' => $azp,
            ]);

            return $this->json(403, [
                'code' => 'FORUM_EMAIL_NOT_CONFIRMED',
                'message' => 'The linked Flarum account has not confirmed its email address.',
            ]);
        }

        $suspendedUntil = $user->getAttribute('suspended_until');
        if ($suspendedUntil !== null && method_exists($suspendedUntil, 'isFuture') && $suspendedUntil->isFuture()) {
            $this->audit('session_denied', [
                'outcome' => 'suspended',
                'code' => 'FORUM_ACCOUNT_SUSPENDED',
                'user_id' => (int) $user->id,
                'sub_hash' => $this->hash($sub),
                'azp' => $azp,
            ]);

            return $this->json(403, [
                'code' => 'FORUM_ACCOUNT_SUSPENDED',
                'message' => 'The linked Flarum account is suspended.',
            ]);
        }

        $token = ForumAccessToken::generate((int) $user->id);
        $token->touch(request: $request);

        $this->audit('session_issued', [
            'user_id' => (int) $user->id,
            'account' => $account,
            'sub_hash' => $this->hash($sub),
            'azp' => $azp,
            'ip_hash' => $this->hash($ip),
        ]);

        return $this->json(200, [
            'token' => $token->token,
            'tokenType' => 'Token',
            'expiresIn' => ForumAccessToken::lifetime(),
            'userId' => (int) $user->id,
            'user' => self::userDto($user),
            'account' => $account,
        ]);
    }

    /**
     * @param array<string, mixed> $payload
     * @param array<string, string> $headers
     */
    private function json(int $status, array $payload, array $headers = []): JsonResponse
    {
        return new JsonResponse($payload, $status, $headers + [
            'Cache-Control' => 'no-store',
            'Pragma' => 'no-cache',
        ]);
    }

    private function unauthorized(string $reason): JsonResponse
    {
        return $this->json(401, [
            'code' => 'FORUM_AUTH_INVALID_TOKEN',
            'reason' => $reason,
        ], ['WWW-Authenticate' => 'Bearer error="invalid_token"']);
    }

    private function tooMany(int $retryAfterSeconds): JsonResponse
    {
        $seconds = max(1, $retryAfterSeconds);

        return $this->json(429, [
            'code' => 'FORUM_RATE_LIMITED',
            'message' => 'Too many sign-in attempts. Try again later.',
            'retryAfterSeconds' => $seconds,
        ], ['Retry-After' => (string) $seconds]);
    }

    /** @param array<string, scalar> $context */
    private function audit(string $event, array $context): void
    {
        $this->logger->info('werden.forum_auth.' . $event, $context);
    }

    private function hash(string $value): string
    {
        return substr(hash('sha256', $value), 0, 16);
    }

    /** @return array<string, mixed> */
    public static function userDto(User $user): array
    {
        $groups = [];
        foreach ($user->groups as $group) {
            $groups[] = ['id' => (int) $group->id, 'name' => (string) $group->name_plural];
        }

        $nickname = $user->getAttribute('nickname');
        $avatar = $user->getAttribute('avatar_url');

        return [
            'id' => (int) $user->id,
            'username' => (string) $user->username,
            'displayName' => is_string($nickname) && $nickname !== '' ? $nickname : (string) $user->username,
            'avatarUrl' => is_string($avatar) && $avatar !== '' ? $avatar : null,
            'groups' => $groups,
        ];
    }
}
