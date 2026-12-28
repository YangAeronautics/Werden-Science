<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Wishes\Api;

use Psr\Http\Message\ServerRequestInterface;

/** POST /api/werden/admin/progress — create a top-level item or a child (parent_id = a top-level item). */
final class CreateProgressController extends WishesHandler
{
    protected function execute(ServerRequestInterface $request): array
    {
        $manager = $this->requireManager($request);

        return $this->wishes->createProgress((int) $manager->id, $this->input($request));
    }
}
