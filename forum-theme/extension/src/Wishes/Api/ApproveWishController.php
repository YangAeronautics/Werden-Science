<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Wishes\Api;

use Psr\Http\Message\ServerRequestInterface;

/** POST /api/werden/admin/wishes/{id}/approve — pending → observing (public). */
final class ApproveWishController extends WishesHandler
{
    protected function execute(ServerRequestInterface $request): array
    {
        $manager = $this->requireManager($request);

        return $this->wishes->approveWish($this->idParam($request), (int) $manager->id);
    }
}
