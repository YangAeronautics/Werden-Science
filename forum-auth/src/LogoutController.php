<?php

declare(strict_types=1);

namespace Werden\ForumAuth;

use Flarum\Settings\SettingsRepositoryInterface;
use Flarum\User\LoginProvider;
use Flarum\User\User;
use Illuminate\Contracts\Cache\Repository as CacheRepository;
use Laminas\Diactoros\Response\JsonResponse;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use Psr\Http\Server\RequestHandlerInterface;
use Psr\Log\LoggerInterface;

/**
 * POST /api/werden/forum/logout
 *
 * Accepts either:
 * - `Authorization: Bearer <Keycloak access token>`: revokes every
 *   `werden-forum` token of the linked user (used during local sign-out), or
 * - `Authorization: Token <Flarum token>`: revokes exactly that token (used
 *   when the Keycloak session is already gone).
 *
 * Only `werden-forum` tokens are deleted; browser session tokens of the same
 * user are untouched. Logout is idempotent and records no token or body.
 */
final class LogoutController implements RequestHandlerInterface
{
    public function __construct(
        private readonly SettingsRepositoryInterface $settings,
        private readonly CacheRepository $cache,
        private readonly LoggerInterface $logger,
    ) {
    }

    public function handle(ServerRequestInterface $request): ResponseInterface
    {
        $ip = (string) ($request->getAttribute('ipAddress') ?? 'unknown');
        $limiter = new RateLimiter(new FlarumRateLimitStore($this->cache));
        $decision = $limiter->hit(
            RateLimiter::bucket('logout-ip', $ip),
            (int) $this->settings->get('werden-forum-auth.rate_limit_ip_per_minute', 60),
            60
        );
        if ($decision->limited) {
            $this->audit('rate_limited', [
                'scope' => 'ip-logout',
                'ip_hash' => $this->hash($ip),
                'retry_after' => $decision->retryAfterSeconds,
            ]);
            $seconds = max(1, $decision->retryAfterSeconds);

            return $this->json(429, [
                'code' => 'FORUM_RATE_LIMITED',
                'message' => 'Too many requests. Try again later.',
                'retryAfterSeconds' => $seconds,
            ], ['Retry-After' => (string) $seconds]);
        }

        $authorization = $request->getHeaderLine('authorization');

        if (preg_match('/^Token\s+(\S+)$/i', $authorization, $matches)) {
            $revoked = ForumAccessToken::query()
                ->where('type', ForumAccessToken::$type)
                ->where('token', $matches[1])
                ->delete();

            $this->audit('logout', ['mode' => 'flarum-token', 'revoked' => $revoked, 'ip_hash' => $this->hash($ip)]);

            return $this->json(200, ['ok' => true, 'revoked' => $revoked]);
        }

        if (! preg_match('/^Bearer\s+(\S+)$/i', $authorization, $matches)) {
            $this->audit('session_rejected', ['reason' => 'missing_bearer', 'scope' => 'logout']);

            return $this->json(401, ['code' => 'FORUM_AUTH_INVALID_TOKEN', 'reason' => 'missing_bearer'], [
                'WWW-Authenticate' => 'Bearer error="invalid_token"',
            ]);
        }

        try {
            $claims = KeycloakVerifier::fromFlarum($this->settings, $this->cache)->verify($matches[1]);
        } catch (JwtRejected $rejected) {
            $this->audit('session_rejected', ['reason' => $rejected->reason, 'scope' => 'logout']);

            return $this->json(401, ['code' => 'FORUM_AUTH_INVALID_TOKEN', 'reason' => $rejected->reason], [
                'WWW-Authenticate' => 'Bearer error="invalid_token"',
            ]);
        }

        $providerName = (string) $this->settings->get('werden-forum-auth.provider', 'werden');
        $user = LoginProvider::logIn('oidc-' . $providerName, (string) $claims['sub']);

        if (! $user instanceof User) {
            // Idempotent: nothing to revoke, and no account enumeration.
            $this->audit('logout', [
                'mode' => 'keycloak',
                'outcome' => 'unlinked',
                'revoked' => 0,
                'sub_hash' => $this->hash((string) $claims['sub']),
            ]);

            return $this->json(200, ['ok' => true, 'revoked' => 0]);
        }

        $revoked = ForumAccessToken::query()
            ->where('type', ForumAccessToken::$type)
            ->where('user_id', $user->id)
            ->delete();

        $this->audit('logout', [
            'mode' => 'keycloak',
            'user_id' => (int) $user->id,
            'revoked' => $revoked,
            'sub_hash' => $this->hash((string) $claims['sub']),
        ]);

        return $this->json(200, ['ok' => true, 'revoked' => $revoked]);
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

    /** @param array<string, scalar> $context */
    private function audit(string $event, array $context): void
    {
        $this->logger->info('werden.forum_auth.' . $event, $context);
    }

    private function hash(string $value): string
    {
        return substr(hash('sha256', $value), 0, 16);
    }
}
