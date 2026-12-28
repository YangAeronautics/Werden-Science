<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Wishes;

/**
 * Persistence boundary for the wishes / progress feature.
 *
 * Production uses DbWishStore (Flarum's PostgreSQL connection via Illuminate's
 * query builder). Tests use an in-memory implementation so the business rules
 * in WishService can be exercised without booting Flarum or a database.
 *
 * Rows are plain associative arrays using snake_case column names. Timestamps
 * are UTC strings in `Y-m-d H:i:s` format.
 */
interface WishStore
{
    /**
     * Run $callback atomically; return its return value.
     *
     * @template T
     * @param callable(): T $callback
     * @return T
     */
    public function transaction(callable $callback);

    /** Serialize wish submissions of one user (daily-limit race guard). */
    public function lockUser(int $userId): void;

    // —— wishes ————————————————————————————————————————————

    /** @return array<int, array<string, mixed>> all wish rows ordered by id */
    public function allWishes(): array;

    /** @return array<string, mixed>|null */
    public function findWish(int $id): ?array;

    /** @param array<string, mixed> $row */
    public function insertWish(array $row): int;

    /** @param array<string, mixed> $fields */
    public function updateWish(int $id, array $fields): void;

    /** Count wishes of $userId whose created_at is in [$fromUtc, $toUtc). */
    public function countWishesCreatedBetween(int $userId, string $fromUtc, string $toUtc): int;

    // —— votes ————————————————————————————————————————————

    /** @return array<int, int> wish_id => vote count */
    public function voteCounts(): array;

    /** @return int[] wish ids the user has voted on */
    public function votedWishIds(int $userId): array;

    /** Idempotent: one vote per (wish, user). */
    public function addVote(int $wishId, int $userId): void;

    /** Idempotent: removes the vote if present. */
    public function removeVote(int $wishId, int $userId): void;

    // —— progress items ————————————————————————————————————

    /** @return array<int, array<string, mixed>> ordered by position then id */
    public function allProgress(): array;

    /** @return array<string, mixed>|null */
    public function findProgress(int $id): ?array;

    /** @param array<string, mixed> $row */
    public function insertProgress(array $row): int;

    /** @param array<string, mixed> $fields */
    public function updateProgress(int $id, array $fields): void;

    /** @param int[] $ids */
    public function deleteProgressIds(array $ids): void;

    /** Highest position among progress items with the given parent (null = top level); 0 if none. */
    public function maxProgressPosition(?int $parentId): int;

    // —— users ————————————————————————————————————————————

    /**
     * @param int[] $ids
     * @return array<int, array{name: string, avatar: ?string}>
     */
    public function usersById(array $ids): array;
}
