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
 * POST /api/werden/admin/daily/convert — create a public wish from a forum discussion (W738).
 *
 * Admin-only (guest 401, non-admin 403). Body: { discussion_id, title?, description?, status? }.
 * The acting admin is the wish submitter; source_url is derived server-side as /d/<discussion_id>.
 * Expected business failures return { error: CODE, message } with 422/404.
 */
final class ConvertPostToWishController implements RequestHandlerInterface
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
            $body = $request->getParsedBody();
            $input = is_array($body) ? $body : [];

            return new JsonResponse($this->daily->convertToWish((int) $actor->id, $input));
        } catch (WishException $e) {
            return new JsonResponse(['error' => $e->errorCode, 'message' => $e->getMessage()], $e->status);
        }
    }
}
