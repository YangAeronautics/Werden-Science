<?php

declare(strict_types=1);

namespace WerdenScience\Theme\AiReview\Api;

use Flarum\User\User;
use Laminas\Diactoros\Response\JsonResponse;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;

/** PATCH /api/werden/admin/ai-review/settings — update master switch, limits, timeout, prompt. */
final class AiReviewUpdateSettingsController extends AiReviewAdminHandler
{
    protected function process(ServerRequestInterface $request, User $actor): ResponseInterface
    {
        return new JsonResponse($this->service->updateSettings($this->body($request)));
    }
}
