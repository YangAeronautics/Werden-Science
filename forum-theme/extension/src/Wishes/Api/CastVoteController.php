<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Wishes\Api;

use Psr\Http\Message\ServerRequestInterface;

/** POST /api/werden/wishes/{id}/vote — idempotently cast the actor's single vote. */
final class CastVoteController extends WishesHandler
{
    protected function execute(ServerRequestInterface $request): array
    {
        $actorId = $this->actorId($request);

        return $this->wishes->castVote($actorId, $this->idParam($request), true);
    }
}
