<?php

declare(strict_types=1);

namespace WerdenScience\Theme\AiReview;

use Flarum\Foundation\AbstractServiceProvider;
use Flarum\Settings\SettingsRepositoryInterface;
use Illuminate\Contracts\Container\Container;
use Illuminate\Database\ConnectionInterface;

/** Wires the W729 AI review settings/store/reviewer/inspector/service into Flarum's container. */
final class AiReviewServiceProvider extends AbstractServiceProvider
{
    public function register(): void
    {
        $this->container->singleton(AiReviewSettingsStore::class, function ($container): AiReviewSettingsStore {
            return new FlarumSettingsStore($container->make(SettingsRepositoryInterface::class));
        });

        $this->container->singleton(AiReviewStore::class, function ($container): AiReviewStore {
            return new DbAiReviewStore($container->make(ConnectionInterface::class));
        });

        $this->container->singleton(AiReviewer::class, function ($container): AiReviewer {
            /** @var Container $container */
            return new FlarumAiReviewer($container);
        });

        $this->container->singleton(AiReviewInspector::class, function ($container): AiReviewInspector {
            /** @var Container $container */
            return new FlarumAiInspector($container, $container->make(AiReviewSettingsStore::class));
        });

        $this->container->singleton(AiReviewService::class, function ($container): AiReviewService {
            return new AiReviewService(
                $container->make(AiReviewSettingsStore::class),
                $container->make(AiReviewStore::class),
                $container->make(AiReviewer::class),
                $container->make(AiReviewInspector::class)
            );
        });
    }
}
