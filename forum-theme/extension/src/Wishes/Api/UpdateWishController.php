<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Wishes\Api;

use Psr\Http\Message\ServerRequestInterface;

/** PATCH /api/werden/admin/wishes/{id} — change status; linked progress item is kept in sync in one transaction. */
final class UpdateWishController extends WishesHandler
{
    protected function execute(ServerRequestInterface $request): array
    {
        $manager = $this->requireManager($request);

        return $this->wishes->updateWish($this->idParam($request), (int) $manager->id, $this->input($request));
    }
}
