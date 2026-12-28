<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Wishes;

use Flarum\Foundation\AbstractServiceProvider;
use Illuminate\Database\ConnectionInterface;

/**
 * Wires the wishes / progress store and service into Flarum's container.
 */
final class WishServiceProvider extends AbstractServiceProvider
{
    public function register(): void
    {
        $this->container->singleton(WishStore::class, function ($container): WishStore {
            return new DbWishStore($container->make(ConnectionInterface::class));
        });

        $this->container->singleton(WishService::class, function ($container): WishService {
            return new WishService($container->make(WishStore::class));
        });
    }
}
