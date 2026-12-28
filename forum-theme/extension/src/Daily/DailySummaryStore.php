<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Daily;

/**
 * W738 — read-only persistence boundary for the admin "每日汇总" (daily summary) tab.
 *
 * Production uses DbDailySummaryStore (Flarum's PostgreSQL connection via Illuminate's
 * query builder, read-only). Tests use an in-memory implementation. Rows are plain
 * associative arrays; UTCH datetime strings are 'Y-m-d H:i:s'.
 *
 * Everything here is admin-only reporting data and is never exposed without the
 * Admin-group guard in the HTTP controllers.
 */
interface DailySummaryStore
{
    // ———————————————————————— new content in [from, to) ————————————————————————

    /**
     * Non-hidden discussions created in [$fromUtc, $toUtc), newest first.
     *
     * @return list<array{id:int,title:string,user_id:?int,author_name:string,comment_count:int,created_at:string,is_sticky:bool,is_private:bool,tags:list<string>,content:string}>
     */
    public function discussionsCreatedBetween(string $fromUtc, string $toUtc, int $limit): array;

    public function countDiscussionsCreatedBetween(string $fromUtc, string $toUtc): int;

    /**
     * Non-hidden comment posts created in [$fromUtc, $toUtc), newest first.
     * $repliesOnly=true => number > 1 (replies only, first posts excluded).
     *
     * @return list<array{id:int,discussion_id:int,discussion_title:string,number:?int,user_id:?int,author_name:string,content:string,created_at:string}>
     */
    public function postsCreatedBetween(string $fromUtc, string $toUtc, bool $repliesOnly, int $limit): array;

    public function countPostsCreatedBetween(string $fromUtc, string $toUtc, bool $repliesOnly): int;

    public function countUsersJoinedBetween(string $fromUtc, string $toUtc): int;

    /** Distinct authors of new discussions + comment posts in [$fromUtc, $toUtc). */
    public function countActiveAuthorsBetween(string $fromUtc, string $toUtc): int;

    // ———————————————————————— tags ————————————————————————

    /**
     * @return list<array{id:int,name:string,slug:string}>
     */
    public function allTags(): array;

    /**
     * Per-tag new content counts in [$fromUtc, $toUtc).
     *
     * @return array<int, array{new_discussions:int,new_replies:int}> tag_id => counts
     */
    public function tagCountsBetween(string $fromUtc, string $toUtc): array;

    // ———————————————————————— needs attention ————————————————————————

    /**
     * Current non-hidden discussions with comment_count <= 1, oldest first.
     *
     * @return list<array{id:int,title:string,user_id:?int,author_name:string,comment_count:int,created_at:string,is_sticky:bool,is_private:bool,tags:list<string>}>
     */
    public function zeroReplyDiscussions(int $limit): array;

    /**
     * Open flags (unresolved rows in the flags table).
     *
     * @return array{available:bool,count:int,items:list<array<string,mixed>>}
     */
    public function openFlags(int $limit): array;

    /**
     * Pending approval queue (flarum/approval is_approved = false).
     *
     * @return array{available:bool,posts_count:int,discussions_count:int,posts:list<array<string,mixed>>,discussions:list<array<string,mixed>>}
     */
    public function pendingApprovals(int $limit): array;

    /**
     * Content hidden in [$fromUtc, $toUtc) (hidden_at in range). Hard-deleted rows are gone.
     *
     * @return array{available:bool,hidden_posts:int,hidden_discussions:int,items:list<array<string,mixed>>}
     */
    public function hiddenContentBetween(string $fromUtc, string $toUtc, int $limit): array;

    /**
     * AI compliance review log statistics for [$fromUtc, $toUtc).
     *
     * @return array{available:bool,summary:array<string,int>,called:int,recent_rejected:list<array<string,mixed>>,recent_errors:list<array<string,mixed>>}
     */
    public function aiReviewBetween(string $fromUtc, string $toUtc, int $limit): array;

    // ———————————————————————— conversion helper ————————————————————————

    /**
     * A non-hidden discussion for "转为愿望" (with first-post content for the description suggestion).
     *
     * @return array{id:int,title:string,user_id:?int,author_name:string,content:string,created_at:string}|null
     */
    public function findDiscussion(int $id): ?array;
}
