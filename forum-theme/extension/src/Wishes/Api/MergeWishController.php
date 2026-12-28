<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Wishes\Api;

use Psr\Http\Message\ServerRequestInterface;
use WerdenScience\Theme\Wishes\WishException;

/** POST /api/werden/admin/wishes/{id}/merge — mark this wish as a duplicate of `into_id`. */
final class MergeWishController extends WishesHandler
{
    protected function execute(ServerRequestInterface $request): array
    {
        $this->requireManager($request);
        $input = $this->input($request);
        $into = $input['into_id'] ?? null;
        if (is_string($into) && ctype_digit($into)) {
            $into = (int) $into;
        }
        if (! is_int($into) || $into <= 0) {
            throw WishException::validation('请选择要合并到的愿望。', 'INVALID_MERGE');
        }

        return $this->wishes->mergeWish($this->idParam($request), $into);
    }
}
