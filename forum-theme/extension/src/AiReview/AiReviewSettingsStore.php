<?php

declare(strict_types=1);

namespace WerdenScience\Theme\AiReview;

/**
 * Tiny settings abstraction so AiReviewService can be unit-tested without Flarum's
 * settings repository (and so every write goes through one place).
 */
interface AiReviewSettingsStore
{
    public function get(string $key): ?string;

    public function set(string $key, string $value): void;

    public function delete(string $key): void;
}
