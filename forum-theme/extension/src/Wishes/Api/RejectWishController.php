<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Wishes\Api;

use Psr\Http\Message\ServerRequestInterface;

/** POST /api/werden/admin/wishes/{id}/reject — pending → rejected (reason required, kept in public list). */
final class RejectWishController extends WishesHandler
{
    protected function execute(ServerRequestInterface $request): array
    {
        $manager = $this->requireManager($request);
        $input = $this->input($request);

        return $this->wishes->rejectWish($this->idParam($request), (int) $manager->id, $input['reason'] ?? null);
    }
}
