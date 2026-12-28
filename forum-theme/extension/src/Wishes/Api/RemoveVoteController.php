<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Wishes\Api;

use Psr\Http\Message\ServerRequestInterface;

/** DELETE /api/werden/wishes/{id}/vote — idempotently remove the actor's vote. */
final class RemoveVoteController extends WishesHandler
{
    protected function execute(ServerRequestInterface $request): array
    {
        $actorId = $this->actorId($request);

        return $this->wishes->castVote($actorId, $this->idParam($request), false);
    }
}
