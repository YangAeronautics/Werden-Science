<?php

declare(strict_types=1);

namespace WerdenScience\Theme\AiReview;

/**
 * Read-only view of the official flarum/ai side for the admin AI tab:
 * whether the system feature is enabled, which connection/model it uses and
 * why it is unavailable (if it is).
 */
interface AiReviewInspector
{
    /**
     * @return array{available: bool, feature_enabled: bool, connection: ?string, model: ?string, reason: ?string}
     */
    public function inspect(): array;
}
