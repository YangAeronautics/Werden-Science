<?php

declare(strict_types=1);

namespace WerdenScience\Theme\AiReview\Api;

use Flarum\Http\RequestUtil;
use Flarum\User\User;
use InvalidArgumentException;
use Laminas\Diactoros\Response\JsonResponse;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use Psr\Http\Server\RequestHandlerInterface;
use Throwable;
use WerdenScience\Theme\AiReview\AiReviewService;

/**
 * Base for /api/werden/admin/ai-review/* controllers: Admin group only (isAdmin()),
 * mirroring the rest of the /admin/werden management API (W726/W729).
 */
abstract class AiReviewAdminHandler implements RequestHandlerInterface
{
    public function __construct(protected readonly AiReviewService $service)
    {
    }

    final public function handle(ServerRequestInterface $request): ResponseInterface
    {
        $actor = RequestUtil::getActor($request);

        if (! $actor->exists || $actor->isGuest()) {
            return new JsonResponse(['error' => 'AUTH_REQUIRED', 'message' => '请先登录科研账号。'], 401);
        }
        if (! $actor->isAdmin()) {
            return new JsonResponse(['error' => 'FORBIDDEN', 'message' => '需要管理员（Admin 组）权限。'], 403);
        }

        try {
            return $this->process($request, $actor);
        } catch (InvalidArgumentException $e) {
            return new JsonResponse(['error' => 'INVALID_SETTINGS', 'message' => $e->getMessage()], 422);
        } catch (Throwable $e) {
            return new JsonResponse(['error' => 'SERVER_ERROR', 'message' => '操作失败，请稍后重试。'], 500);
        }
    }

    abstract protected function process(ServerRequestInterface $request, User $actor): ResponseInterface;

    /** @return array<string, mixed> */
    protected function body(ServerRequestInterface $request): array
    {
        $parsed = $request->getParsedBody();
        if (is_array($parsed)) {
            return $parsed;
        }
        $raw = (string) $request->getBody();
        $decoded = json_decode($raw, true);

        return is_array($decoded) ? $decoded : [];
    }
}
