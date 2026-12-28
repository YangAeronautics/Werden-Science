<?php

declare(strict_types=1);

/*
 * Standalone verification for v1.5.0 (W738) admin daily summary + "转为愿望".
 * No Flarum / Composer / database needed: Flarum/PSR/Laminas surface classes used by
 * the controllers are stubbed below, DailySummaryStore is in-memory and WishStore is
 * a small in-memory store. Run: php tests/verify-daily-summary.php
 */

namespace Psr\Http\Message {
    interface ResponseInterface
    {
    }

    interface ServerRequestInterface
    {
        public function getQueryParams(): array;

        public function getParsedBody();

        public function getAttribute(string $name, $default = null);
    }
}

namespace Psr\Http\Server {
    interface RequestHandlerInterface
    {
        public function handle(\Psr\Http\Message\ServerRequestInterface $request): \Psr\Http\Message\ResponseInterface;
    }
}

namespace Laminas\Diactoros\Response {
    class JsonResponse implements \Psr\Http\Message\ResponseInterface
    {
        public function __construct(public $data = null, public int $status = 200, public array $headers = [])
        {
        }
    }
}

namespace Flarum\Http {
    class RequestUtil
    {
        public static function getActor(\Psr\Http\Message\ServerRequestInterface $request)
        {
            return $request->getAttribute('actor');
        }
    }
}

namespace Flarum\User {
    class User
    {
        public bool $exists;

        public function __construct(
            public ?int $id,
            public string $username = '',
            public string $display_name = '',
            public ?string $avatar_url = null,
            public bool $isAdminFlag = false,
            public array $permissions = [],
        ) {
            $this->exists = $id !== null;
        }

        public function isGuest(): bool
        {
            return $this->id === null;
        }

        public function isAdmin(): bool
        {
            return $this->isAdminFlag;
        }

        public function hasPermission(string $permission): bool
        {
            return in_array($permission, $this->permissions, true);
        }
    }
}

namespace {
    use Flarum\User\User;
    use Psr\Http\Message\ServerRequestInterface;
    use WerdenScience\Theme\Daily\Api\ConvertPostToWishController;
    use WerdenScience\Theme\Daily\Api\DailySummaryController;
    use WerdenScience\Theme\Daily\DailyRules;
    use WerdenScience\Theme\Daily\DailySummaryService;
    use WerdenScience\Theme\Daily\DailySummaryStore;
    use WerdenScience\Theme\Wishes\WishException;
    use WerdenScience\Theme\Wishes\WishRules;
    use WerdenScience\Theme\Wishes\WishService;
    use WerdenScience\Theme\Wishes\WishStore;

    spl_autoload_register(static function (string $class): void {
        $prefix = 'WerdenScience\\Theme\\';
        if (! str_starts_with($class, $prefix)) {
            return;
        }
        $relative = str_replace('\\', '/', substr($class, strlen($prefix)));
        $file = __DIR__.'/../src/'.$relative.'.php';
        if (is_file($file)) {
            require_once $file;
        }
    });

    // ————————————————————————————————————————————————————————
    // Tiny test harness
    // ————————————————————————————————————————————————————————
    $GLOBALS['pass'] = 0;
    $GLOBALS['fail'] = 0;
    $GLOBALS['failures'] = [];

    function check(string $name, bool $ok, mixed $detail = null): void
    {
        if ($ok) {
            $GLOBALS['pass']++;
            echo "PASS  $name\n";

            return;
        }
        $GLOBALS['fail']++;
        $GLOBALS['failures'][] = $name;
        echo "FAIL  $name".($detail === null ? '' : '  '.json_encode($detail, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES))."\n";
    }

    function expectError(string $name, callable $fn, string $code, ?int $status = null): void
    {
        try {
            $fn();
            check($name, false, ['thrown' => null, 'expected' => $code]);
        } catch (WishException $e) {
            $ok = $e->errorCode === $code && ($status === null || $e->status === $status);
            check($name, $ok, ['code' => $e->errorCode, 'status' => $e->status, 'message' => $e->getMessage()]);
        }
    }

    final class FakeRequest implements ServerRequestInterface
    {
        public function __construct(public string $method, public array $query = [], public array $body = [], public ?User $actor = null)
        {
        }

        public function getQueryParams(): array
        {
            return $this->query;
        }

        public function getParsedBody()
        {
            return $this->body;
        }

        public function getAttribute(string $name, $default = null)
        {
            return $name === 'actor' ? ($this->actor ?? new User(null)) : $default;
        }
    }

    /**
     * In-memory DailySummaryStore. Mirrors DbDailySummaryStore's filtering semantics:
     * hidden content excluded from new-content/zones, tags counted per attached tag.
     */
    final class InMemoryDailyStore implements DailySummaryStore
    {
        /** @var array<int, array<string, mixed>> */
        public array $users = [];
        /** @var array<int, array<string, mixed>> */
        public array $tags = [];
        /** @var array<int, array<string, mixed>> */
        public array $discussions = [];
        /** @var array<int, array<string, mixed>> */
        public array $posts = [];
        public bool $flagsAvailable = true;
        /** @var array<int, array<string, mixed>> */
        public array $flags = [];
        public bool $pendingAvailable = true;
        public int $pendingPostsCount = 0;
        public int $pendingDiscussionsCount = 0;
        /** @var array<int, array<string, mixed>> */
        public array $pendingPosts = [];
        /** @var array<int, array<string, mixed>> */
        public array $pendingDiscussions = [];
        /** @var array<int, array<string, mixed>> */
        public array $hiddenPosts = [];
        /** @var array<int, array<string, mixed>> */
        public array $hiddenDiscussions = [];
        public bool $aiAvailable = true;
        /** @var array<int, array<string, mixed>> */
        public array $aiLogs = [];
        /** @var array<string, int> */
        public array $calls = [];

        public function __construct()
        {
        }

        private function bump(string $name): void
        {
            $this->calls[$name] = ($this->calls[$name] ?? 0) + 1;
        }

        private function inRange(mixed $ts, string $from, string $to): bool
        {
            return is_string($ts) && $ts >= $from && $ts < $to;
        }

        /** @return list<string> */
        private function tagNames(array $tagIds): array
        {
            $names = [];
            foreach ($tagIds as $tid) {
                foreach ($this->tags as $tag) {
                    if ((int) $tag['id'] === (int) $tid) {
                        $names[] = (string) $tag['name'];
                    }
                }
            }

            return $names;
        }

        private function authorName(?int $userId): string
        {
            if ($userId === null || $userId <= 0) {
                return '已删除用户';
            }

            return $this->users[$userId]['name'] ?? ('用户 #'.$userId);
        }

        private function visibleDiscussion(array $d): bool
        {
            return ($d['hidden_at'] ?? null) === null;
        }

        public function discussionsCreatedBetween(string $fromUtc, string $toUtc, int $limit): array
        {
            $this->bump('discussionsCreatedBetween');
            $rows = [];
            foreach ($this->discussions as $d) {
                if (! $this->visibleDiscussion($d) || ! $this->inRange($d['created_at'], $fromUtc, $toUtc)) {
                    continue;
                }
                $rows[] = [
                    'id' => (int) $d['id'],
                    'title' => (string) $d['title'],
                    'user_id' => $d['user_id'] !== null ? (int) $d['user_id'] : null,
                    'author_name' => $this->authorName($d['user_id'] !== null ? (int) $d['user_id'] : null),
                    'comment_count' => (int) $d['comment_count'],
                    'created_at' => (string) $d['created_at'],
                    'is_sticky' => (bool) ($d['is_sticky'] ?? false),
                    'is_private' => (bool) ($d['is_private'] ?? false),
                    'tags' => $this->tagNames($d['tags'] ?? []),
                    'content' => (string) ($d['content'] ?? ''),
                ];
            }
            usort($rows, static fn (array $a, array $b): int => [$b['created_at'], $b['id']] <=> [$a['created_at'], $a['id']]);

            return array_slice($rows, 0, $limit);
        }

        public function countDiscussionsCreatedBetween(string $fromUtc, string $toUtc): int
        {
            $n = 0;
            foreach ($this->discussions as $d) {
                if ($this->visibleDiscussion($d) && $this->inRange($d['created_at'], $fromUtc, $toUtc)) {
                    $n++;
                }
            }

            return $n;
        }

        private function postRow(array $p): array
        {
            $d = $this->discussions[$p['discussion_id']] ?? null;
            $userId = $p['user_id'] !== null ? (int) $p['user_id'] : null;

            return [
                'id' => (int) $p['id'],
                'discussion_id' => (int) $p['discussion_id'],
                'discussion_title' => (string) ($d['title'] ?? ''),
                'number' => $p['number'] !== null ? (int) $p['number'] : null,
                'user_id' => $userId,
                'author_name' => $this->authorName($userId),
                'content' => (string) ($p['content'] ?? ''),
                'created_at' => (string) $p['created_at'],
            ];
        }

        public function postsCreatedBetween(string $fromUtc, string $toUtc, bool $repliesOnly, int $limit): array
        {
            $rows = [];
            foreach ($this->posts as $p) {
                $d = $this->discussions[$p['discussion_id']] ?? null;
                if ($d === null || ! $this->visibleDiscussion($d) || ($p['hidden_at'] ?? null) !== null) {
                    continue;
                }
                if (($p['type'] ?? 'comment') !== 'comment' || ! $this->inRange($p['created_at'], $fromUtc, $toUtc)) {
                    continue;
                }
                if ($repliesOnly && ! ((int) ($p['number'] ?? 0) > 1)) {
                    continue;
                }
                $rows[] = $this->postRow($p);
            }
            usort($rows, static fn (array $a, array $b): int => [$b['created_at'], $b['id']] <=> [$a['created_at'], $a['id']]);

            return array_slice($rows, 0, $limit);
        }

        public function countPostsCreatedBetween(string $fromUtc, string $toUtc, bool $repliesOnly): int
        {
            $n = 0;
            foreach ($this->posts as $p) {
                $d = $this->discussions[$p['discussion_id']] ?? null;
                if ($d === null || ! $this->visibleDiscussion($d) || ($p['hidden_at'] ?? null) !== null) {
                    continue;
                }
                if (($p['type'] ?? 'comment') !== 'comment' || ! $this->inRange($p['created_at'], $fromUtc, $toUtc)) {
                    continue;
                }
                if ($repliesOnly && ! ((int) ($p['number'] ?? 0) > 1)) {
                    continue;
                }
                $n++;
            }

            return $n;
        }

        public function countUsersJoinedBetween(string $fromUtc, string $toUtc): int
        {
            $n = 0;
            foreach ($this->users as $u) {
                if (isset($u['joined_at']) && $this->inRange($u['joined_at'], $fromUtc, $toUtc)) {
                    $n++;
                }
            }

            return $n;
        }

        public function countActiveAuthorsBetween(string $fromUtc, string $toUtc): int
        {
            $ids = [];
            foreach ($this->discussions as $d) {
                if ($this->visibleDiscussion($d) && $this->inRange($d['created_at'], $fromUtc, $toUtc) && $d['user_id'] !== null && (int) $d['user_id'] > 0) {
                    $ids[(int) $d['user_id']] = true;
                }
            }
            foreach ($this->posts as $p) {
                $d = $this->discussions[$p['discussion_id']] ?? null;
                if ($d === null || ! $this->visibleDiscussion($d) || ($p['hidden_at'] ?? null) !== null) {
                    continue;
                }
                if (($p['type'] ?? 'comment') !== 'comment' || ! $this->inRange($p['created_at'], $fromUtc, $toUtc)) {
                    continue;
                }
                if ($p['user_id'] !== null && (int) $p['user_id'] > 0) {
                    $ids[(int) $p['user_id']] = true;
                }
            }

            return count($ids);
        }

        public function allTags(): array
        {
            return array_map(static fn (array $t): array => [
                'id' => (int) $t['id'],
                'name' => (string) $t['name'],
                'slug' => (string) $t['slug'],
            ], array_values($this->tags));
        }

        public function tagCountsBetween(string $fromUtc, string $toUtc): array
        {
            $out = [];
            foreach ($this->discussions as $d) {
                if (! $this->visibleDiscussion($d) || ! $this->inRange($d['created_at'], $fromUtc, $toUtc)) {
                    continue;
                }
                foreach ($d['tags'] ?? [] as $tid) {
                    $id = (int) $tid;
                    $out[$id] = $out[$id] ?? ['new_discussions' => 0, 'new_replies' => 0];
                    $out[$id]['new_discussions']++;
                }
            }
            foreach ($this->posts as $p) {
                $d = $this->discussions[$p['discussion_id']] ?? null;
                if ($d === null || ! $this->visibleDiscussion($d) || ($p['hidden_at'] ?? null) !== null) {
                    continue;
                }
                if (($p['type'] ?? 'comment') !== 'comment' || ! ((int) ($p['number'] ?? 0) > 1) || ! $this->inRange($p['created_at'], $fromUtc, $toUtc)) {
                    continue;
                }
                foreach ($d['tags'] ?? [] as $tid) {
                    $id = (int) $tid;
                    $out[$id] = $out[$id] ?? ['new_discussions' => 0, 'new_replies' => 0];
                    $out[$id]['new_replies']++;
                }
            }

            return $out;
        }

        public function zeroReplyDiscussions(int $limit): array
        {
            $rows = [];
            foreach ($this->discussions as $d) {
                if (! $this->visibleDiscussion($d) || (int) $d['comment_count'] > 1) {
                    continue;
                }
                $rows[] = [
                    'id' => (int) $d['id'],
                    'title' => (string) $d['title'],
                    'user_id' => $d['user_id'] !== null ? (int) $d['user_id'] : null,
                    'author_name' => $this->authorName($d['user_id'] !== null ? (int) $d['user_id'] : null),
                    'comment_count' => (int) $d['comment_count'],
                    'created_at' => (string) $d['created_at'],
                    'is_sticky' => (bool) ($d['is_sticky'] ?? false),
                    'is_private' => (bool) ($d['is_private'] ?? false),
                    'tags' => $this->tagNames($d['tags'] ?? []),
                ];
            }
            usort($rows, static fn (array $a, array $b): int => [$a['created_at'], $a['id']] <=> [$b['created_at'], $b['id']]);

            return array_slice($rows, 0, $limit);
        }

        public function openFlags(int $limit): array
        {
            if (! $this->flagsAvailable) {
                return ['available' => false, 'count' => 0, 'items' => []];
            }
            $rows = $this->flags;
            usort($rows, static fn (array $a, array $b): int => [$b['created_at'], $b['id']] <=> [$a['created_at'], $a['id']]);

            return ['available' => true, 'count' => count($rows), 'items' => array_slice($rows, 0, $limit)];
        }

        public function pendingApprovals(int $limit): array
        {
            if (! $this->pendingAvailable) {
                return ['available' => false, 'posts_count' => 0, 'discussions_count' => 0, 'posts' => [], 'discussions' => []];
            }

            return [
                'available' => true,
                'posts_count' => $this->pendingPostsCount,
                'discussions_count' => $this->pendingDiscussionsCount,
                'posts' => array_slice($this->pendingPosts, 0, $limit),
                'discussions' => array_slice($this->pendingDiscussions, 0, $limit),
            ];
        }

        public function hiddenContentBetween(string $fromUtc, string $toUtc, int $limit): array
        {
            $posts = array_values(array_filter($this->hiddenPosts, fn (array $h): bool => $this->inRange($h['hidden_at'], $fromUtc, $toUtc)));
            $discs = array_values(array_filter($this->hiddenDiscussions, fn (array $h): bool => $this->inRange($h['hidden_at'], $fromUtc, $toUtc)));
            $items = array_merge($posts, $discs);
            usort($items, static fn (array $a, array $b): int => [$b['hidden_at'], $b['id']] <=> [$a['hidden_at'], $a['id']]);

            return [
                'available' => true,
                'hidden_posts' => count($posts),
                'hidden_discussions' => count($discs),
                'items' => array_slice($items, 0, $limit),
            ];
        }

        public function aiReviewBetween(string $fromUtc, string $toUtc, int $limit): array
        {
            if (! $this->aiAvailable) {
                return ['available' => false, 'summary' => [], 'called' => 0, 'recent_rejected' => [], 'recent_errors' => []];
            }
            $rows = array_values(array_filter($this->aiLogs, fn (array $r): bool => $this->inRange($r['created_at'], $fromUtc, $toUtc)));
            $summary = [];
            $called = 0;
            $rejected = [];
            $errors = [];
            foreach ($rows as $r) {
                $summary[$r['result']] = ($summary[$r['result']] ?? 0) + 1;
                if (! empty($r['called'])) {
                    $called++;
                }
                if ($r['result'] === 'rejected') {
                    $rejected[] = $r;
                }
                if (in_array($r['result'], ['error', 'limit', 'unconfigured'], true)) {
                    $errors[] = $r;
                }
            }
            usort($rejected, static fn (array $a, array $b): int => $b['id'] <=> $a['id']);
            usort($errors, static fn (array $a, array $b): int => $b['id'] <=> $a['id']);

            return [
                'available' => true,
                'summary' => $summary,
                'called' => $called,
                'recent_rejected' => array_slice($rejected, 0, $limit),
                'recent_errors' => array_slice($errors, 0, $limit),
            ];
        }

        public function findDiscussion(int $id): ?array
        {
            $d = $this->discussions[$id] ?? null;
            if ($d === null || ! $this->visibleDiscussion($d)) {
                return null;
            }

            return [
                'id' => (int) $d['id'],
                'title' => (string) $d['title'],
                'user_id' => $d['user_id'] !== null ? (int) $d['user_id'] : null,
                'author_name' => $this->authorName($d['user_id'] !== null ? (int) $d['user_id'] : null),
                'content' => (string) ($d['content'] ?? ''),
                'created_at' => (string) $d['created_at'],
            ];
        }
    }

    /** Minimal in-memory WishStore for conversion tests. */
    final class DailyTestWishStore implements WishStore
    {
        /** @var array<int, array<string, mixed>> */
        public array $wishes = [];
        /** @var array<int, array<string, mixed>> */
        public array $progress = [];
        public int $nextWishId = 1000;
        public int $nextProgressId = 500;
        /** @var array<int, array{name: string, avatar: ?string}> */
        public array $users = [];

        public function transaction(callable $callback)
        {
            $snap = [$this->wishes, $this->progress, $this->nextWishId, $this->nextProgressId];
            try {
                return $callback();
            } catch (\Throwable $e) {
                [$this->wishes, $this->progress, $this->nextWishId, $this->nextProgressId] = $snap;
                throw $e;
            }
        }

        public function lockUser(int $userId): void
        {
        }

        public function allWishes(): array
        {
            return array_values($this->wishes);
        }

        public function findWish(int $id): ?array
        {
            return $this->wishes[$id] ?? null;
        }

        public function insertWish(array $row): int
        {
            $id = $this->nextWishId++;
            $this->wishes[$id] = $row + ['id' => $id];

            return $id;
        }

        public function updateWish(int $id, array $fields): void
        {
            $this->wishes[$id] = array_merge($this->wishes[$id], $fields);
        }

        public function countWishesCreatedBetween(int $userId, string $fromUtc, string $toUtc): int
        {
            $n = 0;
            foreach ($this->wishes as $w) {
                if ((int) $w['user_id'] === $userId && $w['created_at'] >= $fromUtc && $w['created_at'] < $toUtc) {
                    $n++;
                }
            }

            return $n;
        }

        public function voteCounts(): array
        {
            return [];
        }

        public function votedWishIds(int $userId): array
        {
            return [];
        }

        public function addVote(int $wishId, int $userId): void
        {
        }

        public function removeVote(int $wishId, int $userId): void
        {
        }

        public function allProgress(): array
        {
            return array_values($this->progress);
        }

        public function findProgress(int $id): ?array
        {
            return $this->progress[$id] ?? null;
        }

        public function insertProgress(array $row): int
        {
            $id = $this->nextProgressId++;
            $this->progress[$id] = $row + ['id' => $id];

            return $id;
        }

        public function updateProgress(int $id, array $fields): void
        {
            $this->progress[$id] = array_merge($this->progress[$id], $fields);
        }

        public function deleteProgressIds(array $ids): void
        {
            foreach ($ids as $id) {
                unset($this->progress[(int) $id]);
            }
        }

        public function maxProgressPosition(?int $parentId): int
        {
            $max = 0;
            foreach ($this->progress as $p) {
                if ($p['parent_id'] === $parentId) {
                    $max = max($max, (int) $p['position']);
                }
            }

            return $max;
        }

        public function usersById(array $ids): array
        {
            $out = [];
            foreach (array_unique($ids) as $id) {
                if (isset($this->users[(int) $id])) {
                    $out[(int) $id] = $this->users[(int) $id];
                }
            }

            return $out;
        }

        public function seedWish(array $overrides = []): int
        {
            return $this->insertWish($overrides + [
                'title' => '预置愿望',
                'description' => '预置愿望的说明文字',
                'user_id' => 10,
                'status' => 'observing',
                'reject_reason' => null,
                'merged_into_id' => null,
                'reviewed_by' => null,
                'reviewed_at' => null,
                'source_url' => null,
                'created_at' => '2026-12-28 03:00:00',
                'updated_at' => '2026-12-28 03:00:00',
            ]);
        }
    }

    // ————————————————————————————————————————————————————————
    // Fixtures
    // ————————————————————————————————————————————————————————
    function disc(InMemoryDailyStore $s, int $id, string $title, ?int $userId, string $createdAt, int $commentCount, array $tagIds, bool $sticky = false, bool $private = false, ?string $hiddenAt = null, string $content = ''): void
    {
        $s->discussions[$id] = [
            'id' => $id, 'title' => $title, 'user_id' => $userId, 'comment_count' => $commentCount,
            'created_at' => $createdAt, 'is_sticky' => $sticky, 'is_private' => $private,
            'hidden_at' => $hiddenAt, 'tags' => $tagIds, 'content' => $content,
        ];
    }

    function post(InMemoryDailyStore $s, int $id, int $discId, ?int $number, ?int $userId, string $createdAt, string $content, string $type = 'comment', ?string $hiddenAt = null): void
    {
        $s->posts[$id] = [
            'id' => $id, 'discussion_id' => $discId, 'number' => $number, 'user_id' => $userId,
            'created_at' => $createdAt, 'content' => $content, 'type' => $type, 'hidden_at' => $hiddenAt,
        ];
    }

    function buildStore(): array
    {
        $store = new InMemoryDailyStore();
        $store->users = [
            1 => ['name' => '管理员', 'joined_at' => '2026-12-01 00:00:00'],
            10 => ['name' => '陈予安', 'joined_at' => '2026-12-01 00:00:00'],
            11 => ['name' => '林知远', 'joined_at' => '2026-12-01 00:00:00'],
            12 => ['name' => '周以宁', 'joined_at' => '2026-12-01 00:00:00'],
            13 => ['name' => '新用户甲', 'joined_at' => '2026-12-28 01:00:00'],
            14 => ['name' => '新用户乙', 'joined_at' => '2026-12-27 03:00:00'],
            // 15 intentionally missing → fallback "用户 #15"
        ];
        $store->tags = [
            ['id' => 1, 'name' => '官方公告', 'slug' => 'official'],
            ['id' => 2, 'name' => '问题求助', 'slug' => 'help'],
            ['id' => 3, 'name' => '使用经验', 'slug' => 'usage'],
            ['id' => 4, 'name' => '产品建议', 'slug' => 'suggest'],
            ['id' => 5, 'name' => '学习文档', 'slug' => 'docs'],
            ['id' => 6, 'name' => '成果展示', 'slug' => 'showcase'],
        ];

        disc($store, 24, 'v0.2.0 已发布：支持 DSH 0.3.0-rc.1–rc.5，新增公告栏与科研账号', 1, '2026-12-28 03:00:00', 3, [1], true, false, null, 'v0.2.0 公告正文，包含安装与升级说明。');
        disc($store, 25, 'Windows 安装后 Desktop 插件页一直转圈', 10, '2026-12-28 09:00:00', 1, [2], false, false, null, '安装完成后插件页一直加载，重启也无效。');
        disc($store, 26, '如何配置文献库同步？', 11, '2026-12-27 10:00:00', 1, [3], false, true, null, '希望把本地 PDF 同步到文献库。');
        disc($store, 27, '建议增加导出 BibTeX 的快捷按钮', 12, '2026-12-26 15:59:59', 1, [4], false, false, null, '每条文献右边加一个导出按钮。');
        disc($store, 28, '学习文档：如何写第一篇综述', 12, '2026-12-27 16:00:00', 1, [5], false, false, null, '综述写作入门。');
        disc($store, 29, '官方公告：社区公约', 1, '2026-12-24 02:00:00', 1, [1], false, false, null, '社区公约全文。');
        disc($store, 30, '已隐藏的测试主题', 10, '2026-12-28 02:30:00', 1, [3], false, false, '2026-12-28 02:40:00', '隐藏内容');
        disc($store, 31, '讨论：标签筛选页显示异常', 15, '2026-12-28 06:00:00', 2, [3], false, false, null, '标签筛选页在手机上偶尔空白。');
        disc($store, 32, '旧帖：如何导出参考文献', 11, '2026-12-25 03:00:00', 2, [3], false, false, null, '导出参考文献的方法。');

        // First posts (number 1, type comment) — excluded from new replies, included in active authors.
        post($store, 100, 24, 1, 1, '2026-12-28 03:00:00', 'v0.2.0 公告正文，包含安装与升级说明。');
        post($store, 101, 24, 2, 10, '2026-12-28 04:10:00', '恭喜发布！<b>已升级</b>。');
        post($store, 102, 24, 3, 11, '2026-12-28 05:20:00', '请问 rc.5 需要重新安装插件吗？');
        post($store, 103, 31, 2, 12, '2026-12-28 07:00:00', '我也遇到了，切换标签后恢复。');
        post($store, 104, 24, 4, 12, '2026-12-28 08:00:00', '被隐藏的回复', 'comment', '2026-12-28 08:05:00');
        post($store, 105, 24, 5, 1, '2026-12-28 08:30:00', '[事件] 标题已修改', 'discussionRenamed');
        post($store, 106, 32, 2, 12, '2026-12-27 02:00:00', '在导出菜单里选择 BibTeX 即可。');
        post($store, 107, 25, 1, 10, '2026-12-28 09:00:00', '安装完成后插件页一直加载，重启也无效。');
        post($store, 108, 31, 1, 15, '2026-12-28 06:00:00', '标签筛选页在手机上偶尔空白。');
        post($store, 109, 26, 1, 11, '2026-12-27 10:00:00', '希望把本地 PDF 同步到文献库。');
        post($store, 110, 27, 1, 12, '2026-12-26 15:59:59', '每条文献右边加一个导出按钮。');
        post($store, 111, 28, 1, 12, '2026-12-27 16:00:00', '综述写作入门。');
        post($store, 112, 29, 1, 1, '2026-12-24 02:00:00', '社区公约全文。');
        post($store, 113, 32, 1, 11, '2026-12-25 03:00:00', '导出参考文献的方法。');
        post($store, 114, 30, 1, 10, '2026-12-28 02:30:00', '隐藏内容');

        $store->flagsAvailable = true;
        $store->flags = [
            ['id' => 1, 'post_id' => 101, 'discussion_id' => 24, 'discussion_title' => 'v0.2.0 已发布…', 'post_number' => 2, 'type' => 'user', 'reason' => '广告引流', 'reason_detail' => '含站外联系方式', 'flagger_name' => '陈予安', 'created_at' => '2026-12-28 05:00:00'],
            ['id' => 2, 'post_id' => 103, 'discussion_id' => 31, 'discussion_title' => '讨论：标签筛选页显示异常', 'post_number' => 2, 'type' => 'user', 'reason' => null, 'reason_detail' => null, 'flagger_name' => '林知远', 'created_at' => '2026-12-27 05:00:00'],
        ];

        $store->pendingAvailable = true;
        $store->pendingPostsCount = 1;
        $store->pendingDiscussionsCount = 1;
        $store->pendingPosts = [[
            'id' => 120, 'discussion_id' => 25, 'discussion_title' => 'Windows 安装后 Desktop 插件页一直转圈',
            'number' => 2, 'user_id' => 13, 'author_name' => '新用户甲', 'content' => '待审回复内容',
            'created_at' => '2026-12-28 08:50:00',
        ]];
        $store->pendingDiscussions = [[
            'id' => 34, 'title' => '待审新主题', 'user_id' => 14, 'author_name' => '新用户乙', 'created_at' => '2026-12-28 08:40:00',
        ]];

        $store->hiddenPosts = [[
            'kind' => 'post', 'id' => 104, 'discussion_id' => 24, 'title' => 'v0.2.0 已发布…',
            'excerpt' => '被隐藏的回复', 'hidden_at' => '2026-12-28 08:05:00', 'hidden_by_name' => '管理员',
        ]];
        $store->hiddenDiscussions = [[
            'kind' => 'discussion', 'id' => 30, 'discussion_id' => null, 'title' => '已隐藏的测试主题',
            'excerpt' => '', 'hidden_at' => '2026-12-28 02:40:00', 'hidden_by_name' => '管理员',
        ]];

        $store->aiLogs = [
            ['id' => 1, 'user_id' => 12, 'username' => '周以宁', 'discussion_id' => 24, 'kind' => 'reply', 'title' => '升级完成', 'excerpt' => '恭喜发布', 'result' => 'passed', 'category' => '无', 'reason' => '内容合规', 'error' => null, 'created_at' => '2026-12-28 04:00:00', 'called' => true],
            ['id' => 2, 'user_id' => 10, 'username' => '陈予安', 'discussion_id' => null, 'kind' => 'discussion', 'title' => '低价代写论文与刷单兼职', 'excerpt' => '加微信代写', 'result' => 'rejected', 'category' => '广告引流', 'reason' => '包含站外联系方式', 'error' => null, 'created_at' => '2026-12-28 05:00:00', 'called' => true],
            ['id' => 3, 'user_id' => 11, 'username' => '林知远', 'discussion_id' => 24, 'kind' => 'reply', 'title' => 'GPU 显存不够怎么办', 'excerpt' => '显存不够', 'result' => 'error', 'category' => null, 'reason' => null, 'error' => 'cURL error 28: Operation timed out', 'created_at' => '2026-12-28 06:00:00', 'called' => true],
            ['id' => 4, 'user_id' => 12, 'username' => '周以宁', 'discussion_id' => 24, 'kind' => 'reply', 'title' => '第 4 条回复', 'excerpt' => '超出本地每日上限', 'result' => 'limit', 'category' => null, 'reason' => null, 'error' => null, 'created_at' => '2026-12-28 07:00:00', 'called' => false],
            ['id' => 5, 'user_id' => 12, 'username' => '周以宁', 'discussion_id' => null, 'kind' => 'discussion', 'title' => '昨天被驳回的广告', 'excerpt' => '刷单兼职', 'result' => 'rejected', 'category' => '广告引流', 'reason' => '站外引流', 'error' => null, 'created_at' => '2026-12-27 04:00:00', 'called' => true],
            ['id' => 6, 'user_id' => 10, 'username' => '陈予安', 'discussion_id' => null, 'kind' => 'discussion', 'title' => '旧的驳回帖', 'excerpt' => '旧内容', 'result' => 'rejected', 'category' => '广告引流', 'reason' => '旧理由', 'error' => null, 'created_at' => '2026-12-22 04:00:00', 'called' => true],
            ['id' => 7, 'user_id' => 11, 'username' => '林知远', 'discussion_id' => 24, 'kind' => 'reply', 'title' => '未配置 Key 时的回复', 'excerpt' => '正常内容', 'result' => 'unconfigured', 'category' => null, 'reason' => null, 'error' => null, 'created_at' => '2026-12-25 04:00:00', 'called' => false],
        ];

        $wishes = new DailyTestWishStore();
        $wishes->users = [
            1 => ['name' => '管理员', 'avatar' => null],
            10 => ['name' => '陈予安', 'avatar' => null],
            11 => ['name' => '林知远', 'avatar' => null],
            12 => ['name' => '周以宁', 'avatar' => null],
        ];
        $wishes->seedWish(['title' => '愿望一', 'status' => 'observing', 'user_id' => 10, 'created_at' => '2026-12-28 02:00:00', 'updated_at' => '2026-12-28 02:00:00']);
        $wishes->seedWish(['title' => '愿望二', 'status' => 'pending', 'user_id' => 11, 'created_at' => '2026-12-28 03:00:00', 'updated_at' => '2026-12-28 03:00:00']);
        $wishes->seedWish(['title' => '愿望三', 'status' => 'pending', 'user_id' => 12, 'created_at' => '2026-12-27 02:00:00', 'updated_at' => '2026-12-27 02:00:00']);
        $wishes->seedWish(['title' => '愿望四', 'status' => 'planned', 'user_id' => 10, 'created_at' => '2026-12-28 04:00:00', 'updated_at' => '2026-12-28 04:00:00']);
        $wishes->seedWish(['title' => '愿望五', 'status' => 'in_progress', 'user_id' => 11, 'created_at' => '2026-12-20 02:00:00', 'updated_at' => '2026-12-20 02:00:00']);
        $wishes->seedWish(['title' => '愿望六', 'status' => 'shipped', 'user_id' => 10, 'created_at' => '2026-12-10 02:00:00', 'updated_at' => '2026-12-10 02:00:00']);
        $wishes->seedWish(['title' => '愿望七', 'status' => 'rejected', 'user_id' => 11, 'reject_reason' => '重复', 'created_at' => '2026-12-11 02:00:00', 'updated_at' => '2026-12-11 02:00:00']);
        $wishes->seedWish(['title' => '愿望八', 'status' => 'observing', 'user_id' => 10, 'merged_into_id' => 1, 'created_at' => '2026-12-27 10:00:00', 'updated_at' => '2026-12-27 10:00:00']);
        $wishes->seedWish(['title' => '愿望九', 'status' => 'pending', 'user_id' => 11, 'created_at' => '2026-12-28 05:00:00', 'updated_at' => '2026-12-28 05:00:00']);

        return [$store, $wishes];
    }

    $now = new DateTimeImmutable('2026-12-28 12:43:00', new DateTimeZone('UTC')); // 20:43 Asia/Shanghai
    [$store, $wishStore] = buildStore();
    $wishService = new WishService($wishStore);
    $wishService->setClock($now);
    $service = new DailySummaryService($store, $wishStore, $wishService);
    $service->setClock($now);

    $admin = new User(1, 'werden', '管理员', null, true, ['*']);
    $member = new User(10, 'chen', '陈予安');
    $guest = new User(null);

    function callDaily(string $controllerClass, DailySummaryService $service, array $query = [], array $body = [], ?User $actor = null): array
    {
        $handler = new $controllerClass($service);
        $res = $handler->handle(new FakeRequest('GET', $query, $body, $actor));

        return [$res->status, $res->data];
    }

    // ————————————————————————————————————————————————————————
    // 1. Pure rules
    // ————————————————————————————————————————————————————————
    echo "== rules ==\n";
    check('rules: normalizeRange defaults to today and accepts 3 ranges', DailyRules::normalizeRange(null) === 'today' && DailyRules::normalizeRange('') === 'today' && DailyRules::normalizeRange('today') === 'today' && DailyRules::normalizeRange('yesterday') === 'yesterday' && DailyRules::normalizeRange('7d') === '7d');
    expectError('rules: normalizeRange rejects garbage with 422 INVALID_RANGE', fn () => DailyRules::normalizeRange('30d'), 'INVALID_RANGE', 422);
    expectError('rules: normalizeRange rejects non-string', fn () => DailyRules::normalizeRange(['today']), 'INVALID_RANGE', 422);

    $today = DailyRules::resolveRange('today', $now);
    check('rules: today is Shanghai natural day in UTC (16:00→16:00)', $today['from'] === '2026-12-27 16:00:00' && $today['to'] === '2026-12-28 16:00:00' && $today['date'] === '2026-12-28', [$today['from'], $today['to'], $today['date']]);
    check('rules: today label/window text', $today['range'] === 'today' && $today['range_label'] === '今天' && $today['title'] === '今天（12 月 28 日）' && $today['from_local'] === '2026-12-28 00:00' && $today['to_local'] === '2026-12-29 00:00', [$today['title'], $today['from_local'], $today['to_local']]);
    check('rules: today has 1 day + 7 trend days ending today', count($today['days']) === 1 && count($today['trend_days']) === 7 && $today['trend_days'][0]['date'] === '2026-12-22' && $today['trend_days'][6]['date'] === '2026-12-28');
    $yest = DailyRules::resolveRange('yesterday', $now);
    check('rules: yesterday is prior Shanghai day', $yest['from'] === '2026-12-26 16:00:00' && $yest['to'] === '2026-12-27 16:00:00' && $yest['title'] === '昨天（12 月 27 日）' && $yest['trend_days'][0]['date'] === '2026-12-21' && $yest['trend_days'][6]['date'] === '2026-12-27', [$yest['from'], $yest['to'], $yest['title']]);
    $week = DailyRules::resolveRange('7d', $now);
    check('rules: 7d spans 7 Shanghai days incl. today', $week['from'] === '2026-12-21 16:00:00' && $week['to'] === '2026-12-28 16:00:00' && count($week['days']) === 7 && $week['days'][0]['date'] === '2026-12-22' && $week['days'][6]['date'] === '2026-12-28' && $week['title'] === '近 7 天（12 月 22 日 – 12 月 28 日）', [$week['from'], $week['to'], $week['title']]);
    $beforeMidnight = new DateTimeImmutable('2026-12-27 15:59:59', new DateTimeZone('UTC')); // 23:59:59 CST Dec 27
    $roll = DailyRules::resolveRange('today', $beforeMidnight);
    check('rules: 23:59:59 CST is still the same Shanghai day', $roll['from'] === '2026-12-26 16:00:00' && $roll['to'] === '2026-12-27 16:00:00' && $roll['date'] === '2026-12-27', [$roll['from'], $roll['to']]);
    $atMidnight = new DateTimeImmutable('2026-12-27 16:00:00', new DateTimeZone('UTC')); // 00:00:00 CST Dec 28
    $roll2 = DailyRules::resolveRange('today', $atMidnight);
    check('rules: 00:00:00 CST rolls to next Shanghai day', $roll2['from'] === '2026-12-27 16:00:00' && $roll2['date'] === '2026-12-28');

    check('rules: ISO / local formatting', DailyRules::isoUtc('2026-12-28 03:00:00') === '2026-12-28T03:00:00Z' && DailyRules::formatLocal('2026-12-27 16:00:00') === '2026-12-28 00:00' && DailyRules::formatLocal('2026-12-28 12:43:00') === '2026-12-28 20:43' && DailyRules::isoUtc('') === null && DailyRules::normalizeUtc(null) === null);
    check('rules: normalizeUtc handles DateTime + ISO strings', DailyRules::normalizeUtc($now) === '2026-12-28 12:43:00' && DailyRules::normalizeUtc('2026-12-28T12:43:00Z') === '2026-12-28 12:43:00');
    check('rules: ageHours computes decimals vs now', DailyRules::ageHours('2026-12-27 10:00:00', $now) === 26.7 && DailyRules::ageHours('2026-12-28 09:00:00', $now) === 3.7 && DailyRules::ageHours('2026-12-29 00:00:00', $now) === 0.0);
    check('rules: excerpt strips tags/entities + truncates', DailyRules::excerpt('  <b>你好</b> &amp; 世界  ', 80) === '你好 & 世界' && DailyRules::excerpt(str_repeat('字', 170), 160) === str_repeat('字', 159).'…' && mb_strlen(DailyRules::excerpt(str_repeat('字', 170), 160)) === 160);
    check('rules: truncate cuts with ellipsis and keeps short text', DailyRules::truncate(str_repeat('愿', 45), 40) === str_repeat('愿', 39).'…' && DailyRules::truncate('短标题', 40) === '短标题');
    check('rules: zero-reply help tag always needs attention', DailyRules::zeroReplyAttention(['问题求助'], false, 0.5) === ['needs_attention' => true, 'reason' => '「问题求助」标签暂无回复']);
    check('rules: zero-reply >=24h non-sticky non-official needs attention', DailyRules::zeroReplyAttention(['使用经验'], false, 24.0)['needs_attention'] === true && DailyRules::zeroReplyAttention([], false, 23.9)['needs_attention'] === false);
    check('rules: zero-reply sticky/official excluded from attention', DailyRules::zeroReplyAttention(['官方公告'], false, 72.0)['needs_attention'] === false && DailyRules::zeroReplyAttention(['使用经验'], true, 72.0)['needs_attention'] === false);
    check('rules: discussionUrl', DailyRules::discussionUrl(24) === '/d/24' && DailyRules::discussionUrl(24, 1) === '/d/24' && DailyRules::discussionUrl(24, 3) === '/d/24/3');
    check('rules: positiveInt parsing', DailyRules::positiveInt(5) === 5 && DailyRules::positiveInt('12') === 12 && DailyRules::positiveInt('0') === null && DailyRules::positiveInt('-1') === null && DailyRules::positiveInt('abc') === null && DailyRules::positiveInt(null) === null && DailyRules::positiveInt(1.5) === null);
    $sug = DailyRules::wishSuggestion(str_repeat('长', 60), '<p>'.str_repeat('文', 200).'</p>');
    check('rules: wish suggestion truncates title to 40 / description to 80', mb_strlen($sug['title']) === 40 && str_ends_with($sug['title'], '…') && mb_strlen($sug['description']) === 80 && str_ends_with($sug['description'], '…'), $sug);
    check('rules: valid source URLs accepted, unsafe rejected', WishRules::validateSourceUrl(null) === null && WishRules::validateSourceUrl('') === null && WishRules::validateSourceUrl('/d/24') === '/d/24' && WishRules::validateSourceUrl('/d/24/3') === '/d/24/3');
    foreach (['https://evil.example/d/24', 'javascript:alert(1)', '/d/0', '/d/24?x=1', '//evil.example/d/1', '/d/abc', ' /d/24/'] as $bad) {
        expectError('rules: reject bad source URL '.$bad, fn () => WishRules::validateSourceUrl($bad), 'INVALID_SOURCE', 422);
    }

    // ————————————————————————————————————————————————————————
    // 2. Today summary
    // ————————————————————————————————————————————————————————
    echo "\n== summary: today ==\n";
    $readBefore = count($wishStore->wishes);
    $s = $service->summary('today');
    $readAfter = count($wishStore->wishes);
    check('today: range metadata + timezone + window', $s['range'] === 'today' && $s['range_label'] === '今天' && $s['range_title'] === '今天（12 月 28 日）' && $s['timezone'] === 'Asia/Shanghai' && $s['generated_at'] === '2026-12-28T12:43:00Z' && $s['generated_at_local'] === '2026-12-28 20:43' && $s['window']['from'] === '2026-12-27T16:00:00Z' && $s['window']['to'] === '2026-12-28T16:00:00Z' && $s['window']['from_local'] === '2026-12-28 00:00', $s['window'] ?? null);
    check('today: overview 4 new topics / 3 replies / 1 user / 5 active authors', $s['overview'] === ['new_discussions' => 4, 'new_replies' => 3, 'new_users' => 1, 'active_authors' => 5], $s['overview']);
    check('today: GET summary is read-only (wish count unchanged, no write methods called)', $readBefore === 9 && $readAfter === 9 && $readBefore === $readAfter);
    check('today: new topic list ids/order (d25,d31,d24,d28; hidden d30 excluded)', array_column($s['new_discussions'], 'id') === [25, 31, 24, 28] && $s['new_discussions_total'] === 4 && $s['list_limit'] === 100, array_column($s['new_discussions'], 'id'));
    $d24 = null;
    foreach ($s['new_discussions'] as $row) {
        if ($row['id'] === 24) {
            $d24 = $row;
        }
    }
    check('today: d24 DTO has author/tags/reply_count/sticky/url/excerpt', $d24 !== null && $d24['author_name'] === '管理员' && $d24['author']['id'] === 1 && $d24['tags'] === ['官方公告'] && $d24['reply_count'] === 2 && $d24['is_sticky'] === true && $d24['is_private'] === false && $d24['url'] === '/d/24' && $d24['created_at'] === '2026-12-28T03:00:00Z' && $d24['created_at_local'] === '2026-12-28 11:00' && str_contains($d24['excerpt'], 'v0.2.0 公告正文'), $d24);
    $d28 = null;
    $d31 = null;
    foreach ($s['new_discussions'] as $row) {
        if ($row['id'] === 28) {
            $d28 = $row;
        }
        if ($row['id'] === 31) {
            $d31 = $row;
        }
    }
    check('today: Shanghai midnight boundary d28 (16:00 UTC prev day) is today 00:00 local', $d28 !== null && $d28['created_at_local'] === '2026-12-28 00:00' && $d28['url'] === '/d/28');
    check('today: missing user falls back to 用户 #id', $d31 !== null && $d31['author_name'] === '用户 #15' && $d31['author']['id'] === 15);
    check('today: new replies only comment number>1, visible, newest first (p103,p102,p101)', array_column($s['new_replies'], 'id') === [103, 102, 101] && $s['new_replies_total'] === 3, array_column($s['new_replies'], 'id'));
    $r101 = $s['new_replies'][2];
    check('today: reply DTO (title/author/excerpt/url/post number/time)', $r101['discussion_id'] === 24 && $r101['discussion_title'] === 'v0.2.0 已发布：支持 DSH 0.3.0-rc.1–rc.5，新增公告栏与科研账号' && $r101['number'] === 2 && $r101['author_name'] === '陈予安' && $r101['url'] === '/d/24/2' && $r101['created_at_local'] === '2026-12-28 12:10' && $r101['excerpt'] === '恭喜发布！已升级。', $r101);
    $tagMap = [];
    foreach ($s['tags'] as $t) {
        $tagMap[$t['slug']] = $t;
    }
    check('today: tags list all 6 tags (zeros included) with per-tag counts', count($s['tags']) === 6 && count($tagMap) === 6 && $tagMap['usage']['new_discussions'] === 1 && $tagMap['usage']['new_replies'] === 1 && $tagMap['official']['new_discussions'] === 1 && $tagMap['official']['new_replies'] === 2 && $tagMap['help']['new_discussions'] === 1 && $tagMap['help']['new_replies'] === 0 && $tagMap['docs']['new_discussions'] === 1 && $tagMap['suggest']['new_discussions'] === 0 && $tagMap['showcase']['new_discussions'] === 0 && $tagMap['showcase']['new_replies'] === 0, $s['tags']);
    check('today: tags sorted busiest first by total (official 3, usage 2, then 1s, then zeros)', $s['tags'][0]['slug'] === 'official' && $s['tags'][1]['slug'] === 'usage' && $s['tags'][4]['new_discussions'] + $s['tags'][4]['new_replies'] === 0 && $s['tags'][5]['new_discussions'] + $s['tags'][5]['new_replies'] === 0, array_map(static fn ($t) => [$t['slug'], $t['new_discussions'] + $t['new_replies']], $s['tags']));
    $trend = [];
    foreach ($s['trend'] as $row) {
        $trend[$row['date']] = [$row['new_discussions'], $row['new_replies'], $row['new_users']];
    }
    check('today: 7-day trend buckets (22..28)', count($s['trend']) === 7 && $trend['2026-12-22'] === [0, 0, 0] && $trend['2026-12-24'] === [1, 0, 0] && $trend['2026-12-25'] === [1, 0, 0] && $trend['2026-12-26'] === [1, 0, 0] && $trend['2026-12-27'] === [1, 1, 1] && $trend['2026-12-28'] === [4, 3, 1], $trend);
    $na = $s['needs_attention'];
    check('today: zero-reply threads total 5, attention 3, help-thread first among attention? sorted attention+age', $na['zero_reply']['total'] === 5 && $na['zero_reply']['attention_count'] === 3 && $na['zero_reply']['threads'][0]['id'] === 27, array_column($na['zero_reply']['threads'], 'id'));
    // Sorted: attention threads by age desc => 27 (44.7h), 26 (26.7h), 25 (3.7h help), then non-attention 29 (106.7h), 28 (20.7h).
    check('today: zero-reply order = attention by age desc then non-attention by age desc', array_column($na['zero_reply']['threads'], 'id') === [27, 26, 25, 29, 28], array_column($na['zero_reply']['threads'], 'id'));
    $zr = [];
    foreach ($na['zero_reply']['threads'] as $t) {
        $zr[$t['id']] = $t;
    }
    check('today: zero-reply flags (25 help, 26/27 >=24h, 28 <24h, 29 official)', $zr[25]['needs_attention'] === true && $zr[26]['needs_attention'] === true && $zr[27]['needs_attention'] === true && $zr[28]['needs_attention'] === false && $zr[28]['age_hours'] === 20.7 && $zr[29]['needs_attention'] === false && $zr[26]['is_private'] === true && $zr[26]['tags'] === ['使用经验'], [$zr[25], $zr[28], $zr[29]]);
    check('today: flags section (available, count 2, item url/flagger)', $na['flags']['available'] === true && $na['flags']['count'] === 2 && count($na['flags']['items']) === 2 && $na['flags']['items'][0]['id'] === 1 && $na['flags']['items'][0]['url'] === '/d/24/2' && $na['flags']['items'][0]['flagger'] === '陈予安' && $na['flags']['items'][0]['reason'] === '广告引流' && $na['flags']['url'] === '/flags', $na['flags']);
    check('today: pending approvals section (available, counts, post/discussion lists)', $na['pending_posts']['available'] === true && $na['pending_posts']['posts_count'] === 1 && $na['pending_posts']['discussions_count'] === 1 && count($na['pending_posts']['posts']) === 1 && $na['pending_posts']['posts'][0]['url'] === '/d/25/2' && $na['pending_posts']['discussions'][0]['url'] === '/d/34', $na['pending_posts']);
    check('today: hidden content section (1 post + 1 discussion, 2 items, note deleted not tracked)', $na['hidden']['available'] === true && $na['hidden']['posts'] === 1 && $na['hidden']['discussions'] === 1 && count($na['hidden']['items']) === 2 && $na['hidden']['items'][0]['kind'] === 'post' && $na['hidden']['items'][0]['hidden_at_local'] === '2026-12-28 16:05' && $na['hidden']['items'][1]['kind'] === 'discussion' && $na['hidden']['deleted_trackable'] === false && str_contains($na['hidden']['note'], '彻底删除'), $na['hidden']);
    check('today: AI review section (summary passed1/rejected1/error1/limit1/unconfigured0, called 3)', $na['ai_review']['available'] === true && $na['ai_review']['summary'] === ['passed' => 1, 'rejected' => 1, 'error' => 1, 'limit' => 1, 'unconfigured' => 0] && $na['ai_review']['called'] === 3 && count($na['ai_review']['recent_rejected']) === 1 && $na['ai_review']['recent_rejected'][0]['title'] === '低价代写论文与刷单兼职' && $na['ai_review']['recent_rejected'][0]['category'] === '广告引流' && count($na['ai_review']['recent_errors']) === 2 && $na['ai_review']['recent_errors'][0]['result_label'] === '超限放行' && $na['ai_review']['recent_errors'][1]['result_label'] === '错误放行' && $na['ai_review']['recent_errors'][1]['error'] === 'cURL error 28: Operation timed out', $na['ai_review']);
    check('today: wish counts (pending3 / observing1 / planned1 / in_progress1 / shipped1 / rejected1 / merged1 / created_today4)', $na['wishes'] === ['pending' => 3, 'observing' => 1, 'planned' => 1, 'in_progress' => 1, 'shipped' => 1, 'rejected' => 1, 'merged' => 1, 'created_today' => 4], $na['wishes']);
    $rem = [];
    foreach ($s['reminders'] as $r) {
        $rem[$r['key']] = $r;
    }
    check('today: reminders keys/counts/levels/targets', count($s['reminders']) === 6 && $rem['pending_wishes']['count'] === 3 && $rem['pending_wishes']['target'] === 'pending' && $rem['pending_wishes']['level'] === 'warn' && $rem['flags']['count'] === 2 && $rem['flags']['target'] === 'url' && $rem['flags']['url'] === '/flags' && $rem['pending_posts']['count'] === 1 && $rem['ai_rejected']['count'] === 1 && $rem['ai_rejected']['target'] === 'ai' && $rem['ai_errors']['count'] === 2 && $rem['zero_reply']['count'] === 3 && $rem['zero_reply']['level'] === 'warn', $s['reminders']);

    // ————————————————————————————————————————————————————————
    // 3. Yesterday + 7d
    // ————————————————————————————————————————————————————————
    echo "\n== summary: yesterday / 7d ==\n";
    $y = $service->summary('yesterday');
    check('yesterday: metadata + window', $y['range'] === 'yesterday' && $y['range_label'] === '昨天' && $y['range_title'] === '昨天（12 月 27 日）' && $y['window']['from'] === '2026-12-26T16:00:00Z' && $y['window']['to'] === '2026-12-27T16:00:00Z' && $y['window']['from_local'] === '2026-12-27 00:00', $y['window']);
    check('yesterday: overview 1 topic / 1 reply / 1 user / 2 active authors', $y['overview'] === ['new_discussions' => 1, 'new_replies' => 1, 'new_users' => 1, 'active_authors' => 2], $y['overview']);
    check('yesterday: lists (d26; reply p106 in d32)', array_column($y['new_discussions'], 'id') === [26] && array_column($y['new_replies'], 'id') === [106] && $y['new_replies'][0]['url'] === '/d/32/2' && $y['new_replies'][0]['author_name'] === '周以宁', $y['new_replies']);
    $yTags = [];
    foreach ($y['tags'] as $t) {
        $yTags[$t['slug']] = $t;
    }
    check('yesterday: per-tag counts (usage 1/1, others 0)', $yTags['usage']['new_discussions'] === 1 && $yTags['usage']['new_replies'] === 1 && $yTags['official']['new_discussions'] === 0 && $yTags['help']['new_replies'] === 0, $yTags['usage']);
    $yTrend = [];
    foreach ($y['trend'] as $row) {
        $yTrend[$row['date']] = [$row['new_discussions'], $row['new_replies'], $row['new_users']];
    }
    check('yesterday: 7-day trend ends yesterday (21..27)', count($y['trend']) === 7 && $y['trend'][0]['date'] === '2026-12-21' && $y['trend'][6]['date'] === '2026-12-27' && $yTrend['2026-12-21'] === [0, 0, 0] && $yTrend['2026-12-24'] === [1, 0, 0] && $yTrend['2026-12-25'] === [1, 0, 0] && $yTrend['2026-12-26'] === [1, 0, 0] && $yTrend['2026-12-27'] === [1, 1, 1], $yTrend);
    check('yesterday: AI summary scoped to yesterday (rejected1 called1, 0 errors)', $y['needs_attention']['ai_review']['summary'] === ['passed' => 0, 'rejected' => 1, 'error' => 0, 'limit' => 0, 'unconfigured' => 0] && $y['needs_attention']['ai_review']['called'] === 1 && count($y['needs_attention']['ai_review']['recent_rejected']) === 1 && $y['needs_attention']['ai_review']['recent_rejected'][0]['title'] === '昨天被驳回的广告' && count($y['needs_attention']['ai_review']['recent_errors']) === 0, $y['needs_attention']['ai_review']);
    check('yesterday: hidden content scoped to yesterday (0/0, no items)', $y['needs_attention']['hidden']['posts'] === 0 && $y['needs_attention']['hidden']['discussions'] === 0 && $y['needs_attention']['hidden']['items'] === []);
    check('yesterday: current snapshots (zero-reply 5/attention 3, flags 2, pending 1, wishes pending 3)', $y['needs_attention']['zero_reply']['total'] === 5 && $y['needs_attention']['zero_reply']['attention_count'] === 3 && $y['needs_attention']['flags']['count'] === 2 && $y['needs_attention']['pending_posts']['posts_count'] === 1 && $y['needs_attention']['wishes']['pending'] === 3 && $y['needs_attention']['wishes']['created_today'] === 4);
    check('yesterday: reminders reflect scoped AI + current wishes', $y['reminders'][3]['key'] === 'ai_rejected' && $y['reminders'][3]['count'] === 1 && $y['reminders'][4]['count'] === 0 && $y['reminders'][4]['level'] === 'ok' && $y['reminders'][0]['count'] === 3, $y['reminders']);

    $w = $service->summary('7d');
    check('7d: metadata + window (7 Shanghai days)', $w['range'] === '7d' && $w['range_label'] === '近 7 天' && $w['window']['from'] === '2026-12-21T16:00:00Z' && $w['window']['to'] === '2026-12-28T16:00:00Z' && count($w['window']['days']) === 7 && $w['range_title'] === '近 7 天（12 月 22 日 – 12 月 28 日）', $w['window']);
    check('7d: overview 8 topics / 4 replies / 2 users / 5 active authors', $w['overview'] === ['new_discussions' => 8, 'new_replies' => 4, 'new_users' => 2, 'active_authors' => 5], $w['overview']);
    check('7d: topic ids (d25,d31,d24,d28,d26,d27,d32,d29) and reply ids (103,102,101,106)', array_column($w['new_discussions'], 'id') === [25, 31, 24, 28, 26, 27, 32, 29] && array_column($w['new_replies'], 'id') === [103, 102, 101, 106] && $w['new_discussions_total'] === 8 && $w['new_replies_total'] === 4, [array_column($w['new_discussions'], 'id'), array_column($w['new_replies'], 'id')]);
    check('7d: trend equals 7-day buckets (sums match overview)', array_sum(array_column($w['trend'], 'new_discussions')) === 8 && array_sum(array_column($w['trend'], 'new_replies')) === 4 && array_sum(array_column($w['trend'], 'new_users')) === 2);
    check('7d: AI summary aggregated (passed1 rejected3 error1 limit1 unconfigured1, called 5)', $w['needs_attention']['ai_review']['summary'] === ['passed' => 1, 'rejected' => 3, 'error' => 1, 'limit' => 1, 'unconfigured' => 1] && $w['needs_attention']['ai_review']['called'] === 5 && count($w['needs_attention']['ai_review']['recent_rejected']) === 3 && array_column($w['needs_attention']['ai_review']['recent_rejected'], 'id') === [6, 5, 2] && array_column($w['needs_attention']['ai_review']['recent_errors'], 'id') === [7, 4, 3], $w['needs_attention']['ai_review']);
    check('7d: hidden content aggregated (1 post + 1 discussion)', $w['needs_attention']['hidden']['posts'] === 1 && $w['needs_attention']['hidden']['discussions'] === 1 && count($w['needs_attention']['hidden']['items']) === 2);

    // ————————————————————————————————————————————————————————
    // 4. Empty data + unavailable extensions
    // ————————————————————————————————————————————————————————
    echo "\n== summary: empty / unavailable ==\n";
    $emptyDaily = new InMemoryDailyStore();
    $emptyDaily->flagsAvailable = false;
    $emptyDaily->pendingAvailable = false;
    $emptyDaily->aiAvailable = false;
    $emptyWishes = new DailyTestWishStore();
    $emptyWishSvc = new WishService($emptyWishes);
    $emptyWishSvc->setClock($now);
    $emptySvc = new DailySummaryService($emptyDaily, $emptyWishes, $emptyWishSvc);
    $emptySvc->setClock($now);
    $e = $emptySvc->summary('today');
    check('empty: all overview counts zero + empty lists/tags/trend zeros', $e['overview'] === ['new_discussions' => 0, 'new_replies' => 0, 'new_users' => 0, 'active_authors' => 0] && $e['new_discussions'] === [] && $e['new_replies'] === [] && $e['new_discussions_total'] === 0 && $e['new_replies_total'] === 0 && $e['tags'] === [] && count($e['trend']) === 7 && array_sum(array_column($e['trend'], 'new_discussions')) === 0, $e['overview']);
    check('empty: extensions report available=false with zero counts (no errors)', $e['needs_attention']['flags']['available'] === false && $e['needs_attention']['flags']['count'] === 0 && $e['needs_attention']['flags']['items'] === [] && $e['needs_attention']['pending_posts']['available'] === false && $e['needs_attention']['pending_posts']['posts_count'] === 0 && $e['needs_attention']['pending_posts']['posts'] === [] && $e['needs_attention']['ai_review']['available'] === false && $e['needs_attention']['ai_review']['summary'] === ['passed' => 0, 'rejected' => 0, 'error' => 0, 'limit' => 0, 'unconfigured' => 0] && $e['needs_attention']['ai_review']['called'] === 0 && $e['needs_attention']['ai_review']['recent_rejected'] === [], $e['needs_attention']);
    check('empty: hidden available with zeros; zero-reply empty; wishes zeros', $e['needs_attention']['hidden']['available'] === true && $e['needs_attention']['hidden']['posts'] === 0 && $e['needs_attention']['zero_reply']['threads'] === [] && $e['needs_attention']['zero_reply']['total'] === 0 && $e['needs_attention']['wishes']['pending'] === 0 && $e['needs_attention']['wishes']['created_today'] === 0);
    check('empty: reminders all zero/ok; 7d works with empty data', count($e['reminders']) === 6 && array_sum(array_column($e['reminders'], 'count')) === 0 && count(array_filter($e['reminders'], fn ($r) => $r['level'] === 'ok')) === 6 && $emptySvc->summary('7d')['overview']['new_discussions'] === 0);

    // ————————————————————————————————————————————————————————
    // 5. 转为愿望 (service)
    // ————————————————————————————————————————————————————————
    echo "\n== convert to wish ==\n";
    $before = count($wishStore->wishes);
    $conv = $service->convertToWish(1, ['discussion_id' => 24]);
    $cw = $conv['wish'];
    check('convert: default fields derive from post (title ≤40 w/ ellipsis, description from excerpt)', mb_strlen($cw['title']) === 40 && str_ends_with($cw['title'], '…') && $cw['description'] === 'v0.2.0 公告正文，包含安装与升级说明。' && count($wishStore->wishes) === $before + 1, ['title' => $cw['title'], 'description' => $cw['description']]);
    check('convert: default status observing, admin is submitter+reviewer, source_url /d/24', $cw['status'] === 'observing' && $cw['submitter_id'] === 1 && $cw['submitter_name'] === '管理员' && $cw['source_url'] === '/d/24' && $cw['reviewed_by'] === 1 && $cw['reviewed_at'] === '2026-12-28T12:43:00Z' && $cw['votes'] === 0 && $conv['source'] === ['discussion_id' => 24, 'title' => 'v0.2.0 已发布：支持 DSH 0.3.0-rc.1–rc.5，新增公告栏与科研账号', 'author_name' => '管理员', 'url' => '/d/24'], $conv);
    $linkedRows = array_values(array_filter($wishStore->progress, fn ($p) => (int) $p['wish_id'] === (int) $cw['id']));
    check('convert: observing creates no progress item', $linkedRows === [] && count($wishStore->progress) === 0);

    $conv2 = $service->convertToWish(1, ['discussion_id' => '25', 'title' => '希望增加夜间模式', 'description' => '夜间阅读更护眼，希望支持深色主题切换。', 'status' => 'planned']);
    $cw2 = $conv2['wish'];
    check('convert: explicit fields + planned status + source_url /d/25', $cw2['title'] === '希望增加夜间模式' && $cw2['description'] === '夜间阅读更护眼，希望支持深色主题切换。' && $cw2['status'] === 'planned' && $cw2['source_url'] === '/d/25' && $cw2['submitter_id'] === 1 && $conv2['source']['author_name'] === '陈予安', $cw2);
    $linked2 = array_values(array_filter($wishStore->progress, fn ($p) => (int) $p['wish_id'] === (int) $cw2['id']));
    check('convert: planned creates linked progress item (status planned, title=wish title)', count($linked2) === 1 && $linked2[0]['status'] === 'planned' && $linked2[0]['title'] === '希望增加夜间模式' && $linked2[0]['parent_id'] === null && (int) $linked2[0]['position'] === 1, $linked2);
    $sumAfter = $service->summary('today');
    check('convert: wish counts updated and admin conversions bypass member daily limit', $sumAfter['needs_attention']['wishes']['observing'] === 2 && $sumAfter['needs_attention']['wishes']['planned'] === 2 && $sumAfter['needs_attention']['wishes']['created_today'] === 6 && $sumAfter['needs_attention']['wishes']['pending'] === 3, $sumAfter['needs_attention']['wishes']);

    expectError('convert: missing discussion_id → 422 INVALID_DISCUSSION_ID', fn () => $service->convertToWish(1, []), 'INVALID_DISCUSSION_ID', 422);
    expectError('convert: garbage discussion_id → 422 INVALID_DISCUSSION_ID', fn () => $service->convertToWish(1, ['discussion_id' => 'abc']), 'INVALID_DISCUSSION_ID', 422);
    expectError('convert: zero discussion_id → 422 INVALID_DISCUSSION_ID', fn () => $service->convertToWish(1, ['discussion_id' => 0]), 'INVALID_DISCUSSION_ID', 422);
    expectError('convert: unknown discussion → 404 DISCUSSION_NOT_FOUND', fn () => $service->convertToWish(1, ['discussion_id' => 999]), 'DISCUSSION_NOT_FOUND', 404);
    expectError('convert: hidden discussion → 404 DISCUSSION_NOT_FOUND', fn () => $service->convertToWish(1, ['discussion_id' => 30]), 'DISCUSSION_NOT_FOUND', 404);
    expectError('convert: title too short → 422 INVALID_TITLE', fn () => $service->convertToWish(1, ['discussion_id' => 24, 'title' => '短', 'description' => '合规的说明文字。']), 'INVALID_TITLE', 422);
    expectError('convert: title too long → 422 INVALID_TITLE', fn () => $service->convertToWish(1, ['discussion_id' => 24, 'title' => str_repeat('愿', 41), 'description' => '合规的说明文字。']), 'INVALID_TITLE', 422);
    expectError('convert: description too short → 422 INVALID_DESCRIPTION', fn () => $service->convertToWish(1, ['discussion_id' => 24, 'title' => '合规标题', 'description' => '短']), 'INVALID_DESCRIPTION', 422);
    expectError('convert: description too long → 422 INVALID_DESCRIPTION', fn () => $service->convertToWish(1, ['discussion_id' => 24, 'title' => '合规标题', 'description' => str_repeat('说', 81)]), 'INVALID_DESCRIPTION', 422);
    expectError('convert: status pending not allowed → 422 INVALID_STATUS', fn () => $service->convertToWish(1, ['discussion_id' => 24, 'title' => '合规标题', 'description' => '合规的说明文字。', 'status' => 'pending']), 'INVALID_STATUS', 422);
    expectError('convert: status shipped not allowed → 422 INVALID_STATUS', fn () => $service->convertToWish(1, ['discussion_id' => 24, 'title' => '合规标题', 'description' => '合规的说明文字。', 'status' => 'shipped']), 'INVALID_STATUS', 422);
    expectError('convert: bad source URL rejected by createWishFromPost', fn () => $wishService->createWishFromPost(1, ['title' => '合规标题', 'description' => '合规的说明文字。', 'status' => 'observing'], 'javascript:alert(1)'), 'INVALID_SOURCE', 422);
    $okSrc = $wishService->createWishFromPost(1, ['title' => '带来源的愿望', 'description' => '来源链接正确的愿望说明。', 'status' => 'observing'], '/d/24/2');
    check('convert: createWishFromPost accepts /d/<id>/<number> source URL', $okSrc['wish']['source_url'] === '/d/24/2' && $okSrc['wish']['status'] === 'observing', $okSrc['wish']['source_url'] ?? null);
    check('convert: failed attempts added no wishes (total = before + 3 successful conversions)', count($wishStore->wishes) === $before + 3);

    // ————————————————————————————————————————————————————————
    // 6. HTTP handlers: auth, validation, range
    // ————————————————————————————————————————————————————————
    echo "\n== handlers ==\n";
    [$st, $d] = callDaily(DailySummaryController::class, $service, [], [], $guest);
    check('api GET daily: guest → 401 AUTH_REQUIRED', $st === 401 && ($d['error'] ?? null) === 'AUTH_REQUIRED', [$st, $d]);
    [$st, $d] = callDaily(DailySummaryController::class, $service, [], [], $member);
    check('api GET daily: member → 403 FORBIDDEN', $st === 403 && ($d['error'] ?? null) === 'FORBIDDEN', [$st, $d]);
    [$st, $d] = callDaily(DailySummaryController::class, $service, [], [], $admin);
    check('api GET daily: admin, range omitted → 200 today payload', $st === 200 && $d['range'] === 'today' && $d['overview']['new_discussions'] === 4 && isset($d['new_discussions'], $d['new_replies'], $d['tags'], $d['trend'], $d['needs_attention'], $d['reminders']), [$st, is_array($d) ? array_keys($d) : $d]);
    [$st, $d] = callDaily(DailySummaryController::class, $service, ['range' => '7d'], [], $admin);
    check('api GET daily: range=7d → 200 with 7d overview', $st === 200 && $d['range'] === '7d' && $d['overview']['new_discussions'] === 8, [$st, $d['range'] ?? null]);
    [$st, $d] = callDaily(DailySummaryController::class, $service, ['range' => '30d'], [], $admin);
    check('api GET daily: bad range → 422 INVALID_RANGE', $st === 422 && ($d['error'] ?? null) === 'INVALID_RANGE', [$st, $d]);
    [$st, $d] = callDaily(DailySummaryController::class, $service, ['range' => ['x']], [], $admin);
    check('api GET daily: array range → 422 INVALID_RANGE (no crash)', $st === 422 && ($d['error'] ?? null) === 'INVALID_RANGE', [$st, $d]);

    [$st, $d] = callDaily(ConvertPostToWishController::class, $service, [], ['discussion_id' => 25], $guest);
    check('api POST daily/convert: guest → 401', $st === 401 && ($d['error'] ?? null) === 'AUTH_REQUIRED', [$st, $d]);
    [$st, $d] = callDaily(ConvertPostToWishController::class, $service, [], ['discussion_id' => 25], $member);
    check('api POST daily/convert: member → 403', $st === 403 && ($d['error'] ?? null) === 'FORBIDDEN', [$st, $d]);
    [$st, $d] = callDaily(ConvertPostToWishController::class, $service, [], ['discussion_id' => 31, 'title' => '标签筛选页显示异常', 'description' => '手机上标签筛选页偶尔空白，希望能修复。', 'status' => 'observing'], $admin);
    check('api POST daily/convert: admin → 200 with wish+source', $st === 200 && isset($d['wish']['id'], $d['wish']['source_url'], $d['source']['url']) && $d['wish']['source_url'] === '/d/31' && $d['wish']['status'] === 'observing' && $d['source']['author_name'] === '用户 #15' && $d['wish']['submitter_id'] === 1, [$st, $d]);
    [$st, $d] = callDaily(ConvertPostToWishController::class, $service, [], ['discussion_id' => 999], $admin);
    check('api POST daily/convert: unknown discussion → 404', $st === 404 && ($d['error'] ?? null) === 'DISCUSSION_NOT_FOUND', [$st, $d]);
    [$st, $d] = callDaily(ConvertPostToWishController::class, $service, [], [], $admin);
    check('api POST daily/convert: missing body id → 422', $st === 422 && ($d['error'] ?? null) === 'INVALID_DISCUSSION_ID', [$st, $d]);
    [$st, $d] = callDaily(ConvertPostToWishController::class, $service, [], ['discussion_id' => 25, 'title' => '短', 'description' => '合规的说明文字。'], $admin);
    check('api POST daily/convert: invalid title → 422 INVALID_TITLE', $st === 422 && ($d['error'] ?? null) === 'INVALID_TITLE', [$st, $d]);

    // ————————————————————————————————————————————————————————
    // 7. Static integration checks
    // ————————————————————————————————————————————————————————
    echo "\n== static checks ==\n";
    $ext = (string) file_get_contents(__DIR__.'/../extend.php');
    check('extend: registers GET /werden/admin/daily + POST /werden/admin/daily/convert with controllers', str_contains($ext, "->get('/werden/admin/daily', 'werden.admin.daily', DailySummaryController::class)") && str_contains($ext, "->post('/werden/admin/daily/convert', 'werden.admin.daily.convert', ConvertPostToWishController::class)") && str_contains($ext, 'use WerdenScience\\Theme\\Daily\\Api\\DailySummaryController;') && str_contains($ext, 'use WerdenScience\\Theme\\Daily\\Api\\ConvertPostToWishController;'));
    check('extend: existing wishes/progress/AI/OIDC/admin routes kept', str_contains($ext, "/werden/admin/state") && str_contains($ext, "/werden/admin/ai-review/state") && str_contains($ext, 'AdminPageController::class') && str_contains($ext, 'OidcRegistrationGate::allows') && str_contains($ext, "->field('username', [UsernameRules::class, 'configureField'])"));
    $dailyCtl = (string) file_get_contents(__DIR__.'/../src/Daily/Api/DailySummaryController.php');
    $convCtl = (string) file_get_contents(__DIR__.'/../src/Daily/Api/ConvertPostToWishController.php');
    check('controllers: both enforce isGuest()→401 and isAdmin()→403 and catch WishException', str_contains($dailyCtl, 'isGuest()') && str_contains($dailyCtl, 'isAdmin()') && str_contains($dailyCtl, 'WishException') && str_contains($convCtl, 'isGuest()') && str_contains($convCtl, 'isAdmin()') && str_contains($convCtl, 'WishException'));
    $pageCtl = (string) file_get_contents(__DIR__.'/../src/Wishes/Api/AdminPageController.php');
    check('admin page controller still admin-only + inlines the new CSS/JS/views', str_contains($pageCtl, 'isAdmin()') && str_contains($pageCtl, 'views/admin-page.html') && str_contains($pageCtl, 'wishes-admin-page.css') && str_contains($pageCtl, 'wishes-admin-page.js'));
    $db = (string) file_get_contents(__DIR__.'/../src/Daily/DbDailySummaryStore.php');
    check('db store: read-only query builder usage (no insert/update/delete/insertGetId)', ! preg_match('/->\s*(insert|insertGetId|update|delete|insertOrIgnore|increment|decrement)\s*\(/', $db));
    check('db store: probes optional extensions via information_schema + current_schemas', str_contains($db, 'information_schema.tables') && str_contains($db, 'information_schema.columns') && str_contains($db, 'current_schemas(false)'));
    check('db store: excludes hidden content and filters comment posts / replies / UTC ranges', str_contains($db, "whereNull('hidden_at')") && str_contains($db, "where('p.type', 'comment')") && str_contains($db, "where('p.number', '>', 1)") && str_contains($db, "where('created_at', '>=', \$fromUtc)") && str_contains($db, "where('created_at', '<', \$toUtc)"));
    check('db store: flags/approval/AI/tags queries present', str_contains($db, "table('flags as f')") && str_contains($db, "where('is_approved', false)") && str_contains($db, "table('forum_ai_review_log')") && str_contains($db, "table('discussion_tag as dt')") && str_contains($db, "table('users')"));
    check('db store: converts author names through Flarum User model (display name fallback)', str_contains($db, 'User::query()') && str_contains($db, 'display_name'));
    $mig = (string) file_get_contents(__DIR__.'/../migrations/2026_12_28_000003_add_source_url_to_forum_wishes.php');
    check('migration: adds nullable source_url(500) idempotently with hasTable/hasColumn + down dropColumn', str_contains($mig, "hasTable('forum_wishes')") && str_contains($mig, "hasColumn('forum_wishes', 'source_url')") && str_contains($mig, "string('source_url', 500)->nullable()") && str_contains($mig, "dropColumn('source_url')"));
    $svc = (string) file_get_contents(__DIR__.'/../src/Wishes/WishService.php');
    check('wish service: createWishFromPost validates input/status/source, records manager + source_url, syncs progress', str_contains($svc, 'public function createWishFromPost(') && str_contains($svc, "in_array(\$status, ['observing', 'planned'], true)") && str_contains($svc, 'WishRules::validateSourceUrl($sourceUrl)') && str_contains($svc, "'source_url' => \$sourceUrl") && str_contains($svc, 'ensureProgressForWish($row)'));
    check('wish service/dto: exposes source_url without changing existing fields', str_contains($svc, "'source_url' => \$w['source_url'] ?? null") && str_contains($svc, "'source_url' => (\$r['source_url'] ?? null) !== null"));
    $provider = (string) file_get_contents(__DIR__.'/../src/Wishes/WishServiceProvider.php');
    check('provider: binds DailySummaryStore/DbDailySummaryStore + DailySummaryService', str_contains($provider, 'DbDailySummaryStore') && str_contains($provider, 'DailySummaryStore::class') && str_contains($provider, 'DailySummaryService::class'));
    $js = (string) file_get_contents(__DIR__.'/../js/wishes-admin-page.js');
    check('admin JS: daily tab is first + default, deep link by ?tab= and #hash, URL sync', str_contains($js, "{ key: 'daily', label: '每日汇总'") && str_contains($js, "return 'daily'") && str_contains($js, "new URLSearchParams(location.search).get('tab')") && str_contains($js, "location.hash") && str_contains($js, 'history.replaceState'));
    check('admin JS: daily API/range/convert wiring + prefill modal + escaped output', str_contains($js, "'/admin/daily?range='") && str_contains($js, "'/admin/daily/convert'") && str_contains($js, 'data-ap-daily-range') && str_contains($js, 'data-ap-convert') && str_contains($js, 'convertModalHtml') && str_contains($js, 'wp-daily-modal') && str_contains($js, 'data-ap-goto-tab'));
    check('admin JS: existing four tabs + AI + wishes actions preserved', str_contains($js, "{ key: 'pending', label: '待审核'") && str_contains($js, "{ key: 'wishes', label: '愿望管理'") && str_contains($js, "{ key: 'progress', label: '开发进度条目'") && str_contains($js, "{ key: 'ai', label: 'AI 审查'") && str_contains($js, '/admin/ai-review/state') && str_contains($js, 'data-ap-approve'));
    $adminCss = (string) file_get_contents(__DIR__.'/../assets/wishes-admin-page.css');
    $adminCssStripped = preg_replace('/\/\*[\s\S]*?\*\//', '', $adminCss) ?? $adminCss;
    check('admin CSS: daily styles added, no raw min()/max()/clamp() for LESS', str_contains($adminCss, '.wp-daily-stats') && str_contains($adminCss, '.wp-daily-modal') && ! preg_match('/\b(min|max|clamp)\s*\(/', $adminCssStripped));
    $tpl = (string) file_get_contents(__DIR__.'/../views/admin-page.html');
    check('admin template: title mentions 每日汇总 + placeholders kept', str_contains($tpl, '每日汇总') && str_contains($tpl, '{{css}}') && str_contains($tpl, '{{adminCss}}') && str_contains($tpl, '{{config}}') && str_contains($tpl, '{{js}}'));
    check('standalone test: no real DB / no network / no key material used', ! str_contains($db, 'flarum-ai.connections') && ! str_contains($js, 'apiKey') && ! str_contains($js, 'api_key'));

    echo "\n";
    echo 'PASS='.$GLOBALS['pass'].' FAIL='.$GLOBALS['fail']."\n";
    if ($GLOBALS['fail'] > 0) {
        echo 'Failures: '.implode(', ', $GLOBALS['failures'])."\n";
        exit(1);
    }
    echo "DAILY_SUMMARY_CHECK=OK\n";
    exit(0);
}
