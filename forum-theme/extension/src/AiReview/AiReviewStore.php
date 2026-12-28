<?php

declare(strict_types=1);

namespace WerdenScience\Theme\AiReview;

use DateTimeImmutable;

/**
 * Persistence for the AI review log (forum_ai_review_log). Admin-only data;
 * rows contain author/content snapshots so only the admin page ever reads them.
 */
interface AiReviewStore
{
    /** Insert one review log row; returns the stored row (with id). */
    public function log(array $row): array;

    /** @return list<array<string, mixed>> newest first */
    public function recent(int $limit): array;

    /** @return list<array<string, mixed>> newest error / limit / unconfigured rows first */
    public function recentErrors(int $limit): array;

    /** Number of rows where an AI call was actually made since $since (UTC). */
    public function countSince(DateTimeImmutable $since): int;

    /**
     * Counts per result since $since (UTC).
     *
     * @return array<string, int> result => count
     */
    public function summarySince(DateTimeImmutable $since): array;
}
