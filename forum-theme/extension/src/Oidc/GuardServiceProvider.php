<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Oidc;

use Flarum\Forum\Auth\ResponseFactory;
use Flarum\Foundation\AbstractServiceProvider;
use Flarum\Http\Rememberer;

/**
 * Registers the OIDC email-conflict guard (Chief W514).
 *
 * Flarum 2.1 does not bind ResponseFactory in the container; floxum-oidc's
 * AuthController receives it through constructor auto-wiring. Binding the
 * abstract to our subclass here makes every auth callback handled by
 * ResponseFactory go through GuardedResponseFactory::make().
 */
final class GuardServiceProvider extends AbstractServiceProvider
{
    public function register(): void
    {
        $this->container->singleton(ResponseFactory::class, function ($container) {
            return new GuardedResponseFactory($container->make(Rememberer::class));
        });
    }
}
