<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Wishes\Api;

use Psr\Http\Message\ServerRequestInterface;

/** DELETE /api/werden/admin/wishes/{id}/merge — undo a merge (the wish becomes public again). */
final class UnmergeWishController extends WishesHandler
{
    protected function execute(ServerRequestInterface $request): array
    {
        $this->requireManager($request);

        return $this->wishes->unmergeWish($this->idParam($request));
    }
}
