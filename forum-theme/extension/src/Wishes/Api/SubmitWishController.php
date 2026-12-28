<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Wishes\Api;

use Psr\Http\Message\ServerRequestInterface;
use WerdenScience\Theme\Wishes\WishException;

/** POST /api/werden/wishes — signed-in users submit a wish; it starts as pending (private). */
final class SubmitWishController extends WishesHandler
{
    protected function execute(ServerRequestInterface $request): array
    {
        $actor = $this->actor($request);
        if ($actor->isGuest()) {
            throw WishException::auth('登录科研账号后才能提交愿望。');
        }

        $input = $this->input($request);
        $wish = $this->wishes->submitWish((int) $actor->id, $input['title'] ?? null, $input['description'] ?? null);

        return ['wish' => $wish, 'meta' => $this->userMeta($actor)];
    }
}
