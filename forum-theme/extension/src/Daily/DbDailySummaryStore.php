<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Daily;

use Flarum\User\User;
use Illuminate\Database\ConnectionInterface;

/**
 * W738 — production read-only store for the admin "每日汇总" tab.
 *
 * Uses Flarum's PostgreSQL connection through Illuminate's query builder (no
 * writes). Table names are written without Flarum's configured prefix; the
 * connection applies it. Optional extension tables/columns (tags, sticky,
 * flags, approval) are probed lazily via information_schema so the summary
 * degrades to "available: false" instead of failing when an extension is off.
 *
 * Time comparisons are UTC strings against Flarum's naive UTC timestamp columns.
 * Indexes relied upon: posts(type, created_at), flags(created_at),
 * forum_ai_review_log(created_at, result+created_at), discussions(created_at).
 */
final class DbDailySummaryStore implements DailySummaryStore
{
    /** @var array<string, bool> */
    private array $caps = [];

    public function __construct(private readonly ConnectionInterface $db)
    {
    }

    // ————————————————————————————————
    // Schema capability probes
    // ————————————————————————————————

    private function tableExists(string $table): bool
    {
        $key = 'table:'.$table;
        if (! array_key_exists($key, $this->caps)) {
            $prefixed = $this->db->getTablePrefix().$table;
            $row = $this->db->selectOne(
                'select count(*) as c from information_schema.tables where table_schema = any(current_schemas(false)) and table_name = ?',
                [$prefixed]
            );
            $this->caps[$key] = ((int) ($row->c ?? 0)) > 0;
        }

        return $this->caps[$key];
    }

    private function columnExists(string $table, string $column): bool
    {
        $key = 'column:'.$table.'.'.$column;
        if (! array_key_exists($key, $this->caps)) {
            $prefixed = $this->db->getTablePrefix().$table;
            $row = $this->db->selectOne(
                'select count(*) as c from information_schema.columns where table_schema = any(current_schemas(false)) and table_name = ? and column_name = ?',
                [$prefixed, $column]
            );
            $this->caps[$key] = ((int) ($row->c ?? 0)) > 0;
        }

        return $this->caps[$key];
    }

    private function hasTags(): bool
    {
        return $this->tableExists('tags') && $this->tableExists('discussion_tag');
    }

    private function toBool(mixed $value): bool
    {
        if (is_bool($value)) {
            return $value;
        }
        if (is_string($value)) {
            return in_array(strtolower($value), ['1', 't', 'true', 'y', 'yes'], true);
        }

        return (bool) $value;
    }

    /**
     * @param array<int, int|string|null> $ids
     * @return array<int, string> id => display name (fallback username)
     */
    private function namesFor(array $ids): array
    {
        $ids = array_values(array_unique(array_filter(array_map('intval', $ids), static fn (int $id): bool => $id > 0)));
        if ($ids === []) {
            return [];
        }
        $out = [];
        foreach (User::query()->whereIn('id', $ids)->get() as $user) {
            /** @var User $user */
            $out[(int) $user->id] = (string) ($user->display_name ?: $user->username);
        }

        return $out;
    }

    /** @param array<int, string> $names */
    private function authorName(?int $userId, array $names): string
    {
        if ($userId === null || $userId <= 0) {
            return '已删除用户';
        }

        return $names[$userId] ?? ('用户 #'.$userId);
    }

    // ————————————————————————————————
    // New content in [from, to)
    // ————————————————————————————————

    public function discussionsCreatedBetween(string $fromUtc, string $toUtc, int $limit): array
    {
        $sticky = $this->columnExists('discussions', 'is_sticky') ? 'd.is_sticky as is_sticky' : 'false as is_sticky';
        $rows = $this->db->table('discussions as d')
            ->leftJoin('posts as fp', 'fp.id', '=', 'd.first_post_id')
            ->whereNull('d.hidden_at')
            ->where('d.created_at', '>=', $fromUtc)
            ->where('d.created_at', '<', $toUtc)
            ->orderByDesc('d.created_at')
            ->orderByDesc('d.id')
            ->limit($limit)
            ->get([
                'd.id as id', 'd.title as title', 'd.user_id as user_id', 'd.comment_count as comment_count',
                'd.created_at as created_at', 'd.is_private as is_private', $sticky, 'fp.content as content',
            ])->all();

        $userIds = [];
        $discIds = [];
        foreach ($rows as $row) {
            $userIds[] = $row->user_id;
            $discIds[] = (int) $row->id;
        }
        $names = $this->namesFor($userIds);
        $tagMap = $this->tagsForDiscussions($discIds);

        $out = [];
        foreach ($rows as $row) {
            $userId = $row->user_id !== null ? (int) $row->user_id : null;
            $id = (int) $row->id;
            $out[] = [
                'id' => $id,
                'title' => (string) $row->title,
                'user_id' => $userId,
                'author_name' => $this->authorName($userId, $names),
                'comment_count' => max(1, (int) $row->comment_count),
                'created_at' => DailyRules::normalizeUtc($row->created_at) ?? '',
                'is_sticky' => $this->toBool($row->is_sticky ?? false),
                'is_private' => $this->toBool($row->is_private ?? false),
                'tags' => $tagMap[$id] ?? [],
                'content' => (string) ($row->content ?? ''),
            ];
        }

        return $out;
    }

    public function countDiscussionsCreatedBetween(string $fromUtc, string $toUtc): int
    {
        return (int) $this->db->table('discussions')
            ->whereNull('hidden_at')
            ->where('created_at', '>=', $fromUtc)
            ->where('created_at', '<', $toUtc)
            ->count();
    }

    public function postsCreatedBetween(string $fromUtc, string $toUtc, bool $repliesOnly, int $limit): array
    {
        $query = $this->db->table('posts as p')
            ->join('discussions as d', 'd.id', '=', 'p.discussion_id')
            ->whereNull('p.hidden_at')
            ->whereNull('d.hidden_at')
            ->where('p.type', 'comment')
            ->where('p.created_at', '>=', $fromUtc)
            ->where('p.created_at', '<', $toUtc);
        if ($repliesOnly) {
            $query->where('p.number', '>', 1);
        }
        $rows = $query->orderByDesc('p.created_at')
            ->orderByDesc('p.id')
            ->limit($limit)
            ->get([
                'p.id as id', 'p.discussion_id as discussion_id', 'd.title as discussion_title',
                'p.number as number', 'p.user_id as user_id', 'p.content as content', 'p.created_at as created_at',
            ])->all();

        $names = $this->namesFor(array_map(static fn ($r) => $r->user_id, $rows));
        $out = [];
        foreach ($rows as $row) {
            $userId = $row->user_id !== null ? (int) $row->user_id : null;
            $out[] = [
                'id' => (int) $row->id,
                'discussion_id' => (int) $row->discussion_id,
                'discussion_title' => (string) $row->discussion_title,
                'number' => $row->number !== null ? (int) $row->number : null,
                'user_id' => $userId,
                'author_name' => $this->authorName($userId, $names),
                'content' => (string) ($row->content ?? ''),
                'created_at' => DailyRules::normalizeUtc($row->created_at) ?? '',
            ];
        }

        return $out;
    }

    public function countPostsCreatedBetween(string $fromUtc, string $toUtc, bool $repliesOnly): int
    {
        $query = $this->db->table('posts as p')
            ->join('discussions as d', 'd.id', '=', 'p.discussion_id')
            ->whereNull('p.hidden_at')
            ->whereNull('d.hidden_at')
            ->where('p.type', 'comment')
            ->where('p.created_at', '>=', $fromUtc)
            ->where('p.created_at', '<', $toUtc);
        if ($repliesOnly) {
            $query->where('p.number', '>', 1);
        }

        return (int) $query->count();
    }

    public function countUsersJoinedBetween(string $fromUtc, string $toUtc): int
    {
        return (int) $this->db->table('users')
            ->where('joined_at', '>=', $fromUtc)
            ->where('joined_at', '<', $toUtc)
            ->count();
    }

    public function countActiveAuthorsBetween(string $fromUtc, string $toUtc): int
    {
        $disc = $this->db->table('discussions')
            ->whereNull('hidden_at')
            ->where('created_at', '>=', $fromUtc)
            ->where('created_at', '<', $toUtc)
            ->whereNotNull('user_id')
            ->distinct()
            ->pluck('user_id')
            ->all();
        $posts = $this->db->table('posts')
            ->whereNull('hidden_at')
            ->where('type', 'comment')
            ->where('created_at', '>=', $fromUtc)
            ->where('created_at', '<', $toUtc)
            ->whereNotNull('user_id')
            ->distinct()
            ->pluck('user_id')
            ->all();

        $ids = [];
        foreach (array_merge($disc, $posts) as $id) {
            $id = (int) $id;
            if ($id > 0) {
                $ids[$id] = true;
            }
        }

        return count($ids);
    }

    // ————————————————————————————————
    // Tags
    // ————————————————————————————————

    public function allTags(): array
    {
        if (! $this->hasTags()) {
            return [];
        }
        $rows = $this->db->table('tags')
            ->orderBy('position')
            ->orderBy('id')
            ->get(['id as id', 'name as name', 'slug as slug'])
            ->all();
        $out = [];
        foreach ($rows as $row) {
            $out[] = ['id' => (int) $row->id, 'name' => (string) $row->name, 'slug' => (string) $row->slug];
        }

        return $out;
    }

    public function tagCountsBetween(string $fromUtc, string $toUtc): array
    {
        if (! $this->hasTags()) {
            return [];
        }
        $disc = $this->db->table('discussion_tag as dt')
            ->join('discussions as d', 'd.id', '=', 'dt.discussion_id')
            ->whereNull('d.hidden_at')
            ->where('d.created_at', '>=', $fromUtc)
            ->where('d.created_at', '<', $toUtc)
            ->groupBy('dt.tag_id')
            ->selectRaw('dt.tag_id as tag_id, count(*) as total')
            ->get();
        $replies = $this->db->table('posts as p')
            ->join('discussions as d', 'd.id', '=', 'p.discussion_id')
            ->join('discussion_tag as dt', 'dt.discussion_id', '=', 'd.id')
            ->whereNull('p.hidden_at')
            ->whereNull('d.hidden_at')
            ->where('p.type', 'comment')
            ->where('p.number', '>', 1)
            ->where('p.created_at', '>=', $fromUtc)
            ->where('p.created_at', '<', $toUtc)
            ->groupBy('dt.tag_id')
            ->selectRaw('dt.tag_id as tag_id, count(*) as total')
            ->get();

        $out = [];
        foreach ($disc as $row) {
            $id = (int) $row->tag_id;
            $out[$id] = $out[$id] ?? ['new_discussions' => 0, 'new_replies' => 0];
            $out[$id]['new_discussions'] = (int) $row->total;
        }
        foreach ($replies as $row) {
            $id = (int) $row->tag_id;
            $out[$id] = $out[$id] ?? ['new_discussions' => 0, 'new_replies' => 0];
            $out[$id]['new_replies'] = (int) $row->total;
        }

        return $out;
    }

    /** @param int[] $discussionIds @return array<int, list<string>> */
    private function tagsForDiscussions(array $discussionIds): array
    {
        $discussionIds = array_values(array_unique(array_filter(array_map('intval', $discussionIds), static fn (int $id): bool => $id > 0)));
        if ($discussionIds === [] || ! $this->hasTags()) {
            return [];
        }
        $rows = $this->db->table('discussion_tag as dt')
            ->join('tags as t', 't.id', '=', 'dt.tag_id')
            ->whereIn('dt.discussion_id', $discussionIds)
            ->orderBy('t.position')
            ->orderBy('t.id')
            ->get(['dt.discussion_id as discussion_id', 't.name as name'])
            ->all();
        $out = [];
        foreach ($rows as $row) {
            $out[(int) $row->discussion_id][] = (string) $row->name;
        }

        return $out;
    }

    // ————————————————————————————————
    // Needs attention
    // ————————————————————————————————

    public function zeroReplyDiscussions(int $limit): array
    {
        $sticky = $this->columnExists('discussions', 'is_sticky') ? 'd.is_sticky as is_sticky' : 'false as is_sticky';
        $rows = $this->db->table('discussions as d')
            ->whereNull('d.hidden_at')
            ->where('d.comment_count', '<=', 1)
            ->orderBy('d.created_at')
            ->orderBy('d.id')
            ->limit($limit)
            ->get([
                'd.id as id', 'd.title as title', 'd.user_id as user_id', 'd.comment_count as comment_count',
                'd.created_at as created_at', 'd.is_private as is_private', $sticky,
            ])->all();

        $names = $this->namesFor(array_map(static fn ($r) => $r->user_id, $rows));
        $tagMap = $this->tagsForDiscussions(array_map(static fn ($r) => (int) $r->id, $rows));
        $out = [];
        foreach ($rows as $row) {
            $userId = $row->user_id !== null ? (int) $row->user_id : null;
            $id = (int) $row->id;
            $out[] = [
                'id' => $id,
                'title' => (string) $row->title,
                'user_id' => $userId,
                'author_name' => $this->authorName($userId, $names),
                'comment_count' => max(1, (int) $row->comment_count),
                'created_at' => DailyRules::normalizeUtc($row->created_at) ?? '',
                'is_sticky' => $this->toBool($row->is_sticky ?? false),
                'is_private' => $this->toBool($row->is_private ?? false),
                'tags' => $tagMap[$id] ?? [],
            ];
        }

        return $out;
    }

    public function openFlags(int $limit): array
    {
        if (! $this->tableExists('flags')) {
            return ['available' => false, 'count' => 0, 'items' => []];
        }
        $count = (int) $this->db->table('flags')->count();
        $rows = $this->db->table('flags as f')
            ->leftJoin('posts as p', 'p.id', '=', 'f.post_id')
            ->leftJoin('discussions as d', 'd.id', '=', 'p.discussion_id')
            ->orderByDesc('f.created_at')
            ->orderByDesc('f.id')
            ->limit($limit)
            ->get([
                'f.id as id', 'f.post_id as post_id', 'f.type as type', 'f.reason as reason',
                'f.reason_detail as reason_detail', 'f.user_id as user_id', 'f.created_at as created_at',
                'p.discussion_id as discussion_id', 'p.number as post_number', 'd.title as discussion_title',
            ])->all();

        $names = $this->namesFor(array_map(static fn ($r) => $r->user_id, $rows));
        $items = [];
        foreach ($rows as $row) {
            $userId = $row->user_id !== null ? (int) $row->user_id : null;
            $items[] = [
                'id' => (int) $row->id,
                'post_id' => (int) $row->post_id,
                'discussion_id' => $row->discussion_id !== null ? (int) $row->discussion_id : null,
                'discussion_title' => (string) ($row->discussion_title ?? ''),
                'post_number' => $row->post_number !== null ? (int) $row->post_number : null,
                'type' => (string) $row->type,
                'reason' => $row->reason !== null ? (string) $row->reason : null,
                'reason_detail' => $row->reason_detail !== null ? (string) $row->reason_detail : null,
                'flagger_name' => $this->authorName($userId, $names),
                'created_at' => DailyRules::normalizeUtc($row->created_at) ?? '',
            ];
        }

        return ['available' => true, 'count' => $count, 'items' => $items];
    }

    public function pendingApprovals(int $limit): array
    {
        if (! $this->columnExists('posts', 'is_approved')) {
            return ['available' => false, 'posts_count' => 0, 'discussions_count' => 0, 'posts' => [], 'discussions' => []];
        }
        $postsCount = (int) $this->db->table('posts')
            ->where('is_approved', false)
            ->whereNull('hidden_at')
            ->count();
        $postRows = $this->db->table('posts as p')
            ->join('discussions as d', 'd.id', '=', 'p.discussion_id')
            ->where('p.is_approved', false)
            ->whereNull('p.hidden_at')
            ->orderByDesc('p.created_at')
            ->orderByDesc('p.id')
            ->limit($limit)
            ->get([
                'p.id as id', 'p.discussion_id as discussion_id', 'd.title as discussion_title',
                'p.number as number', 'p.user_id as user_id', 'p.content as content', 'p.created_at as created_at',
            ])->all();

        $names = $this->namesFor(array_map(static fn ($r) => $r->user_id, $postRows));
        $posts = [];
        foreach ($postRows as $row) {
            $userId = $row->user_id !== null ? (int) $row->user_id : null;
            $posts[] = [
                'id' => (int) $row->id,
                'discussion_id' => (int) $row->discussion_id,
                'discussion_title' => (string) $row->discussion_title,
                'number' => $row->number !== null ? (int) $row->number : null,
                'user_id' => $userId,
                'author_name' => $this->authorName($userId, $names),
                'content' => (string) ($row->content ?? ''),
                'created_at' => DailyRules::normalizeUtc($row->created_at) ?? '',
            ];
        }

        $discussionsCount = 0;
        $discussions = [];
        if ($this->columnExists('discussions', 'is_approved')) {
            $discussionsCount = (int) $this->db->table('discussions')
                ->where('is_approved', false)
                ->whereNull('hidden_at')
                ->count();
            $discRows = $this->db->table('discussions')
                ->where('is_approved', false)
                ->whereNull('hidden_at')
                ->orderByDesc('created_at')
                ->orderByDesc('id')
                ->limit($limit)
                ->get(['id as id', 'title as title', 'user_id as user_id', 'created_at as created_at'])->all();
            $discNames = $this->namesFor(array_map(static fn ($r) => $r->user_id, $discRows));
            foreach ($discRows as $row) {
                $userId = $row->user_id !== null ? (int) $row->user_id : null;
                $discussions[] = [
                    'id' => (int) $row->id,
                    'title' => (string) $row->title,
                    'user_id' => $userId,
                    'author_name' => $this->authorName($userId, $discNames),
                    'created_at' => DailyRules::normalizeUtc($row->created_at) ?? '',
                ];
            }
        }

        return [
            'available' => true,
            'posts_count' => $postsCount,
            'discussions_count' => $discussionsCount,
            'posts' => $posts,
            'discussions' => $discussions,
        ];
    }

    public function hiddenContentBetween(string $fromUtc, string $toUtc, int $limit): array
    {
        $hiddenPosts = (int) $this->db->table('posts as p')
            ->join('discussions as d', 'd.id', '=', 'p.discussion_id')
            ->where('p.type', 'comment')
            ->whereNotNull('p.hidden_at')
            ->where('p.hidden_at', '>=', $fromUtc)
            ->where('p.hidden_at', '<', $toUtc)
            ->count();
        $hiddenDiscussions = (int) $this->db->table('discussions')
            ->whereNotNull('hidden_at')
            ->where('hidden_at', '>=', $fromUtc)
            ->where('hidden_at', '<', $toUtc)
            ->count();

        $postRows = $this->db->table('posts as p')
            ->join('discussions as d', 'd.id', '=', 'p.discussion_id')
            ->where('p.type', 'comment')
            ->whereNotNull('p.hidden_at')
            ->where('p.hidden_at', '>=', $fromUtc)
            ->where('p.hidden_at', '<', $toUtc)
            ->orderByDesc('p.hidden_at')
            ->limit($limit)
            ->get([
                'p.id as id', 'p.discussion_id as discussion_id', 'p.content as content',
                'p.hidden_at as hidden_at', 'p.hidden_user_id as hidden_user_id', 'd.title as title',
            ])->all();
        $discRows = $this->db->table('discussions')
            ->whereNotNull('hidden_at')
            ->where('hidden_at', '>=', $fromUtc)
            ->where('hidden_at', '<', $toUtc)
            ->orderByDesc('hidden_at')
            ->limit($limit)
            ->get(['id as id', 'title as title', 'hidden_at as hidden_at', 'hidden_user_id as hidden_user_id'])->all();

        $userIds = [];
        foreach ($postRows as $r) {
            $userIds[] = $r->hidden_user_id;
        }
        foreach ($discRows as $r) {
            $userIds[] = $r->hidden_user_id;
        }
        $names = $this->namesFor($userIds);

        $items = [];
        foreach ($postRows as $row) {
            $by = $row->hidden_user_id !== null ? (int) $row->hidden_user_id : null;
            $items[] = [
                'kind' => 'post',
                'id' => (int) $row->id,
                'discussion_id' => (int) $row->discussion_id,
                'title' => (string) $row->title,
                'excerpt' => (string) ($row->content ?? ''),
                'hidden_at' => DailyRules::normalizeUtc($row->hidden_at) ?? '',
                'hidden_by_name' => $this->authorName($by, $names),
            ];
        }
        foreach ($discRows as $row) {
            $by = $row->hidden_user_id !== null ? (int) $row->hidden_user_id : null;
            $items[] = [
                'kind' => 'discussion',
                'id' => (int) $row->id,
                'discussion_id' => null,
                'title' => (string) $row->title,
                'excerpt' => '',
                'hidden_at' => DailyRules::normalizeUtc($row->hidden_at) ?? '',
                'hidden_by_name' => $this->authorName($by, $names),
            ];
        }
        usort($items, static fn (array $a, array $b): int => [$b['hidden_at'], $b['id']] <=> [$a['hidden_at'], $a['id']]);
        $items = array_slice($items, 0, $limit);

        return [
            'available' => true,
            'hidden_posts' => $hiddenPosts,
            'hidden_discussions' => $hiddenDiscussions,
            'items' => $items,
        ];
    }

    public function aiReviewBetween(string $fromUtc, string $toUtc, int $limit): array
    {
        if (! $this->tableExists('forum_ai_review_log')) {
            return ['available' => false, 'summary' => [], 'called' => 0, 'recent_rejected' => [], 'recent_errors' => []];
        }
        $summaryRows = $this->db->table('forum_ai_review_log')
            ->where('created_at', '>=', $fromUtc)
            ->where('created_at', '<', $toUtc)
            ->groupBy('result')
            ->selectRaw('result, count(*) as total')
            ->get();
        $summary = [];
        foreach ($summaryRows as $row) {
            $summary[(string) $row->result] = (int) $row->total;
        }
        $called = (int) $this->db->table('forum_ai_review_log')
            ->where('called', true)
            ->where('created_at', '>=', $fromUtc)
            ->where('created_at', '<', $toUtc)
            ->count();
        $rejectedRows = $this->db->table('forum_ai_review_log')
            ->where('result', 'rejected')
            ->where('created_at', '>=', $fromUtc)
            ->where('created_at', '<', $toUtc)
            ->orderByDesc('id')
            ->limit($limit)
            ->get([
                'id as id', 'user_id as user_id', 'username as username', 'discussion_id as discussion_id',
                'kind as kind', 'title as title', 'excerpt as excerpt', 'result as result',
                'category as category', 'reason as reason', 'error as error', 'created_at as created_at',
            ])->all();
        $errorRows = $this->db->table('forum_ai_review_log')
            ->whereIn('result', ['error', 'limit', 'unconfigured'])
            ->where('created_at', '>=', $fromUtc)
            ->where('created_at', '<', $toUtc)
            ->orderByDesc('id')
            ->limit($limit)
            ->get([
                'id as id', 'user_id as user_id', 'username as username', 'discussion_id as discussion_id',
                'kind as kind', 'title as title', 'excerpt as excerpt', 'result as result',
                'category as category', 'reason as reason', 'error as error', 'created_at as created_at',
            ])->all();

        return [
            'available' => true,
            'summary' => $summary,
            'called' => $called,
            'recent_rejected' => array_map(fn ($r): array => $this->aiRow($r), $rejectedRows),
            'recent_errors' => array_map(fn ($r): array => $this->aiRow($r), $errorRows),
        ];
    }

    /** @return array<string, mixed> */
    private function aiRow(object $row): array
    {
        return [
            'id' => (int) $row->id,
            'user_id' => $row->user_id !== null ? (int) $row->user_id : null,
            'username' => (string) ($row->username ?? ''),
            'discussion_id' => $row->discussion_id !== null ? (int) $row->discussion_id : null,
            'kind' => (string) ($row->kind ?? ''),
            'title' => (string) ($row->title ?? ''),
            'excerpt' => (string) ($row->excerpt ?? ''),
            'result' => (string) ($row->result ?? ''),
            'category' => $row->category !== null ? (string) $row->category : null,
            'reason' => $row->reason !== null ? (string) $row->reason : null,
            'error' => $row->error !== null ? (string) $row->error : null,
            'created_at' => DailyRules::normalizeUtc($row->created_at) ?? '',
        ];
    }

    public function findDiscussion(int $id): ?array
    {
        if ($id <= 0) {
            return null;
        }
        $row = $this->db->table('discussions as d')
            ->leftJoin('posts as fp', 'fp.id', '=', 'd.first_post_id')
            ->where('d.id', $id)
            ->whereNull('d.hidden_at')
            ->first(['d.id as id', 'd.title as title', 'd.user_id as user_id', 'd.created_at as created_at', 'fp.content as content']);
        if ($row === null) {
            return null;
        }
        $userId = $row->user_id !== null ? (int) $row->user_id : null;
        $names = $this->namesFor([$userId]);

        return [
            'id' => (int) $row->id,
            'title' => (string) $row->title,
            'user_id' => $userId,
            'author_name' => $this->authorName($userId, $names),
            'content' => (string) ($row->content ?? ''),
            'created_at' => DailyRules::normalizeUtc($row->created_at) ?? '',
        ];
    }
}
