<?php

declare(strict_types=1);

namespace Werden\ForumAuth;

use Laminas\Diactoros\Response\JsonResponse;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use Psr\Http\Server\RequestHandlerInterface;

/**
 * GET /api/werden/forum/me
 *
 * Protected session probe for the host bridge. Flarum's public GET endpoints
 * (e.g. /api/discussions) silently fall back to the guest actor when a token
 * is revoked or expired, so the bridge validates its cached token here before
 * trusting an authenticated view. Only a valid `werden-forum` token passes.
 */
final class MeController implements RequestHandlerInterface
{
    public function handle(ServerRequestInterface $request): ResponseInterface
    {
        $authorization = $request->getHeaderLine('authorization');
        if (! preg_match('/^Token\s+(\S+)$/i', $authorization, $matches)) {
            return $this->unauthorized();
        }

        $token = ForumAccessToken::findValid($matches[1]);
        if (! $token instanceof ForumAccessToken) {
            return $this->unauthorized();
        }

        $user = $token->user;
        if ($user === null) {
            return $this->unauthorized();
        }

        $token->touch(request: $request);

        return new JsonResponse([
            'user' => SessionController::userDto($user),
            'expiresIn' => ForumAccessToken::lifetime(),
        ], 200, [
            'Cache-Control' => 'no-store',
            'Pragma' => 'no-cache',
        ]);
    }

    private function unauthorized(): JsonResponse
    {
        return new JsonResponse(['code' => 'FORUM_SESSION_INVALID'], 401, [
            'Cache-Control' => 'no-store',
            'Pragma' => 'no-cache',
            'WWW-Authenticate' => 'Token',
        ]);
    }
}
