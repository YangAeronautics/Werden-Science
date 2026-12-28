<?php

declare(strict_types=1);

namespace WerdenScience\Theme\AiReview;

use Flarum\Settings\SettingsRepositoryInterface;

/** Production settings store: Flarum's settings table (never used for API keys). */
final class FlarumSettingsStore implements AiReviewSettingsStore
{
    public function __construct(private readonly SettingsRepositoryInterface $settings)
    {
    }

    public function get(string $key): ?string
    {
        $value = $this->settings->get($key);

        return $value === null ? null : (string) $value;
    }

    public function set(string $key, string $value): void
    {
        $this->settings->set($key, $value);
    }

    public function delete(string $key): void
    {
        $this->settings->delete($key);
    }
}
