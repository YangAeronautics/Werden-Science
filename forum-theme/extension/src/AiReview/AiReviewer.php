<?php

declare(strict_types=1);

namespace WerdenScience\Theme\AiReview;

/**
 * Makes one AI compliance judgement through the official flarum/ai connection.
 * Returns a normalised AiReviewOutcome; never throws for provider failures.
 */
interface AiReviewer
{
    public function review(string $policy, string $kind, string $title, string $content, int $timeout): AiReviewOutcome;
}
