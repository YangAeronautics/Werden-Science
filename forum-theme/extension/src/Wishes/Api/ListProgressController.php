<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Wishes\Api;

use Psr\Http\Message\ServerRequestInterface;

/** GET /api/werden/progress — public read-only progress nodes (flat, ordered by position/id). */
final class ListProgressController extends WishesHandler
{
    protected function execute(ServerRequestInterface $request): array
    {
        return $this->wishes->progressState();
    }
}
