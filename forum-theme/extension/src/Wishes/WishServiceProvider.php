<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Wishes;

use Flarum\Foundation\AbstractServiceProvider;
use Illuminate\Database\ConnectionInterface;
use WerdenScience\Theme\Daily\DailySummaryService;
use WerdenScience\Theme\Daily\DailySummaryStore;
use WerdenScience\Theme\Daily\DbDailySummaryStore;

/**
 * Wires the wishes / progress / daily-summary stores and services into Flarum's container.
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

        // v1.5.0 (W738): read-only daily summary store + service (admin page first tab).
        $this->container->singleton(DailySummaryStore::class, function ($container): DailySummaryStore {
            return new DbDailySummaryStore($container->make(ConnectionInterface::class));
        });

        $this->container->singleton(DailySummaryService::class, function ($container): DailySummaryService {
            return new DailySummaryService(
                $container->make(DailySummaryStore::class),
                $container->make(WishStore::class),
                $container->make(WishService::class)
            );
        });
    }
}
