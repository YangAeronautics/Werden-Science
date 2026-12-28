<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Wishes\Api;

use Psr\Http\Message\ServerRequestInterface;

/** GET /api/werden/admin/state — manager-only queue (pending), all wishes (incl. merged) and progress tree. */
final class AdminStateController extends WishesHandler
{
    protected function execute(ServerRequestInterface $request): array
    {
        $manager = $this->requireManager($request);

        return $this->wishes->adminState((int) $manager->id) + ['meta' => $this->userMeta($manager)];
    }
}
