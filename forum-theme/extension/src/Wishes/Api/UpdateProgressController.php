<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Wishes\Api;

use Psr\Http\Message\ServerRequestInterface;

/** PATCH /api/werden/admin/progress/{id} — edit title/note/status; move between top-level and one parent (two levels max). */
final class UpdateProgressController extends WishesHandler
{
    protected function execute(ServerRequestInterface $request): array
    {
        $this->requireManager($request);

        return $this->wishes->updateProgress($this->idParam($request), $this->input($request));
    }
}
