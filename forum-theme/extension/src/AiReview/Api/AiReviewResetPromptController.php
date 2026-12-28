<?php

declare(strict_types=1);

namespace WerdenScience\Theme\AiReview\Api;

use Flarum\User\User;
use Laminas\Diactoros\Response\JsonResponse;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;

/** POST /api/werden/admin/ai-review/reset-prompt — restore the built-in compliance prompt. */
final class AiReviewResetPromptController extends AiReviewAdminHandler
{
    protected function process(ServerRequestInterface $request, User $actor): ResponseInterface
    {
        return new JsonResponse($this->service->resetPrompt());
    }
}
