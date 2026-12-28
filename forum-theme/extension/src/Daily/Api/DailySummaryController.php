<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Daily\Api;

use Flarum\Http\RequestUtil;
use Laminas\Diactoros\Response\JsonResponse;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use Psr\Http\Server\RequestHandlerInterface;
use WerdenScience\Theme\Daily\DailySummaryService;
use WerdenScience\Theme\Wishes\WishException;

/**
 * GET /api/werden/admin/daily?range=today|yesterday|7d — admin-only daily summary (W738).
 *
 * Read-only. Guests 401, signed-in non-admins 403, unknown range 422
 * ({ error: INVALID_RANGE }). CSRF/session middlewares are inherited from Flarum's API routes.
 */
final class DailySummaryController implements RequestHandlerInterface
{
    public function __construct(private readonly DailySummaryService $daily)
    {
    }

    public function handle(ServerRequestInterface $request): ResponseInterface
    {
        try {
            $actor = RequestUtil::getActor($request);
            if ($actor->isGuest()) {
                throw WishException::auth();
            }
            if (! $actor->isAdmin()) {
                throw WishException::forbidden();
            }
            $query = $request->getQueryParams();
            $range = is_array($query) && array_key_exists('range', $query) ? $query['range'] : 'today';

            return new JsonResponse($this->daily->summary($range));
        } catch (WishException $e) {
            return new JsonResponse(['error' => $e->errorCode, 'message' => $e->getMessage()], $e->status);
        }
    }
}
