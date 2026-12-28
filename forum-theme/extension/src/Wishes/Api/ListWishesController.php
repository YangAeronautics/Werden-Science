<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Wishes\Api;

use Psr\Http\Message\ServerRequestInterface;

/** GET /api/werden/wishes — public wishes + the actor's own pending submissions (never anyone else's). */
final class ListWishesController extends WishesHandler
{
    protected function execute(ServerRequestInterface $request): array
    {
        $actor = $this->actor($request);
        $actorId = $actor->isGuest() ? null : (int) $actor->id;
        $state = $this->wishes->publicState($actorId);

        return $state + ['meta' => $this->userMeta($actor)];
    }
}
