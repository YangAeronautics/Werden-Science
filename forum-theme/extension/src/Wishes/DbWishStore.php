<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Wishes;

use Flarum\User\User;
use Illuminate\Database\ConnectionInterface;

/**
 * Production store: Flarum's PostgreSQL connection through Illuminate's query builder.
 *
 * Table names are written without Flarum's configured table prefix; the
 * connection applies the prefix for both queries and schema migrations.
 * No raw SQL other than aggregate/order helpers is embedded here.
 */
final class DbWishStore implements WishStore
{
    public function __construct(private readonly ConnectionInterface $db)
    {
    }

    public function transaction(callable $callback)
    {
        return $this->db->transaction($callback);
    }

    public function lockUser(int $userId): void
    {
        // Row-level lock inside the submission transaction serializes the
        // "at most 3 per user per day" check for concurrent requests.
        $this->db->table('users')->where('id', $userId)->lockForUpdate()->first();
    }

    public function allWishes(): array
    {
        return array_map(
            static fn ($row): array => (array) $row,
            $this->db->table('forum_wishes')->orderBy('id')->get()->all()
        );
    }

    public function findWish(int $id): ?array
    {
        $row = $this->db->table('forum_wishes')->where('id', $id)->first();

        return $row ? (array) $row : null;
    }

    public function insertWish(array $row): int
    {
        return (int) $this->db->table('forum_wishes')->insertGetId($row);
    }

    public function updateWish(int $id, array $fields): void
    {
        if ($fields === []) {
            return;
        }

        $this->db->table('forum_wishes')->where('id', $id)->update($fields);
    }

    public function countWishesCreatedBetween(int $userId, string $fromUtc, string $toUtc): int
    {
        return (int) $this->db->table('forum_wishes')
            ->where('user_id', $userId)
            ->where('created_at', '>=', $fromUtc)
            ->where('created_at', '<', $toUtc)
            ->count();
    }

    public function voteCounts(): array
    {
        $rows = $this->db->table('forum_wish_votes')
            ->selectRaw('wish_id, COUNT(*) AS aggregate')
            ->groupBy('wish_id')
            ->get();

        $counts = [];
        foreach ($rows as $row) {
            $counts[(int) $row->wish_id] = (int) $row->aggregate;
        }

        return $counts;
    }

    public function votedWishIds(int $userId): array
    {
        return $this->db->table('forum_wish_votes')
            ->where('user_id', $userId)
            ->pluck('wish_id')
            ->map(static fn ($id): int => (int) $id)
            ->all();
    }

    public function addVote(int $wishId, int $userId): void
    {
        $this->db->table('forum_wish_votes')->insertOrIgnore([
            'wish_id' => $wishId,
            'user_id' => $userId,
            'created_at' => WishRules::nowUtc(),
        ]);
    }

    public function removeVote(int $wishId, int $userId): void
    {
        $this->db->table('forum_wish_votes')
            ->where('wish_id', $wishId)
            ->where('user_id', $userId)
            ->delete();
    }

    public function allProgress(): array
    {
        return array_map(
            static fn ($row): array => (array) $row,
            $this->db->table('forum_progress_items')->orderBy('position')->orderBy('id')->get()->all()
        );
    }

    public function findProgress(int $id): ?array
    {
        $row = $this->db->table('forum_progress_items')->where('id', $id)->first();

        return $row ? (array) $row : null;
    }

    public function insertProgress(array $row): int
    {
        // created_at / updated_at are stored as nullable datetime; keeping the
        // same column list for every insert keeps the in-memory store aligned.
        return (int) $this->db->table('forum_progress_items')->insertGetId($row);
    }

    public function updateProgress(int $id, array $fields): void
    {
        if ($fields === []) {
            return;
        }

        $this->db->table('forum_progress_items')->where('id', $id)->update($fields);
    }

    public function deleteProgressIds(array $ids): void
    {
        $ids = array_values(array_unique(array_map('intval', $ids)));
        if ($ids === []) {
            return;
        }

        $this->db->table('forum_progress_items')->whereIn('id', $ids)->delete();
    }

    public function maxProgressPosition(?int $parentId): int
    {
        $query = $this->db->table('forum_progress_items');
        if ($parentId === null) {
            $query->whereNull('parent_id');
        } else {
            $query->where('parent_id', $parentId);
        }

        $max = $query->max('position');

        return $max === null ? 0 : (int) $max;
    }

    public function usersById(array $ids): array
    {
        $ids = array_values(array_unique(array_filter(array_map('intval', $ids), static fn (int $id): bool => $id > 0)));
        if ($ids === []) {
            return [];
        }

        $users = User::query()->whereIn('id', $ids)->get();
        $out = [];
        foreach ($users as $user) {
            /** @var User $user */
            $avatar = $user->avatar_url;
            $out[(int) $user->id] = [
                'name' => (string) ($user->display_name ?: $user->username),
                'avatar' => is_string($avatar) && $avatar !== '' ? $avatar : null,
            ];
        }

        return $out;
    }
}
