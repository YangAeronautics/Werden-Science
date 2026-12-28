<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Wishes\Api;

use Psr\Http\Message\ServerRequestInterface;

/** DELETE /api/werden/admin/progress/{id} — delete an item; deleting a 大类 also deletes its children. */
final class DeleteProgressController extends WishesHandler
{
    protected function execute(ServerRequestInterface $request): array
    {
        $this->requireManager($request);

        return $this->wishes->deleteProgress($this->idParam($request));
    }
}
