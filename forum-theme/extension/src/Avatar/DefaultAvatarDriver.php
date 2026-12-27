<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Avatar;

use Flarum\Http\UrlGenerator;
use Flarum\User\Avatar\DriverInterface;
use Flarum\User\User;

/**
 * Read-time default avatar URL for users without an uploaded avatar.
 *
 * Flarum core calls this driver from User::getAvatarUrlAttribute() only when the
 * raw avatar_url column is null, so an uploaded avatar always wins; nothing is
 * written back to the database.
 */
final class DefaultAvatarDriver implements DriverInterface
{
    public function __construct(
        private readonly UrlGenerator $urlGenerator
    ) {
    }

    public function avatarUrl(User $user): ?string
    {
        $id = $user->getKey();

        if ($id === null || $id === '') {
            return null;
        }

        $base = rtrim($this->urlGenerator->to('forum')->base(), '/');

        // API avatarUrl uses the 256px asset, with the same absolute same-origin URL
        // shape as Flarum's uploaded avatars.
        return $base . DefaultAvatarMap::relativePathForUserId((string) $id, 256);
    }

    public function avatarSrcset(User $user): ?string
    {
        return null;
    }
}
