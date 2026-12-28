<?php

declare(strict_types=1);

namespace WerdenScience\Theme\AiReview\Listeners;

use Flarum\Foundation\ValidationException;
use Flarum\Post\CommentPost;
use Flarum\Post\Event\Saving;
use Throwable;
use WerdenScience\Theme\AiReview\AiReviewService;

/**
 * Intercepts new discussion first posts and new replies before they are saved.
 *
 * Throwing ValidationException aborts the PostResource save (and, for a new
 * discussion, the surrounding transaction in DiscussionResource::saveModel rolls
 * back the discussion), so rejected content never reaches the database.
 * Any other failure (AI unavailable, logging/DB hiccup, bug) is swallowed so
 * normal posting keeps working — only an explicit non-compliant verdict blocks.
 */
final class ReviewPostOnSaving
{
    public function __construct(private readonly AiReviewService $service)
    {
    }

    public function handle(Saving $event): void
    {
        if (! ($event->post instanceof CommentPost)) {
            return;
        }

        try {
            $this->service->guardPost($event->post, $event->actor, is_array($event->data) ? $event->data : []);
        } catch (ValidationException $e) {
            throw $e;
        } catch (Throwable) {
            // Fail open: review infrastructure problems must never block posting.
        }
    }
}
