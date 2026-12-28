<?php

declare(strict_types=1);

namespace WerdenScience\Theme\AiReview\Api;

use Flarum\User\User;
use Laminas\Diactoros\Response\JsonResponse;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;

/** GET /api/werden/admin/ai-review/state — admin-only AI review settings, today's usage + logs. */
final class AiReviewStateController extends AiReviewAdminHandler
{
    protected function process(ServerRequestInterface $request, User $actor): ResponseInterface
    {
        return new JsonResponse($this->service->state());
    }
}
