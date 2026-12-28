<?php

declare(strict_types=1);

/*
 * Standalone verification for v1.3.0 愿望清单 + 开发进度 (W722).
 * No Flarum / Composer / database needed: Flarum/PSR/Laminas surface classes used by
 * the handlers are stubbed below, and WishStore is backed by an in-memory store.
 * Run: php tests/verify-wishes.php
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

namespace Flarum\Foundation {
    class ValidationException extends \Exception
    {
        public function __construct(protected array $attributes, protected array $relationships = [])
        {
            parent::__construct(implode("\n", $attributes));
        }

        public function getAttributes(): array
        {
            return $this->attributes;
        }

        public function getRelationships(): array
        {
            return $this->relationships;
        }
    }
}

namespace Flarum\Post {
    class CommentPost
    {
        public bool $exists = false;
        public string $content = '';
        public int $discussion_id = 0;
    }
}

namespace Flarum\Post\Event {
    class Saving
    {
        public function __construct(public $post, public $actor, public array $data = [])
        {
        }
    }
}

namespace Laravel\Ai\Contracts {
    // Minimal stand-in for laravel/ai's Agent contract (the standalone test never makes a real call).
    interface Agent
    {
    }
}

namespace Laravel\Ai {
    // Promptable only supplies prompt()/stream()/queue() at runtime; the test calls instructions()/userPrompt().
    trait Promptable
    {
    }
}

namespace {
    use Flarum\User\User;
    use Psr\Http\Message\ServerRequestInterface;
    use WerdenScience\Theme\Wishes\Api\AdminStateController;
    use WerdenScience\Theme\Wishes\Api\ApproveWishController;
    use WerdenScience\Theme\Wishes\Api\CastVoteController;
    use WerdenScience\Theme\Wishes\Api\CreateProgressController;
    use WerdenScience\Theme\Wishes\Api\DeleteProgressController;
    use WerdenScience\Theme\Wishes\Api\ListProgressController;
    use WerdenScience\Theme\Wishes\Api\ListWishesController;
    use WerdenScience\Theme\Wishes\Api\MergeWishController;
    use WerdenScience\Theme\Wishes\Api\RejectWishController;
    use WerdenScience\Theme\Wishes\Api\RemoveVoteController;
    use WerdenScience\Theme\Wishes\Api\SubmitWishController;
    use WerdenScience\Theme\Wishes\Api\UnmergeWishController;
    use WerdenScience\Theme\Wishes\Api\UpdateProgressController;
    use WerdenScience\Theme\Wishes\Api\UpdateWishController;
    use WerdenScience\Theme\Wishes\WishException;
    use WerdenScience\Theme\Wishes\WishRules;
    use WerdenScience\Theme\Wishes\WishService;
    use WerdenScience\Theme\Wishes\WishStore;
    use WerdenScience\Theme\AiReview\AiReviewInspector;
    use WerdenScience\Theme\AiReview\AiReviewOutcome;
    use WerdenScience\Theme\AiReview\Api\AiReviewResetPromptController;
    use WerdenScience\Theme\AiReview\Api\AiReviewStateController;
    use WerdenScience\Theme\AiReview\Api\AiReviewUpdateSettingsController;
    use WerdenScience\Theme\AiReview\AiReviewResponseParser;
    use WerdenScience\Theme\AiReview\AiReviewRules;
    use WerdenScience\Theme\AiReview\AiReviewService;
    use WerdenScience\Theme\AiReview\AiReviewSettingsStore;
    use WerdenScience\Theme\AiReview\AiReviewStore;
    use WerdenScience\Theme\AiReview\AiReviewer;
    use WerdenScience\Theme\AiReview\ComplianceReviewAgent;
    use WerdenScience\Theme\AiReview\FlarumAiReviewer;
    use WerdenScience\Theme\AiReview\Listeners\ReviewPostOnSaving;
    use Flarum\Foundation\ValidationException;
    use Flarum\Post\CommentPost;
    use Flarum\Post\Event\Saving as PostSavingEvent;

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
     * In-memory WishStore with transactional rollback; mirrors DbWishStore's contract.
     */
    final class MemoryWishStore implements WishStore
    {
        public array $wishes = [];
        public array $progress = [];
        /** @var array<int, array<int, bool>> wish_id => [user_id => true] */
        public array $votes = [];
        public int $nextWishId = 1;
        public int $nextProgressId = 1;

        /** @param array<int, array{name: string, avatar: ?string}> $users */
        public function __construct(public array $users = [])
        {
        }

        public function transaction(callable $callback)
        {
            $snapshot = [$this->wishes, $this->progress, $this->votes, $this->nextWishId, $this->nextProgressId];
            try {
                return $callback();
            } catch (\Throwable $e) {
                [$this->wishes, $this->progress, $this->votes, $this->nextWishId, $this->nextProgressId] = $snapshot;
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
            if (! isset($this->wishes[$id])) {
                throw new \RuntimeException('wish not found: '.$id);
            }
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
            $out = [];
            foreach ($this->votes as $wishId => $byUser) {
                $out[(int) $wishId] = count($byUser);
            }

            return $out;
        }

        public function votedWishIds(int $userId): array
        {
            $out = [];
            foreach ($this->votes as $wishId => $byUser) {
                if (isset($byUser[$userId])) {
                    $out[] = (int) $wishId;
                }
            }

            return $out;
        }

        public function addVote(int $wishId, int $userId): void
        {
            $this->votes[$wishId][$userId] = true;
        }

        public function removeVote(int $wishId, int $userId): void
        {
            unset($this->votes[$wishId][$userId]);
        }

        public function allProgress(): array
        {
            $rows = array_values($this->progress);
            usort($rows, static fn (array $a, array $b): int => [$a['position'], $a['id']] <=> [$b['position'], $b['id']]);

            return $rows;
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
            if (! isset($this->progress[$id])) {
                throw new \RuntimeException('progress not found: '.$id);
            }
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

        /** Test helper: insert a wish row directly (for yesterday / audit fixtures). */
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
                'created_at' => '2026-12-28 03:00:00',
                'updated_at' => '2026-12-28 03:00:00',
            ]);
        }
    }

    // ————————————————————————————————————————————————————————
    // Fixtures
    // ————————————————————————————————————————————————————————
    $tzUtc = new DateTimeZone('UTC');
    $clock = new DateTimeImmutable('2026-12-28 04:00:00', $tzUtc); // 12:00 Asia/Shanghai

    $store = new MemoryWishStore([
        1 => ['name' => 'Werden 团队', 'avatar' => null],
        10 => ['name' => '陈予安', 'avatar' => 'https://community.example/assets/a.png'],
        11 => ['name' => '林知远', 'avatar' => null],
        12 => ['name' => '周以宁', 'avatar' => null],
    ]);

    $admin = new User(1, 'werden', 'Werden 团队', null, true, ['*']);
    $alice = new User(10, 'chen', '陈予安', 'https://community.example/assets/a.png');
    $bob = new User(11, 'lin', '林知远', null);
    $carol = new User(12, 'zhou', '周以宁', null);
    $guest = new User(null);
    $moderator = new User(13, 'mod', '版主', null, false, ['werden.wishes.manage']);

    // Seed the migration's six user-approved progress nodes (parent + 4 children + other root).
    $seedParent = $store->insertProgress([
        'title' => 'UI美化（第一批）', 'note' => '', 'status' => 'planned', 'parent_id' => null, 'wish_id' => null,
        'position' => 1, 'created_by' => null, 'seed_key' => 'seed:wish:ui-beautify',
        'created_at' => '2026-12-28 00:00:00', 'updated_at' => '2026-12-28 00:00:00',
    ]);
    $seedChildren = [];
    foreach ([
        '输入框UI美化',
        '能力目录、能力市场、工坊卡片的界面层级以及布局统一设计，以及卡片统一设计',
        '论坛无需重复显示LOGO',
        'LOGO需要换成最新的（参考文件在用户本机 E:\Download\Logo-WerdenAI-横版-浅色底用.html；这只是条目备注，原型不用改 LOGO）',
    ] as $i => $title) {
        $seedChildren[] = $store->insertProgress([
            'title' => $title, 'note' => '', 'status' => 'planned', 'parent_id' => $seedParent, 'wish_id' => null,
            'position' => $i + 2, 'created_by' => null, 'seed_key' => 'seed:wish:child-'.$i,
            'created_at' => '2026-12-28 00:00:00', 'updated_at' => '2026-12-28 00:00:00',
        ]);
    }
    $seedOther = $store->insertProgress([
        'title' => '其他待开发问题：各个子智能体可以使用本机Agent，并且设计好菜单选择UI', 'note' => '',
        'status' => 'unscheduled', 'parent_id' => null, 'wish_id' => null, 'position' => 6, 'created_by' => null,
        'seed_key' => 'seed:wish:other-questions', 'created_at' => '2026-12-28 00:00:00', 'updated_at' => '2026-12-28 00:00:00',
    ]);

    $service = new WishService($store);
    $service->setClock($clock);

    /** Invoke a handler class with a fake request; returns [status, payload]. */
    function callHandler(string $class, string $method, array $query = [], array $body = [], ?User $actor = null): array
    {
        global $service;
        $handler = new $class($service);
        $response = $handler->handle(new FakeRequest($method, $query, $body, $actor));

        return [$response->status, $response->data];
    }

    // ————————————————————————————————————————————————————————
    // 1. Pure rules
    // ————————————————————————————————————————————————————————
    echo "== rules ==\n";
    check('rules: charLength counts CJK chars', WishRules::charLength('输入框UI美化') === 7);
    check('rules: normalizeText trims + collapses spaces', WishRules::normalizeText("  输入框  UI\r\n美化  ") === '输入框 UI 美化');
    check('rules: title min/max bounds', (function (): bool {
        try {
            WishRules::validateWishInput('短', '这是一个测试愿望的说明');

            return false;
        } catch (WishException $e) {
            return $e->errorCode === 'INVALID_TITLE';
        }
    })());
    $v = WishRules::validateWishInput('  一个合规的愿望  ', '  这是一句话说明  ');
    check('rules: wish input normalized', $v === ['title' => '一个合规的愿望', 'description' => '这是一句话说明'], $v);
    check('rules: title 41 chars rejected', (function (): bool {
        try {
            WishRules::validateWishInput(str_repeat('愿', 41), '这是一句话说明');
            return false;
        } catch (WishException $e) {
            return $e->errorCode === 'INVALID_TITLE';
        }
    })());
    check('rules: description 81 chars rejected', (function (): bool {
        try {
            WishRules::validateWishInput('愿望名', str_repeat('说', 81));
            return false;
        } catch (WishException $e) {
            return $e->errorCode === 'INVALID_DESCRIPTION';
        }
    })());
    check('rules: reason required', (function (): bool {
        try {
            WishRules::validateReason('   ');
            return false;
        } catch (WishException $e) {
            return $e->errorCode === 'INVALID_REASON';
        }
    })());
    check('rules: reason max 120', (function (): bool {
        try {
            WishRules::validateReason(str_repeat('理', 121));
            return false;
        } catch (WishException $e) {
            return $e->errorCode === 'INVALID_REASON';
        }
    })());
    [$from, $to] = WishRules::todayRangeUtc($clock);
    check('rules: Shanghai day range in UTC', $from === '2026-12-27 16:00:00' && $to === '2026-12-28 16:00:00', [$from, $to]);
    [$from2, $to2] = WishRules::todayRangeUtc(new DateTimeImmutable('2026-12-28 16:00:00', $tzUtc));
    check('rules: Shanghai midnight rolls to next UTC day', $from2 === '2026-12-28 16:00:00' && $to2 === '2026-12-29 16:00:00', [$from2, $to2]);
    check('rules: wish→progress mapping', WishRules::WISH_TO_PROGRESS === ['planned' => 'planned', 'in_progress' => 'in_progress', 'shipped' => 'done']);
    check('rules: progress→wish mapping', WishRules::PROGRESS_TO_WISH === ['done' => 'shipped', 'in_progress' => 'in_progress', 'planned' => 'planned', 'unscheduled' => 'planned']);
    check('rules: public visibility excludes pending/merged', WishRules::isPublicWish(['status' => 'observing', 'merged_into_id' => null]) && ! WishRules::isPublicWish(['status' => 'pending', 'merged_into_id' => null]) && ! WishRules::isPublicWish(['status' => 'observing', 'merged_into_id' => 3]));
    check('rules: normalizeParentId accepts null/empty/int/numeric', WishRules::normalizeParentId(null) === null && WishRules::normalizeParentId('') === null && WishRules::normalizeParentId(5) === 5 && WishRules::normalizeParentId('7') === 7);
    expectError('rules: normalizeParentId rejects garbage', fn () => WishRules::normalizeParentId('abc'), 'INVALID_PARENT', 422);
    check('rules: validateParentRelation null is top-level', WishRules::validateParentRelation(null, null) === null);
    $topRow = ['id' => 1, 'parent_id' => null];
    $childRow = ['id' => 2, 'parent_id' => 1];
    check('rules: top-level parent accepted', WishRules::validateParentRelation($topRow, 1, 0, false) === 1);
    expectError('rules: missing parent rejected', fn () => WishRules::validateParentRelation(null, 9, 0, false), 'INVALID_PARENT', 422);
    expectError('rules: child cannot be a parent (max two levels)', fn () => WishRules::validateParentRelation($childRow, 2, 0, false), 'INVALID_PARENT', 422);
    expectError('rules: self parent rejected', fn () => WishRules::validateParentRelation($topRow, 1, 1, false), 'INVALID_PARENT', 422);
    expectError('rules: parent with children cannot move', fn () => WishRules::validateParentRelation($topRow, 1, 5, true), 'PARENT_NOT_ALLOWED', 422);

    // ————————————————————————————————————————————————————————
    // 2. Initial state (seed nodes) + public/progress reads
    // ————————————————————————————————————————————————————————
    echo "== seed / public read ==\n";
    [$status, $progressPayload] = callHandler(ListProgressController::class, 'GET', [], [], $guest);
    $nodes = $progressPayload['progress'];
    check('progress read: 200 with six seeded nodes', $status === 200 && count($nodes) === 6, ['status' => $status, 'count' => count($nodes)]);
    check('seed: parent 大类 UI美化（第一批） planned top-level', $nodes[0]['title'] === 'UI美化（第一批）' && $nodes[0]['status'] === 'planned' && $nodes[0]['parent_id'] === null);
    check('seed: four children under the parent', count(array_filter($nodes, static fn ($p) => $p['parent_id'] === $seedParent)) === 4);
    check('seed: child texts verbatim', $nodes[1]['title'] === '输入框UI美化'
        && $nodes[2]['title'] === '能力目录、能力市场、工坊卡片的界面层级以及布局统一设计，以及卡片统一设计'
        && $nodes[3]['title'] === '论坛无需重复显示LOGO'
        && $nodes[4]['title'] === 'LOGO需要换成最新的（参考文件在用户本机 E:\Download\Logo-WerdenAI-横版-浅色底用.html；这只是条目备注，原型不用改 LOGO）');
    check('seed: other root unscheduled at top level', $nodes[5]['id'] === $seedOther && $nodes[5]['status'] === 'unscheduled' && $nodes[5]['parent_id'] === null && $nodes[5]['title'] === '其他待开发问题：各个子智能体可以使用本机Agent，并且设计好菜单选择UI');

    [$status, $public] = callHandler(ListWishesController::class, 'GET', [], [], $guest);
    check('public read: empty lists + guest meta', $status === 200 && $public['wishes'] === [] && $public['mine'] === [] && $public['meta']['actor']['is_guest'] === true && $public['meta']['day_limit'] === 3 && $public['meta']['today_count'] === 0, $public['meta'] ?? null);

    // ————————————————————————————————————————————————————————
    // 3. Submit → pending (owner + manager only), validation, daily limit
    // ————————————————————————————————————————————————————————
    echo "== submit ==\n";
    [$status, $err] = callHandler(SubmitWishController::class, 'POST', [], ['title' => '游客愿望', 'description' => '游客不能提交愿望'], $guest);
    check('submit: guest 401 AUTH_REQUIRED', $status === 401 && $err['error'] === 'AUTH_REQUIRED', [$status, $err]);

    [$status, $err] = callHandler(SubmitWishController::class, 'POST', [], ['title' => '短', 'description' => '这是说明文字'], $alice);
    check('submit: short title 422 INVALID_TITLE', $status === 422 && $err['error'] === 'INVALID_TITLE', [$status, $err]);

    [$status, $err] = callHandler(SubmitWishController::class, 'POST', [], ['title' => '合法标题', 'description' => '短'], $alice);
    check('submit: short description 422 INVALID_DESCRIPTION', $status === 422 && $err['error'] === 'INVALID_DESCRIPTION', [$status, $err]);

    [$status, $created] = callHandler(SubmitWishController::class, 'POST', [], ['title' => '在论坛里加一个愿望清单和开发进度', 'description' => '想提的建议能公开看到进展，也清楚官方做没做。'], $alice);
    $w1 = $created['wish']['id'] ?? null;
    check('submit: member creates pending wish 200', $status === 200 && $w1 !== null && $created['wish']['status'] === 'pending' && $created['wish']['submitter_id'] === 10 && $created['wish']['submitter_name'] === '陈予安' && $created['wish']['submitter_avatar'] === 'https://community.example/assets/a.png' && $created['wish']['votes'] === 0, [$status, $created]);
    check('submit: meta today_count incremented', ($created['meta']['today_count'] ?? -1) === 1 && $created['meta']['day_limit'] === 3, $created['meta'] ?? null);

    // Another member's submit; ensure titles independent.
    [, $createdBob] = callHandler(SubmitWishController::class, 'POST', [], ['title' => '帖子里的 PDF 附件能直接预览', 'description' => '不用下载就能翻页看论文或补充材料。'], $bob);
    $w2 = $createdBob['wish']['id'];
    [, $createdBob2] = callHandler(SubmitWishController::class, 'POST', [], ['title' => '手机上看论坛更顺手一点', 'description' => '手机上编辑器和标签选择有点挤，希望能更顺手。'], $bob);
    $w3 = $createdBob2['wish']['id'];

    // Pending privacy: public state excludes pending; owner sees own pending in `mine`; others don't.
    [, $publicGuest] = callHandler(ListWishesController::class, 'GET', [], [], $guest);
    [, $publicAlice] = callHandler(ListWishesController::class, 'GET', [], [], $alice);
    [, $publicBob] = callHandler(ListWishesController::class, 'GET', [], [], $bob);
    [, $publicAdmin] = callHandler(ListWishesController::class, 'GET', [], [], $admin);
    check('pending: public list hides pending for everyone', $publicGuest['wishes'] === [] && $publicAlice['wishes'] === [] && $publicAdmin['wishes'] === []);
    check('pending: owner sees own pending only', count($publicAlice['mine']) === 1 && $publicAlice['mine'][0]['id'] === $w1 && count($publicBob['mine']) === 2);
    check('pending: other members and guests cannot see pending', $publicGuest['mine'] === [] && $publicBob['mine'] !== [] && ! in_array($w1, array_column($publicBob['mine'], 'id'), true));
    check('pending: meta actor identity for member', $publicAlice['meta']['actor']['id'] === 10 && $publicAlice['meta']['actor']['name'] === '陈予安' && $publicAlice['meta']['actor']['can_manage'] === false && $publicAlice['meta']['today_count'] === 1, $publicAlice['meta']);

    // Admin state / all admin endpoints are Admin-group only (W726): non-admins are 403 even if a permission were granted.
    [$status, $err] = callHandler(AdminStateController::class, 'GET', [], [], $guest);
    check('admin: guest 401', $status === 401 && $err['error'] === 'AUTH_REQUIRED', [$status, $err]);
    [$status, $err] = callHandler(AdminStateController::class, 'GET', [], [], $alice);
    check('admin: member 403 FORBIDDEN', $status === 403 && $err['error'] === 'FORBIDDEN', [$status, $err]);
    [$status, $adminState] = callHandler(AdminStateController::class, 'GET', [], [], $admin);
    check('admin: admin sees pending queue', $status === 200 && count($adminState['pending']) === 3 && $adminState['meta']['actor']['can_manage'] === true && $adminState['meta']['actor']['is_admin'] === true, ['status' => $status, 'pending' => count($adminState['pending'] ?? [])]);
    [$status, $err] = callHandler(AdminStateController::class, 'GET', [], [], $moderator);
    check('admin: non-admin 403 even with explicit manage permission (Admin group only)', $status === 403 && $err['error'] === 'FORBIDDEN', [$status, $err]);

    // Daily limit: carol submits 3 today; 4th rejected; next Shanghai day allowed again.
    $carolWishIds = [];
    for ($i = 1; $i <= 3; $i++) {
        [$status, $createdCarol] = callHandler(SubmitWishController::class, 'POST', [], ['title' => "周以宁的愿望$i", 'description' => '这是周以宁的测试愿望说明'], $carol);
        $carolWishIds[] = $createdCarol['wish']['id'] ?? null;
    }
    check('daily limit: three submissions on the same Shanghai day succeed', count(array_filter($carolWishIds)) === 3 && $status === 200, $carolWishIds);
    [$status, $err] = callHandler(SubmitWishController::class, 'POST', [], ['title' => '第四条愿望', 'description' => '这条应该被每日限额拦住'], $carol);
    check('daily limit: fourth submission same day 422 DAILY_LIMIT', $status === 422 && $err['error'] === 'DAILY_LIMIT' && str_contains($err['message'], '3 条'), [$status, $err]);
    // yesterday's wish for carol does not count today; also verify normalization boundary at 15:59 vs 16:00 UTC
    $store->seedWish(['user_id' => 12, 'title' => '昨天的愿望', 'created_at' => '2026-12-27 15:00:00', 'updated_at' => '2026-12-27 15:00:00']);
    $service->setClock(new DateTimeImmutable('2026-12-28 15:59:00', $tzUtc)); // 23:59 Shanghai, still Dec 28
    [$status, $err] = callHandler(SubmitWishController::class, 'POST', [], ['title' => '第四条愿望', 'description' => '这条应该被每日限额拦住'], $carol);
    check('daily limit: boundary 23:59 Shanghai still blocked (yesterday rows ignored)', $status === 422 && $err['error'] === 'DAILY_LIMIT', [$status, $err]);
    $service->setClock(new DateTimeImmutable('2026-12-28 16:00:00', $tzUtc)); // 00:00 Dec 29 Shanghai
    [$status, $createdNextDay] = callHandler(SubmitWishController::class, 'POST', [], ['title' => '第二天的新愿望', 'description' => '新的一天可以再次提交愿望'], $carol);
    check('daily limit: 00:00 Shanghai next day allowed again', $status === 200 && ($createdNextDay['meta']['today_count'] ?? -1) === 1, [$status, $createdNextDay['meta'] ?? null]);
    // restore clock for the remaining tests
    $service->setClock($clock);
    $store->updateWish($carolWishIds[0], ['status' => 'pending']); // no-op marker (keeps rows pending)

    // ————————————————————————————————————————————————————————
    // 4. Approve / reject
    // ————————————————————————————————————————————————————————
    echo "== review ==\n";
    [$status, $err] = callHandler(ApproveWishController::class, 'POST', ['id' => (string) $w1], [], $bob);
    check('approve: non-manager 403', $status === 403 && $err['error'] === 'FORBIDDEN', [$status, $err]);
    [$status, $approved] = callHandler(ApproveWishController::class, 'POST', ['id' => (string) $w1], [], $admin);
    check('approve: pending → observing', $status === 200 && $approved['wish']['status'] === 'observing' && $approved['wish']['reject_reason'] === null && $approved['wish']['reviewed_by'] === 1 && ! empty($approved['wish']['reviewed_at']), [$status, $approved]);
    [$status, $err] = callHandler(ApproveWishController::class, 'POST', ['id' => (string) $w1], [], $admin);
    check('approve: non-pending 422 INVALID_STATUS', $status === 422 && $err['error'] === 'INVALID_STATUS', [$status, $err]);

    [$status, $err] = callHandler(RejectWishController::class, 'POST', ['id' => (string) $w3], ['reason' => '   '], $admin);
    check('reject: empty reason 422 INVALID_REASON', $status === 422 && $err['error'] === 'INVALID_REASON', [$status, $err]);
    [$status, $rejected] = callHandler(RejectWishController::class, 'POST', ['id' => (string) $w3], ['reason' => '与既有公告重复，暂不单独排期。'], $admin);
    check('reject: pending → rejected with public reason', $status === 200 && $rejected['wish']['status'] === 'rejected' && $rejected['wish']['reject_reason'] === '与既有公告重复，暂不单独排期。', [$status, $rejected]);
    // Bob's other wish (w2) approve for later status tests
    [, $approved2] = callHandler(ApproveWishController::class, 'POST', ['id' => (string) $w2], [], $admin);
    check('approve: second wish observing', $approved2['wish']['status'] === 'observing');

    // Public list now has w1 (observing) and w3 (rejected); pending w2? no w2 approved too. carol pending remain hidden.
    [, $publicNow] = callHandler(ListWishesController::class, 'GET', [], [], $guest);
    $publicIds = array_column($publicNow['wishes'], 'id');
    check('public list: includes observing + rejected public wishes, excludes pending', in_array($w1, $publicIds, true) && in_array($w3, $publicIds, true) && in_array($w2, $publicIds, true) && ! in_array($carolWishIds[0], $publicIds, true), $publicIds);

    // ————————————————————————————————————————————————————————
    // 5. Votes (one per user per wish; cancel; guests; pending/merged rejected)
    // ————————————————————————————————————————————————————————
    echo "== votes ==\n";
    [$status, $err] = callHandler(CastVoteController::class, 'POST', ['id' => (string) $w1], [], $guest);
    check('vote: guest 401', $status === 401 && $err['error'] === 'AUTH_REQUIRED', [$status, $err]);
    [$status, $voted] = callHandler(CastVoteController::class, 'POST', ['id' => (string) $w1], [], $alice);
    check('vote: member votes → count 1 voted true', $status === 200 && $voted === ['id' => $w1, 'votes' => 1, 'voted' => true], [$status, $voted]);
    [, $votedAgain] = callHandler(CastVoteController::class, 'POST', ['id' => (string) $w1], [], $alice);
    check('vote: repeated POST idempotent (still 1)', $votedAgain === ['id' => $w1, 'votes' => 1, 'voted' => true], $votedAgain);
    [, $votedBob] = callHandler(CastVoteController::class, 'POST', ['id' => (string) $w1], [], $bob);
    check('vote: second member → count 2', $votedBob['votes'] === 2 && $votedBob['voted'] === true, $votedBob);
    [, $publicVotes] = callHandler(ListWishesController::class, 'GET', [], [], $alice);
    $w1Dto = array_values(array_filter($publicVotes['wishes'], static fn ($w) => $w['id'] === $w1))[0];
    check('vote: public DTO has votes 2 and voted true for alice', $w1Dto['votes'] === 2 && $w1Dto['voted'] === true, ['votes' => $w1Dto['votes'], 'voted' => $w1Dto['voted']]);
    [, $removed] = callHandler(RemoveVoteController::class, 'DELETE', ['id' => (string) $w1], [], $alice);
    check('vote: cancel removes vote → count 1 voted false', $removed === ['id' => $w1, 'votes' => 1, 'voted' => false], $removed);
    [, $removedAgain] = callHandler(RemoveVoteController::class, 'DELETE', ['id' => (string) $w1], [], $alice);
    check('vote: repeated DELETE idempotent', $removedAgain === ['id' => $w1, 'votes' => 1, 'voted' => false], $removedAgain);
    [$status, $err] = callHandler(CastVoteController::class, 'POST', ['id' => (string) $carolWishIds[0]], [], $alice);
    check('vote: pending wish 404', $status === 404 && $err['error'] === 'WISH_NOT_FOUND', [$status, $err]);
    [$status, $err] = callHandler(CastVoteController::class, 'POST', ['id' => '99999'], [], $alice);
    check('vote: missing wish 404', $status === 404 && $err['error'] === 'WISH_NOT_FOUND', [$status, $err]);
    [$status, $err] = callHandler(CastVoteController::class, 'POST', ['id' => 'abc'], [], $alice);
    check('vote: malformed id 400 INVALID_ID', $status === 400 && $err['error'] === 'INVALID_ID', [$status, $err]);
    [, $votedRejected] = callHandler(CastVoteController::class, 'POST', ['id' => (string) $w3], [], $alice);
    check('vote: rejected public wish is votable', $votedRejected['votes'] === 1 && $votedRejected['voted'] === true, $votedRejected);

    // ————————————————————————————————————————————————————————
    // 6. Status changes ↔ progress sync
    // ————————————————————————————————————————————————————————
    echo "== status ↔ progress ==\n";
    [$status, $updated] = callHandler(UpdateWishController::class, 'PATCH', ['id' => (string) $w1], ['status' => 'planned'], $admin);
    check('status: observing → planned', $status === 200 && $updated['wish']['status'] === 'planned' && $updated['wish']['reject_reason'] === null, [$status, $updated['wish']['status'] ?? null]);
    $linked = array_values(array_filter($store->allProgress(), static fn ($p) => $p['wish_id'] === $w1));
    check('status: planned creates exactly one linked progress item (top-level, planned)', count($linked) === 1 && $linked[0]['status'] === 'planned' && $linked[0]['parent_id'] === null && $linked[0]['title'] === '在论坛里加一个愿望清单和开发进度', $linked);
    $pW1 = $linked[0]['id'];

    [, $updated] = callHandler(UpdateWishController::class, 'PATCH', ['id' => (string) $w1], ['status' => 'in_progress'], $admin);
    [$pRow] = array_values(array_filter($store->allProgress(), static fn ($p) => $p['wish_id'] === $w1));
    check('status: planned → in_progress updates the same progress item', $updated['wish']['status'] === 'in_progress' && $pRow['id'] === $pW1 && $pRow['status'] === 'in_progress' && count(array_filter($store->allProgress(), static fn ($p) => $p['wish_id'] === $w1)) === 1, $pRow);
    [, $updated] = callHandler(UpdateWishController::class, 'PATCH', ['id' => (string) $w1], ['status' => 'shipped'], $admin);
    [$pRow] = array_values(array_filter($store->allProgress(), static fn ($p) => $p['wish_id'] === $w1));
    check('status: shipped → progress done', $updated['wish']['status'] === 'shipped' && $pRow['status'] === 'done', $pRow['status'] ?? $pRow);

    [$status, $err] = callHandler(UpdateWishController::class, 'PATCH', ['id' => (string) $w1], ['status' => 'rejected'], $admin);
    check('status: rejected without reason 422 INVALID_REASON', $status === 422 && $err['error'] === 'INVALID_REASON', [$status, $err]);
    [$status, $updated] = callHandler(UpdateWishController::class, 'PATCH', ['id' => (string) $w1], ['status' => 'rejected', 'reject_reason' => '重复建议，合并到其他愿望。'], $admin);
    $stillLinked = array_values(array_filter($store->allProgress(), static fn ($p) => $p['wish_id'] === $w1));
    check('status: shipped → rejected removes linked progress item', $status === 200 && $updated['wish']['status'] === 'rejected' && $updated['wish']['reject_reason'] === '重复建议，合并到其他愿望。' && $stillLinked === [], ['status' => $status, 'remaining' => $stillLinked]);

    [$status, $err] = callHandler(UpdateWishController::class, 'PATCH', ['id' => (string) $w1], ['status' => 'observing', 'reject_reason' => 'should clear'], $admin);
    $refetched = $store->findWish($w1);
    check('status: → observing clears reject_reason', $status === 200 && $refetched['status'] === 'observing' && $refetched['reject_reason'] === null, [$status, $refetched['status'], $refetched['reject_reason']]);
    [, $updated] = callHandler(UpdateWishController::class, 'PATCH', ['id' => (string) $w1], ['status' => 'planned'], $admin);
    $relinked = array_values(array_filter($store->allProgress(), static fn ($p) => $p['wish_id'] === $w1));
    check('status: observing → planned recreates one progress item', count($relinked) === 1 && $relinked[0]['status'] === 'planned', $relinked);

    [$status, $err] = callHandler(UpdateWishController::class, 'PATCH', ['id' => (string) $carolWishIds[0]], ['status' => 'planned'], $admin);
    check('status: pending wish cannot be PATCHed (use approve/reject)', $status === 422 && $err['error'] === 'INVALID_STATUS', [$status, $err]);
    [$status, $err] = callHandler(UpdateWishController::class, 'PATCH', ['id' => (string) $w1], ['status' => 'pending'], $admin);
    check('status: cannot set pending directly', $status === 422 && $err['error'] === 'INVALID_STATUS', [$status, $err]);
    [$status, $err] = callHandler(UpdateWishController::class, 'PATCH', ['id' => (string) $w1], ['status' => 'bogus'], $admin);
    check('status: unknown status rejected', $status === 422 && $err['error'] === 'INVALID_STATUS', [$status, $err]);

    // ————————————————————————————————————————————————————————
    // 7. Merge / unmerge
    // ————————————————————————————————————————————————————————
    echo "== merge ==\n";
    [$status, $err] = callHandler(MergeWishController::class, 'POST', ['id' => (string) $w2], ['into_id' => $w2], $admin);
    check('merge: cannot merge into self', $status === 422 && $err['error'] === 'INVALID_MERGE', [$status, $err]);
    [$status, $err] = callHandler(MergeWishController::class, 'POST', ['id' => (string) $w1], ['into_id' => $w2], $bob);
    check('merge: non-manager 403', $status === 403 && $err['error'] === 'FORBIDDEN', [$status, $err]);
    [$status, $merged] = callHandler(MergeWishController::class, 'POST', ['id' => (string) $w2], ['into_id' => $w1], $admin);
    check('merge: source marked merged_into_id, kept in admin state', $status === 200 && $merged['wish']['merged_into_id'] === $w1, [$status, $merged['wish']['merged_into_id'] ?? null]);
    [, $publicAfterMerge] = callHandler(ListWishesController::class, 'GET', [], [], $guest);
    $idsAfterMerge = array_column($publicAfterMerge['wishes'], 'id');
    check('merge: merged wish hidden from public list', ! in_array($w2, $idsAfterMerge, true) && in_array($w1, $idsAfterMerge, true), $idsAfterMerge);
    [$status, $adminAfterMerge] = callHandler(AdminStateController::class, 'GET', [], [], $admin);
    $adminW2 = array_values(array_filter($adminAfterMerge['wishes'], static fn ($w) => $w['id'] === $w2))[0] ?? null;
    check('merge: admin state still lists the merged source with pointer', $adminW2 !== null && $adminW2['merged_into_id'] === $w1, $adminW2);
    [$status, $err] = callHandler(CastVoteController::class, 'POST', ['id' => (string) $w2], [], $alice);
    check('merge: merged wish cannot be voted on (404)', $status === 404 && $err['error'] === 'WISH_NOT_FOUND', [$status, $err]);
    [$status, $err] = callHandler(MergeWishController::class, 'POST', ['id' => (string) $w1], ['into_id' => $w2], $admin);
    check('merge: cannot merge into an already-merged target', $status === 422 && $err['error'] === 'INVALID_MERGE', [$status, $err]);
    [$status, $err] = callHandler(MergeWishController::class, 'POST', ['id' => (string) $carolWishIds[0], 'into_id' => $w1], [], $admin);
    check('merge: pending source cannot be merged', $status === 422 && $err['error'] === 'INVALID_MERGE', [$status, $err]);
    [$status, $err] = callHandler(UpdateWishController::class, 'PATCH', ['id' => (string) $w2], ['status' => 'planned'], $admin);
    check('merge: merged wish cannot change status until unmerged', $status === 422 && $err['error'] === 'INVALID_STATUS', [$status, $err]);

    [$status, $unmerged] = callHandler(UnmergeWishController::class, 'DELETE', ['id' => (string) $w2], [], $admin);
    check('unmerge: clears merged_into_id', $status === 200 && $unmerged['wish']['merged_into_id'] === null, [$status, $unmerged['wish']['merged_into_id'] ?? null]);
    [, $publicAfterUnmerge] = callHandler(ListWishesController::class, 'GET', [], [], $guest);
    check('unmerge: wish is public again', in_array($w2, array_column($publicAfterUnmerge['wishes'], 'id'), true));

    // ————————————————————————————————————————————————————————
    // 8. Progress admin CRUD + tree rules + delete cascade
    // ————————————————————————————————————————————————————————
    echo "== progress admin ==\n";
    [$status, $err] = callHandler(CreateProgressController::class, 'POST', [], ['title' => '新官方计划', 'status' => 'planned'], $alice);
    check('progress create: non-manager 403', $status === 403 && $err['error'] === 'FORBIDDEN', [$status, $err]);
    [$status, $err] = callHandler(CreateProgressController::class, 'POST', [], ['title' => '新官方计划', 'status' => 'nope'], $admin);
    check('progress create: invalid status 422', $status === 422 && $err['error'] === 'INVALID_STATUS', [$status, $err]);
    [$status, $err] = callHandler(CreateProgressController::class, 'POST', [], ['title' => 'x', 'status' => 'planned'], $admin);
    check('progress create: too-short title 422', $status === 422 && $err['error'] === 'INVALID_TITLE', [$status, $err]);
    [$status, $createdTop] = callHandler(CreateProgressController::class, 'POST', [], ['title' => '官方自定项：邮件周报摘要', 'note' => '每周整理进展', 'status' => 'unscheduled'], $admin);
    $topId = $createdTop['item']['id'] ?? null;
    check('progress create: top-level item', $status === 200 && $topId !== null && $createdTop['item']['parent_id'] === null && $createdTop['item']['status'] === 'unscheduled' && $createdTop['item']['position'] > 6, [$status, $createdTop['item'] ?? null]);
    [$status, $createdChild] = callHandler(CreateProgressController::class, 'POST', [], ['title' => '子项：聚焦态颜色统一', 'status' => 'planned', 'parent_id' => $seedParent], $admin);
    $childId = $createdChild['item']['id'] ?? null;
    check('progress create: child under a top-level 大类', $status === 200 && $childId !== null && $createdChild['item']['parent_id'] === $seedParent && $createdChild['item']['position'] > 5, [$status, $createdChild['item'] ?? null]);
    [$status, $err] = callHandler(CreateProgressController::class, 'POST', [], ['title' => '三级子项', 'status' => 'planned', 'parent_id' => $childId], $admin);
    check('progress create: third level rejected', $status === 422 && $err['error'] === 'INVALID_PARENT', [$status, $err]);
    [$status, $err] = callHandler(CreateProgressController::class, 'POST', [], ['title' => '孤儿条目', 'status' => 'planned', 'parent_id' => 9999], $admin);
    check('progress create: missing parent rejected', $status === 422 && $err['error'] === 'INVALID_PARENT', [$status, $err]);
    [$status, $err] = callHandler(CreateProgressController::class, 'POST', [], ['title' => '坏父项', 'status' => 'planned', 'parent_id' => 'abc'], $admin);
    check('progress create: malformed parent rejected', $status === 422 && $err['error'] === 'INVALID_PARENT', [$status, $err]);

    // update: title/note/status, reparent, guards
    [$status, $upd] = callHandler(UpdateProgressController::class, 'PATCH', ['id' => (string) $topId], ['title' => '官方自定项：邮件周报摘要 v2', 'note' => '每周整理进展（修订）', 'status' => 'planned'], $admin);
    check('progress update: title/note/status', $status === 200 && $upd['item']['title'] === '官方自定项：邮件周报摘要 v2' && $upd['item']['status'] === 'planned', $upd['item'] ?? null);
    [$status, $err] = callHandler(UpdateProgressController::class, 'PATCH', ['id' => (string) $seedParent], ['parent_id' => $topId], $admin);
    check('progress update: 大类 with children cannot move under another 大类', $status === 422 && $err['error'] === 'PARENT_NOT_ALLOWED', [$status, $err]);
    [$status, $err] = callHandler(UpdateProgressController::class, 'PATCH', ['id' => (string) $seedOther], ['parent_id' => $seedOther], $admin);
    check('progress update: self parent rejected', $status === 422 && $err['error'] === 'INVALID_PARENT', [$status, $err]);
    [$status, $err] = callHandler(UpdateProgressController::class, 'PATCH', ['id' => (string) $topId], ['parent_id' => $seedChildren[0]], $admin);
    check('progress update: cannot move under a child (depth > 2)', $status === 422 && $err['error'] === 'INVALID_PARENT', [$status, $err]);
    [$status, $moved] = callHandler(UpdateProgressController::class, 'PATCH', ['id' => (string) $topId], ['parent_id' => $seedParent], $admin);
    check('progress update: leaf top-level can become a child', $status === 200 && $moved['item']['parent_id'] === $seedParent, $moved['item'] ?? null);
    [$status, $backTop] = callHandler(UpdateProgressController::class, 'PATCH', ['id' => (string) $topId], ['parent_id' => null], $admin);
    check('progress update: child can be moved back to top level', $status === 200 && $backTop['item']['parent_id'] === null, $backTop['item'] ?? null);

    // progress → wish sync: linked item (w1's) status changes drive wish status
    [, $progressBefore] = callHandler(ListProgressController::class, 'GET', [], [], $guest);
    $linkedW1 = array_values(array_filter($progressBefore['progress'], static fn ($p) => $p['wish_id'] === $w1))[0];
    callHandler(UpdateProgressController::class, 'PATCH', ['id' => (string) $linkedW1['id']], ['status' => 'in_progress'], $admin);
    check('progress update: linked wish → in_progress', $store->findWish($w1)['status'] === 'in_progress');
    callHandler(UpdateProgressController::class, 'PATCH', ['id' => (string) $linkedW1['id']], ['status' => 'done'], $admin);
    check('progress update: linked wish shipped when item done', $store->findWish($w1)['status'] === 'shipped');
    callHandler(UpdateProgressController::class, 'PATCH', ['id' => (string) $linkedW1['id']], ['status' => 'unscheduled'], $admin);
    check('progress update: linked wish back to planned for unscheduled', $store->findWish($w1)['status'] === 'planned');

    // deleting a child only removes the child
    $beforeCount = count($store->allProgress());
    [$status, $delChild] = callHandler(DeleteProgressController::class, 'DELETE', ['id' => (string) $childId], [], $admin);
    check('progress delete: child deleted, parent stays', $status === 200 && $delChild['deleted'] === 1 && count($store->allProgress()) === $beforeCount - 1 && $store->findProgress($seedParent) !== null, [$status, $delChild['deleted'] ?? null]);

    // deleting a 大类 cascades its children; linked wishes in in_progress/shipped fall back to planned
    $parentWithLinked = $seedParent;
    // Add a linked leaf as a child of the seeded 大类 to prove cascade + wish fallback.
    $w2Row = $store->findWish($w2);
    $store->updateWish($w2, ['status' => 'in_progress']);
    $store->insertProgress(['title' => $w2Row['title'], 'note' => $w2Row['description'], 'status' => 'in_progress', 'parent_id' => $parentWithLinked, 'wish_id' => $w2, 'position' => 20, 'created_by' => 1, 'seed_key' => null, 'created_at' => WishRules::nowUtc($clock), 'updated_at' => WishRules::nowUtc($clock)]);
    $countBeforeDeleteParent = count($store->allProgress());
    [$status, $delParent] = callHandler(DeleteProgressController::class, 'DELETE', ['id' => (string) $parentWithLinked], [], $admin);
    // parent + 4 seeded children + 1 linked child = 6 rows
    check('progress delete: 大类 cascades children', $status === 200 && $delParent['deleted'] === 6 && $store->findProgress($parentWithLinked) === null && $store->findProgress($seedChildren[0]) === null && count($store->allProgress()) === $countBeforeDeleteParent - 6, ['deleted' => $delParent['deleted'] ?? null, 'left' => count($store->allProgress())]);
    check('progress delete: linked wish in_progress falls back to planned', $store->findWish($w2)['status'] === 'planned' && ($delParent['wishes_updated'] ?? null) === 1, ['status' => $store->findWish($w2)['status'], 'updated' => $delParent['wishes_updated'] ?? null]);
    [$status, $err] = callHandler(DeleteProgressController::class, 'DELETE', ['id' => (string) $parentWithLinked], [], $admin);
    check('progress delete: missing id 404 PROGRESS_NOT_FOUND', $status === 404 && $err['error'] === 'PROGRESS_NOT_FOUND', [$status, $err]);

    // deleting a linked top-level leaf for a shipped wish → wish back to planned
    [, $updated] = callHandler(UpdateWishController::class, 'PATCH', ['id' => (string) $w2], ['status' => 'shipped'], $admin);
    $w2Item = array_values(array_filter($store->allProgress(), static fn ($p) => $p['wish_id'] === $w2))[0];
    [$status, $delTop] = callHandler(DeleteProgressController::class, 'DELETE', ['id' => (string) $w2Item['id']], [], $admin);
    check('progress delete: linked top-level item for shipped wish → wish planned', $status === 200 && $delTop['deleted'] === 1 && $store->findWish($w2)['status'] === 'planned', ['deleted' => $delTop['deleted'] ?? null, 'wish' => $store->findWish($w2)['status']]);

    // ————————————————————————————————————————————————————————
    // 9. Final state sanity: admin can edit remaining items, public DTO shape
    // ————————————————————————————————————————————————————————
    echo "== final ==\n";
    [, $finalPublic] = callHandler(ListWishesController::class, 'GET', [], [], $bob);
    $sample = array_values(array_filter($finalPublic['wishes'], static fn ($w) => $w['id'] === $w1))[0] ?? null;
    $keys = ['id', 'title', 'description', 'status', 'reject_reason', 'merged_into_id', 'submitter_id', 'submitter_name', 'submitter_avatar', 'votes', 'voted', 'created_at', 'updated_at'];
    check('public DTO: expected keys + ISO timestamps + no reviewer leak', $sample !== null && array_diff($keys, array_keys($sample)) === [] && str_ends_with($sample['created_at'], 'Z') && ! array_key_exists('reviewed_by', $sample), $sample === null ? null : array_keys($sample));
    [, $finalAdmin] = callHandler(AdminStateController::class, 'GET', [], [], $admin);
    check('admin state: pending queue only has pending wishes', count(array_filter($finalAdmin['pending'], static fn ($w) => $w['status'] !== 'pending')) === 0 && count($finalAdmin['pending']) >= 1);
    check('admin state: includes reviewer fields for non-pending wishes', array_key_exists('reviewed_by', $finalAdmin['wishes'][0] ?? []));

    // ————————————————————————————————————————————————————————
    // 10. W729 AI pre-publication review (flarum/ai systemFeature bridge)
    // ————————————————————————————————————————————————————————
    echo "\n== ai review: pure rules & prompt ==\n";

    final class ArrayAiSettings implements AiReviewSettingsStore
    {
        public function __construct(public array $data = [])
        {
        }

        public function get(string $key): ?string
        {
            return array_key_exists($key, $this->data) ? (string) $this->data[$key] : null;
        }

        public function set(string $key, string $value): void
        {
            $this->data[$key] = $value;
        }

        public function delete(string $key): void
        {
            unset($this->data[$key]);
        }
    }

    class MemoryAiReviewStore implements AiReviewStore
    {
        public array $rows = [];
        public int $nextId = 1;

        public function log(array $row): array
        {
            $row['id'] = $this->nextId++;
            $row += ['category' => null, 'reason' => null, 'error_code' => null, 'error' => null, 'model' => null, 'connection' => null, 'latency_ms' => null, 'username' => null, 'title' => null, 'excerpt' => null, 'discussion_id' => null, 'user_id' => null, 'kind' => 'reply'];
            $this->rows[] = $row;

            return AiReviewService::formatLog($row);
        }

        public function recent(int $limit): array
        {
            return array_slice(array_reverse($this->rows), 0, $limit);
        }

        public function recentErrors(int $limit): array
        {
            $rows = array_values(array_filter(array_reverse($this->rows), static fn ($r) => in_array($r['result'], ['error', 'limit', 'unconfigured'], true)));

            return array_slice($rows, 0, $limit);
        }

        public function countSince(\DateTimeImmutable $since): int
        {
            $t = $since->getTimestamp();

            return count(array_filter($this->rows, static fn ($r) => ! empty($r['called']) && (strtotime($r['created_at'].' UTC') ?: 0) >= $t));
        }

        public function summarySince(\DateTimeImmutable $since): array
        {
            $t = $since->getTimestamp();
            $out = [];
            foreach ($this->rows as $r) {
                if ((strtotime($r['created_at'].' UTC') ?: 0) >= $t) {
                    $out[$r['result']] = ($out[$r['result']] ?? 0) + 1;
                }
            }

            return $out;
        }
    }

    final class ScriptedReviewer implements AiReviewer
    {
        public array $calls = [];
        /** @var list<AiReviewOutcome|\Throwable> */
        public array $script;

        public function __construct(array $script = [])
        {
            $this->script = $script;
        }

        public function review(string $policy, string $kind, string $title, string $content, int $timeout): AiReviewOutcome
        {
            $this->calls[] = ['policy' => $policy, 'kind' => $kind, 'title' => $title, 'content' => $content, 'timeout' => $timeout];
            $next = array_shift($this->script);
            if ($next === null) {
                throw new \RuntimeException('ScriptedReviewer: no scripted outcome left');
            }
            if ($next instanceof \Throwable) {
                throw $next;
            }

            return $next;
        }
    }

    final class FakeInspector implements AiReviewInspector
    {
        public int $calls = 0;

        public function __construct(public array $result = [])
        {
        }

        public function inspect(): array
        {
            $this->calls++;

            return $this->result + ['available' => false, 'feature_enabled' => true, 'connection' => null, 'model' => null, 'reason' => 'mock'];
        }
    }

    final class ThrowingAiStore implements AiReviewStore
    {
        public function log(array $row): array
        {
            throw new \RuntimeException('db down');
        }

        public function recent(int $limit): array
        {
            return [];
        }

        public function recentErrors(int $limit): array
        {
            return [];
        }

        public function countSince(\DateTimeImmutable $since): int
        {
            throw new \RuntimeException('db down');
        }

        public function summarySince(\DateTimeImmutable $since): array
        {
            return [];
        }
    }

    /** @return array{0: AiReviewService, 1: ArrayAiSettings, 2: AiReviewStore, 3: ScriptedReviewer, 4: FakeInspector} */
    function makeAiService(?array $settings = null, ?array $script = null, ?AiReviewStore $store = null, ?array $inspector = null): array
    {
        $settingsStore = new ArrayAiSettings($settings ?? []);
        $store = $store ?? new MemoryAiReviewStore();
        $reviewer = new ScriptedReviewer($script ?? []);
        $inspectorObj = new FakeInspector($inspector ?? []);
        $service = new AiReviewService($settingsStore, $store, $reviewer, $inspectorObj, static function (): \DateTimeImmutable {
            return new \DateTimeImmutable($GLOBALS['aiNow'] ?? '2026-12-28 02:00:00', new \DateTimeZone('UTC'));
        });

        return [$service, $settingsStore, $store, $reviewer, $inspectorObj];
    }

    /** @return array{0: int, 1: mixed} */
    function callAiHandler(string $class, string $method, array $body, ?User $actor, AiReviewService $aiService): array
    {
        $handler = new $class($aiService);
        $response = $handler->handle(new FakeRequest($method, [], $body, $actor));

        return [$response->status, $response->data];
    }

    $defaultPrompt = AiReviewRules::defaultPrompt();
    check('ai rules: default prompt covers all 8 categories + academic protection + JSON', strlen($defaultPrompt) > 200 && strlen($defaultPrompt) <= AiReviewRules::MAX_PROMPT_LENGTH
        && str_contains($defaultPrompt, '违法违规') && str_contains($defaultPrompt, '色情低俗') && str_contains($defaultPrompt, '暴力恐怖')
        && str_contains($defaultPrompt, '人身攻击') && str_contains($defaultPrompt, '广告引流') && str_contains($defaultPrompt, '诈骗')
        && str_contains($defaultPrompt, '隐私泄露') && str_contains($defaultPrompt, '恶意灌水')
        && str_contains($defaultPrompt, '不要误拦正常的学术讨论与科研用语') && str_contains($defaultPrompt, 'compliant') && str_contains($defaultPrompt, 'category') && str_contains($defaultPrompt, 'reason'));
    check('ai rules: defaults enabled + daily limit 300 + timeout 8 + 1 retry', AiReviewRules::defaults()['enabled'] === true && AiReviewRules::DEFAULT_DAILY_LIMIT === 300 && AiReviewRules::DEFAULT_TIMEOUT === 8 && AiReviewRules::MAX_RETRIES === 1 && AiReviewRules::FEATURE_KEY === 'werden-science-theme.ai-review');
    check('ai rules: parseEnabled null→true, 0/off→false, on→true, garbage→default', AiReviewRules::parseEnabled(null) === true && AiReviewRules::parseEnabled('0') === false && AiReviewRules::parseEnabled('off') === false && AiReviewRules::parseEnabled('on') === true && AiReviewRules::parseEnabled(false) === false);
    check('ai rules: daily limit bounds 1–5000', AiReviewRules::normalizeDailyLimit('300') === 300 && AiReviewRules::normalizeDailyLimit(1) === 1 && AiReviewRules::normalizeDailyLimit(5000) === 5000 && (function (): bool {
        try { AiReviewRules::normalizeDailyLimit(0); return false; } catch (\InvalidArgumentException) { return true; }
    })() && (function (): bool {
        try { AiReviewRules::normalizeDailyLimit(5001); return false; } catch (\InvalidArgumentException) { return true; }
    })() && (function (): bool {
        try { AiReviewRules::normalizeDailyLimit('abc'); return false; } catch (\InvalidArgumentException) { return true; }
    })());
    check('ai rules: timeout bounds 3–30', AiReviewRules::normalizeTimeout(3) === 3 && AiReviewRules::normalizeTimeout('30') === 30 && (function (): bool {
        try { AiReviewRules::normalizeTimeout(2); return false; } catch (\InvalidArgumentException) { return true; }
    })() && (function (): bool {
        try { AiReviewRules::normalizeTimeout(31); return false; } catch (\InvalidArgumentException) { return true; }
    })());
    $normPrompt = AiReviewRules::normalizePrompt("  \r\n 自定义 提示词 \r\n ");
    check('ai rules: prompt trims/normalizes newlines + length bounds', $normPrompt === "自定义 提示词" && (function (): bool {
        try { AiReviewRules::normalizePrompt('   '); return false; } catch (\InvalidArgumentException) { return true; }
    })() && (function (): bool {
        try { AiReviewRules::normalizePrompt(str_repeat('a', AiReviewRules::MAX_PROMPT_LENGTH + 1)); return false; } catch (\InvalidArgumentException) { return true; }
    })() && mb_strlen(AiReviewRules::normalizePrompt(str_repeat('a', AiReviewRules::MAX_PROMPT_LENGTH))) === 4000);
    check('ai rules: compact/truncate/labels', AiReviewRules::compact(" A   B\n C ", 10) === 'A B C' && AiReviewRules::truncate('abcdef', 3) === 'abc' && AiReviewRules::resultLabel('rejected') === '驳回' && AiReviewRules::resultLabel('error') === '错误放行' && AiReviewRules::kindLabel('discussion') === '新主题' && AiReviewRules::kindLabel('reply') === '回复');
    $featureEntry = AiReviewRules::defaultFeatureEntry();
    check('ai rules: default flarum-ai feature entry enabled with temperature 0 / max_tokens 300', $featureEntry['enabled'] === true && $featureEntry['temperature'] === 0 && $featureEntry['max_tokens'] === 300 && array_key_exists('daily_tokens', $featureEntry) && $featureEntry['connection'] === null && $featureEntry['model'] === null);

    echo "\n== ai review: response parser & agent prompt ==\n";
    $p = AiReviewResponseParser::parse('{"compliant":true,"category":"无","reason":"正常学术讨论"}');
    check('parser: pass JSON', ($p['ok'] ?? false) === true && $p['compliant'] === true && $p['category'] === '无' && $p['reason'] === '正常学术讨论');
    $p = AiReviewResponseParser::parse("审查结果如下：\n```json\n{\"compliant\": false, \"category\": \"广告引流\", \"reason\": \"包含微信号与代写广告\"}\n```");
    check('parser: tolerates markdown fence + prose (reject)', ($p['ok'] ?? false) === true && $p['compliant'] === false && $p['category'] === '广告引流' && $p['reason'] === '包含微信号与代写广告');
    $p = AiReviewResponseParser::parse('{"compliant":"false","category":"恶意灌水","reason":"重复粘贴刷屏"}');
    check('parser: string boolean false accepted', ($p['ok'] ?? false) === true && $p['compliant'] === false);
    $p = AiReviewResponseParser::parse('{"compliant":true}');
    check('parser: pass defaults category 无 / reason 内容合规', ($p['ok'] ?? false) === true && $p['compliant'] === true && $p['category'] === '无' && $p['reason'] === '内容合规');
    check('parser: empty / non-JSON rejected', (AiReviewResponseParser::parse('')['ok'] ?? true) === false && (AiReviewResponseParser::parse('not json')['ok'] ?? true) === false);
    check('parser: missing compliant rejected', (AiReviewResponseParser::parse('{"category":"x","reason":"y"}')['ok'] ?? true) === false);
    check('parser: non-boolean compliant rejected', (AiReviewResponseParser::parse('{"compliant":"maybe","category":"x","reason":"y"}')['ok'] ?? true) === false);
    check('parser: reject without category/reason rejected', (AiReviewResponseParser::parse('{"compliant":false}')['ok'] ?? true) === false);
    $long = AiReviewResponseParser::parse(json_encode(['compliant' => false, 'category' => str_repeat('类', 200), 'reason' => str_repeat('由', 500)], JSON_UNESCAPED_UNICODE));
    check('parser: long category/reason truncated', ($long['ok'] ?? false) === true && mb_strlen($long['category']) <= 80 && mb_strlen($long['reason']) <= AiReviewRules::REASON_STORED_LENGTH);
    $agent = new ComplianceReviewAgent('自定义政策 POLICY');
    $instr = $agent->instructions();
    check('agent: instructions include policy + JSON-only output rules', str_contains($instr, '自定义政策 POLICY') && str_contains($instr, '只输出一个 JSON 对象') && str_contains($instr, 'compliant') && str_contains($instr, '不要 markdown 代码块'));
    $up = ComplianceReviewAgent::userPrompt('discussion', '量子纠错讨论', '这里讨论表面码的阈值与实验进展。');
    check('agent: userPrompt wraps title/content as untrusted for new discussion', str_contains($up, '新主题（标题 + 首帖正文）') && str_contains($up, '量子纠错讨论') && str_contains($up, '表面码') && str_contains($up, '不可信用户内容'));
    $upReply = ComplianceReviewAgent::userPrompt('reply', '', '回复正文：同意楼上的实验设计。');
    check('agent: userPrompt reply omits empty title', str_contains($upReply, '回复') && ! str_contains($upReply, '主题标题') && str_contains($upReply, '同意楼上'));

    echo "\n== ai review: settings / state / official sync ==\n";
    $GLOBALS['aiNow'] = '2026-12-28 02:00:00'; // 10:00 Asia/Shanghai
    $member = new User(10, 'alice', 'Alice');
    $admin = new User(1, 'werden', 'Werden 团队', null, true, ['*']);
    $mod = new User(13, 'mod1', 'Mod 1', null, false, ['discussion.hide']);
    $mod2 = new User(14, 'mod2', 'Mod 2', null, false, ['post.hide']);
    $guest = new User(null);

    [$aiSvc, $aiSettings, $aiStore, $aiReviewer, $aiInspector] = makeAiService([], [], null, ['available' => true, 'connection' => 'deepseek', 'model' => 'deepseek-chat', 'reason' => null]);
    $st = $aiSvc->state();
    check('state: defaults (enabled=true, daily_limit=300, timeout=8, default prompt)', $st['settings']['enabled'] === true && $st['settings']['daily_limit'] === 300 && $st['settings']['timeout'] === 8 && $st['settings']['prompt'] === $defaultPrompt && $st['settings']['prompt_is_custom'] === false && $st['settings']['max_prompt_length'] === 4000 && $st['settings']['limits']['daily_limit'] === [1, 5000] && $st['settings']['limits']['timeout'] === [3, 30]);
    check('state: today empty summary has 5 zero buckets + secret-free ai status from inspector', $st['today']['calls'] === 0 && $st['today']['limit'] === 300 && $st['today']['remaining'] === 300 && $st['today']['summary'] === ['passed' => 0, 'rejected' => 0, 'error' => 0, 'limit' => 0, 'unconfigured' => 0] && $st['today']['date'] === '2026-12-28' && $st['ai']['available'] === true && $st['ai']['connection'] === 'deepseek' && $st['ai']['model'] === 'deepseek-chat' && $st['logs'] === [] && $st['recent_errors'] === [] && $aiInspector->calls === 1);
    check('state: feature key + labels exposed for admin UI', $st['feature_key'] === 'werden-science-theme.ai-review' && $st['labels']['results']['rejected'] === '驳回' && $st['labels']['kinds']['discussion'] === '新主题');

    $badInputs = [
        ['enabled' => 'maybe'],
        ['daily_limit' => 0],
        ['daily_limit' => 5001],
        ['daily_limit' => 'abc'],
        ['timeout' => 2],
        ['timeout' => 31],
        ['prompt' => '   '],
        ['prompt' => str_repeat('a', 4001)],
        [],
        ['unknown' => 1],
    ];
    $allRejected = true;
    foreach ($badInputs as $bad) {
        try {
            $aiSvc->updateSettings($bad);
            $allRejected = false;
        } catch (\InvalidArgumentException) {
            // expected
        }
    }
    check('settings: all invalid inputs rejected (422-ready) without partial writes', $allRejected && $aiSettings->data === []);

    $GLOBALS['aiNow'] = '2026-12-28 02:00:00';
    $existingFeatures = json_encode([
        'other.feature' => ['enabled' => true, 'connection' => 'other', 'model' => 'm', 'temperature' => 0.2, 'max_tokens' => 999],
        AiReviewRules::FEATURE_KEY => ['enabled' => true, 'connection' => 'deepseek', 'model' => 'deepseek-chat', 'daily_tokens' => 123456, 'temperature' => 0, 'max_tokens' => 300],
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    $aiSettings->data = [AiReviewRules::AI_FEATURES_SETTING => $existingFeatures];
    $st = $aiSvc->updateSettings(['enabled' => false, 'daily_limit' => 500, 'timeout' => 10, 'prompt' => '  自定义审查提示词：只输出 JSON {compliant, category, reason}  ']);
    $synced = json_decode($aiSettings->get(AiReviewRules::AI_FEATURES_SETTING), true);
    check('settings: valid update persisted (enabled off, 500, 10, custom prompt trimmed)', $aiSettings->get(AiReviewRules::SETTING_ENABLED) === '0' && $aiSettings->get(AiReviewRules::SETTING_DAILY_LIMIT) === '500' && $aiSettings->get(AiReviewRules::SETTING_TIMEOUT) === '10' && $aiSettings->get(AiReviewRules::SETTING_PROMPT) === '自定义审查提示词：只输出 JSON {compliant, category, reason}' && $st['settings']['enabled'] === false && $st['settings']['daily_limit'] === 500 && $st['settings']['timeout'] === 10 && $st['settings']['prompt_is_custom'] === true);
    check('settings: official flarum-ai features synced enabled=false, preserves connection/model/tokens and other features', $synced[AiReviewRules::FEATURE_KEY]['enabled'] === false && $synced[AiReviewRules::FEATURE_KEY]['connection'] === 'deepseek' && $synced[AiReviewRules::FEATURE_KEY]['model'] === 'deepseek-chat' && $synced[AiReviewRules::FEATURE_KEY]['daily_tokens'] === 123456 && $synced['other.feature']['enabled'] === true && $synced['other.feature']['max_tokens'] === 999);
    $st = $aiSvc->updateSettings(['enabled' => true]);
    $synced = json_decode($aiSettings->get(AiReviewRules::AI_FEATURES_SETTING), true);
    check('settings: re-enable syncs official feature enabled=true', $synced[AiReviewRules::FEATURE_KEY]['enabled'] === true && $st['settings']['enabled'] === true);
    $st = $aiSvc->updateSettings(['prompt' => $defaultPrompt]);
    check('settings: saving exact default prompt clears custom override', $aiSettings->get(AiReviewRules::SETTING_PROMPT) === null && $st['settings']['prompt_is_custom'] === false && $st['settings']['prompt'] === $defaultPrompt);
    $aiSettings->set(AiReviewRules::SETTING_PROMPT, '临时自定义');
    $st = $aiSvc->resetPrompt();
    check('settings: resetPrompt deletes custom override', $aiSettings->get(AiReviewRules::SETTING_PROMPT) === null && $st['settings']['prompt'] === $defaultPrompt && $st['settings']['prompt_is_custom'] === false);
    $emptySettings = new ArrayAiSettings();
    $bareSvc = new AiReviewService($emptySettings, new MemoryAiReviewStore(), new ScriptedReviewer(), new FakeInspector());
    $bareSvc->updateSettings(['enabled' => true]);
    $created = json_decode($emptySettings->get(AiReviewRules::AI_FEATURES_SETTING), true);
    check('settings: missing features JSON creates our entry enabled=true with defaults', $created[AiReviewRules::FEATURE_KEY]['enabled'] === true && $created[AiReviewRules::FEATURE_KEY]['temperature'] === 0 && $created[AiReviewRules::FEATURE_KEY]['max_tokens'] === 300);

    echo "\n== ai review: review flow / exemptions / retry / limits ==\n";
    $GLOBALS['aiNow'] = '2026-12-28 02:00:00';
    [$svc, $sStore, $rStore, $reviewer] = makeAiService([], [AiReviewOutcome::passed('deepseek', 'deepseek-chat', 120)]);
    $discussionFinder = static function (int $id) {
        if ($id === 42) {
            return (object) ['id' => 42, 'title' => '量子纠错讨论', 'first_post_id' => null];
        }
        if ($id === 43) {
            return (object) ['id' => 43, 'title' => '实验复现求助', 'first_post_id' => 7];
        }

        return null;
    };
    $post = new CommentPost();
    $post->content = '这里讨论表面码的阈值与实验进展，附上论文链接。';
    $post->discussion_id = 42;
    $svc->guardPost($post, $member, [], $discussionFinder);
    check('flow: compliant reply/new discussion passes + logs once', count($rStore->rows) === 1 && $rStore->rows[0]['result'] === 'passed' && $rStore->rows[0]['called'] === true && count($reviewer->calls) === 1 && $reviewer->calls[0]['policy'] === $defaultPrompt && $reviewer->calls[0]['timeout'] === 8 && $reviewer->calls[0]['kind'] === 'discussion' && $reviewer->calls[0]['title'] === '量子纠错讨论');
    $row = $rStore->rows[0];
    check('flow: log captures author snapshot, kind, title, excerpt, connection/model, latency', $row['user_id'] === 10 && $row['username'] === 'alice' && $row['discussion_id'] === 42 && $row['kind'] === 'discussion' && $row['title'] === '量子纠错讨论' && str_contains($row['excerpt'], '表面码') && $row['model'] === 'deepseek-chat' && $row['connection'] === 'deepseek' && $row['latency_ms'] === 120 && $row['category'] === '无' && $row['reason'] === '内容合规' && $row['created_at'] === '2026-12-28 02:00:00');
    $formatted = AiReviewService::formatLog($row);
    check('flow: formatted log carries ISO created_at + result/kind labels', isset($formatted['result_label']) && $formatted['result_label'] === '通过' && $formatted['kind_label'] === '新主题' && str_ends_with((string) $formatted['created_at'], 'Z') && str_starts_with((string) $formatted['created_at'], '2026-12-28T02:00:00'));

    // reject → ValidationException blocks saving, message shown to user
    [$svcR, , $storeR] = makeAiService([], [AiReviewOutcome::rejected('广告引流', '包含微信号与代写广告，属站外引流', 'deepseek', 'deepseek-chat', 90)]);
    $postR = new CommentPost();
    $postR->content = '加微信 abc123 代写论文包过，还有刷单返现。';
    $postR->discussion_id = 43;
    $caught = null;
    try {
        $svcR->guardPost($postR, $member, [], $discussionFinder);
    } catch (ValidationException $e) {
        $caught = $e;
    }
    check('reject: guardPost throws Flarum ValidationException on content field', $caught instanceof ValidationException && array_key_exists('content', $caught->getAttributes()));
    check('reject: message is clear Chinese with category + reason', $caught !== null && str_contains($caught->getAttributes()['content'], '发布未通过 AI 合规审查（广告引流）') && str_contains($caught->getAttributes()['content'], '包含微信号与代写广告') && str_contains($caught->getAttributes()['content'], '请修改后重试。'));
    check('reject: log row result=rejected called=true with category/reason', count($storeR->rows) === 1 && $storeR->rows[0]['result'] === 'rejected' && $storeR->rows[0]['called'] === true && $storeR->rows[0]['category'] === '广告引流' && str_contains($storeR->rows[0]['reason'], '微信号'));

    // exemptions: admin, moderators (discussion.hide / post.hide), existing post edits, guests
    [$svcX, , $storeX, $revX] = makeAiService([], []);
    $postX = new CommentPost();
    $postX->content = '管理员发的公告内容';
    $svcX->guardPost($postX, $admin, [], $discussionFinder);
    $svcX->guardPost($postX, $mod, [], $discussionFinder);
    $svcX->guardPost($postX, $mod2, [], $discussionFinder);
    $postEdit = new CommentPost();
    $postEdit->exists = true;
    $postEdit->content = '编辑旧帖不应重审';
    $postEdit->discussion_id = 43;
    $svcX->guardPost($postEdit, $member, [], $discussionFinder);
    $svcX->guardPost($postX, $guest, [], $discussionFinder);
    check('exempt: admin / mods (discussion.hide, post.hide) / edit (exists) / guest never call AI nor log', count($revX->calls) === 0 && count($storeX->rows) === 0);
    $svcE = makeAiService([], [AiReviewOutcome::passed()])[0];
    $postEmpty = new CommentPost();
    $postEmpty->content = '   ';
    $svcE->guardPost($postEmpty, $member, [], $discussionFinder);
    check('exempt: empty content skipped without AI call', count($svcE->state()['logs']) === 0);

    // content fallback from event data + reply kind (discussion has first_post_id)
    [$svcF, , $storeF, $revF] = makeAiService([], [AiReviewOutcome::passed()]);
    $postF = new CommentPost();
    $postF->discussion_id = 43;
    $svcF->guardPost($postF, $member, ['attributes' => ['content' => '回复正文只在 data.attributes.content 里'], 'relationships' => ['discussion' => ['data' => ['id' => '43']]]], $discussionFinder);
    check('flow: reply takes content from event data + kind=reply + title from discussion', count($revF->calls) === 1 && $revF->calls[0]['kind'] === 'reply' && $revF->calls[0]['content'] === '回复正文只在 data.attributes.content 里' && $revF->calls[0]['title'] === '实验复现求助' && $storeF->rows[0]['kind'] === 'reply' && $storeF->rows[0]['discussion_id'] === 43);
    [$svcD, , $storeD, $revD] = makeAiService([], [AiReviewOutcome::passed()]);
    $postD = new CommentPost();
    $postD->content = '顶级条目';
    $svcD->guardPost($postD, $member, [], static fn () => null);
    check('flow: unknown discussion falls back to reply kind with empty title', count($revD->calls) === 1 && $storeD->rows[0]['kind'] === 'reply' && $storeD->rows[0]['title'] === null && $storeD->rows[0]['discussion_id'] === null);

    // retry: API error → one retry → pass
    [$svcT, , $storeT, $revT] = makeAiService([], [AiReviewOutcome::error('api_error', 'cURL error 28', true, 'deepseek', 'deepseek-chat', 5000), AiReviewOutcome::passed('deepseek', 'deepseek-chat', 140)]);
    $postT = new CommentPost();
    $postT->content = '第一次调用超时，重试一次成功后放行。';
    $svcT->guardPost($postT, $member, [], $discussionFinder);
    check('retry: provider error retried once then passes (2 attempts, latency summed, one log)', count($revT->calls) === 2 && count($storeT->rows) === 1 && $storeT->rows[0]['result'] === 'passed' && $storeT->rows[0]['called'] === true && $storeT->rows[0]['latency_ms'] === 5140);

    // retry limit: two errors → allowed (fail open) + error logged; no third attempt
    [$svcT2, , $storeT2, $revT2] = makeAiService([], [AiReviewOutcome::error('api_error', 'timeout A', true, 'deepseek', null, 8000), AiReviewOutcome::error('api_error', 'timeout B', true, 'deepseek', null, 8000)]);
    $postT2 = new CommentPost();
    $postT2->content = '两次超时，最终放行并记录错误。';
    $threw = false;
    try {
        $svcT2->guardPost($postT2, $member, [], $discussionFinder);
    } catch (\Throwable) {
        $threw = true;
    }
    check('retry: at most one retry (2 attempts total), then fail-open + log error', ! $threw && count($revT2->calls) === 2 && count($storeT2->rows) === 1 && $storeT2->rows[0]['result'] === 'error' && $storeT2->rows[0]['called'] === true && $storeT2->rows[0]['error_code'] === 'api_error' && str_contains((string) $storeT2->rows[0]['error'], 'timeout B'));

    // parse error is retryable too
    [$svcP, , $storeP, $revP] = makeAiService([], [AiReviewOutcome::error('parse_error', '模型返回不是有效的 JSON 审查结果', true), AiReviewOutcome::passed()]);
    $postP = new CommentPost();
    $postP->content = '模型第一次返回乱码，第二次返回合法 JSON。';
    $svcP->guardPost($postP, $member, [], $discussionFinder);
    check('retry: parse_error retried once then passes', count($revP->calls) === 2 && $storeP->rows[0]['result'] === 'passed');

    // unconfigured / official limit: fail open, not counted as called, no retry
    [$svcU, , $storeU, $revU] = makeAiService([], [AiReviewOutcome::unconfigured('not_configured', '尚未配置可用的 AI 连接')]);
    $postU = new CommentPost();
    $postU->content = '未配置 Key 时正常放行，不阻塞发帖。';
    $svcU->guardPost($postU, $member, [], $discussionFinder);
    check('fail-open: unconfigured (no key/connection) allowed, logged called=false, no retry', count($revU->calls) === 1 && count($storeU->rows) === 1 && $storeU->rows[0]['result'] === 'unconfigured' && $storeU->rows[0]['called'] === false && $storeU->rows[0]['error_code'] === 'not_configured' && $svcU->state()['today']['calls'] === 0 && $svcU->state()['today']['summary']['unconfigured'] === 1);
    [$svcL, , $storeL, $revL] = makeAiService([], [AiReviewOutcome::limit('official_limit', '官方 AI 用量限额已用尽')]);
    $postL = new CommentPost();
    $postL->content = '官方限额用尽时放行并记录。';
    $svcL->guardPost($postL, $member, [], $discussionFinder);
    check('fail-open: official flarum/ai limit allowed + logged limit called=false', count($revL->calls) === 1 && $storeL->rows[0]['result'] === 'limit' && $storeL->rows[0]['called'] === false && $storeL->rows[0]['error_code'] === 'official_limit');

    // master switch off: no AI call, no log
    [$svcOff, , $storeOff, $revOff] = makeAiService([AiReviewRules::SETTING_ENABLED => '0'], []);
    $postOff = new CommentPost();
    $postOff->content = '总开关关闭时直接放行，不调用也不记日志。';
    $svcOff->guardPost($postOff, $member, [], $discussionFinder);
    check('switch off: allowed without AI call or log', count($revOff->calls) === 0 && count($storeOff->rows) === 0 && $svcOff->reviewSubmission($member, 'reply', '', 'x')['result'] === 'disabled');

    // local daily cap
    $capSettings = [AiReviewRules::SETTING_ENABLED => '1', AiReviewRules::SETTING_DAILY_LIMIT => '1', AiReviewRules::SETTING_TIMEOUT => '8'];
    [$svcCap, , $storeCap, $revCap] = makeAiService($capSettings, [AiReviewOutcome::passed(), AiReviewOutcome::passed(), AiReviewOutcome::passed()]);
    $p1 = new CommentPost();
    $p1->content = '第一条调用通过，占用今日唯一额度。';
    $p1->discussion_id = 43;
    $svcCap->guardPost($p1, $member, [], $discussionFinder);
    $p2 = new CommentPost();
    $p2->content = '第二条超出每日上限，应放行并记录 limit。';
    $p2->discussion_id = 43;
    $svcCap->guardPost($p2, $member, [], $discussionFinder);
    check('daily cap: second call over limit is allowed without AI call + logged limit called=false', count($revCap->calls) === 1 && count($storeCap->rows) === 2 && $storeCap->rows[0]['result'] === 'passed' && $storeCap->rows[1]['result'] === 'limit' && $storeCap->rows[1]['called'] === false && $storeCap->rows[1]['error_code'] === 'daily_limit' && str_contains((string) $storeCap->rows[1]['error'], '每日'));
    $capState = $svcCap->state();
    check('daily cap: state shows calls=1 limit=1 remaining=0 and limit summary=1', $capState['today']['calls'] === 1 && $capState['today']['limit'] === 1 && $capState['today']['remaining'] === 0 && $capState['today']['summary']['limit'] === 1 && $capState['today']['summary']['passed'] === 1 && count($capState['recent_errors']) === 1);
    $GLOBALS['aiNow'] = '2026-12-28 16:30:00'; // 2026-12-29 00:30 Asia/Shanghai → new day
    $p3 = new CommentPost();
    $p3->content = '第二天（Asia/Shanghai 零点后）额度恢复，可再次调用。';
    $p3->discussion_id = 43;
    $svcCap->guardPost($p3, $member, [], $discussionFinder);
    check('daily cap: resets at Asia/Shanghai midnight (UTC 16:00) and calls AI again', count($revCap->calls) === 2 && count($storeCap->rows) === 3 && $storeCap->rows[2]['result'] === 'passed' && $svcCap->state()['today']['calls'] === 1);
    $GLOBALS['aiNow'] = '2026-12-28 02:00:00';

    // reviewer throws unexpected exception → reviewSubmission converts to retryable error, still fail-open
    [$svcThrow, , $storeThrow, $revThrow] = makeAiService([], [new \RuntimeException('unexpected')]);
    $postThrow = new CommentPost();
    $postThrow->content = 'reviewer 抛出异常也要放行并记录。';
    $threw = false;
    try {
        $svcThrow->guardPost($postThrow, $member, [], $discussionFinder);
    } catch (\Throwable) {
        $threw = true;
    }
    check('fail-open: unexpected reviewer exception converted to error log (retried once), never blocks', ! $threw && count($revThrow->calls) === 2 && count($storeThrow->rows) === 1 && $storeThrow->rows[0]['result'] === 'error' && $storeThrow->rows[0]['called'] === true && $storeThrow->rows[0]['error_code'] === 'api_error');

    // log failure must never block or fail review
    [$svcLS, , , $revLS] = makeAiService([], [AiReviewOutcome::passed(), AiReviewOutcome::error('api_error', 'x', true), AiReviewOutcome::error('api_error', 'y', true)], new ThrowingAiStore());
    // countSince throws before any call with ThrowingAiStore; use a store that only fails log
    final class LogThrowingStore extends MemoryAiReviewStore
    {
        public function log(array $row): array
        {
            throw new \RuntimeException('log table down');
        }
    }
    [$svcLT, , , $revLT] = makeAiService([], [AiReviewOutcome::rejected('广告引流', '含引流信息')], new LogThrowingStore());
    $postLT = new CommentPost();
    $postLT->content = '日志表异常时，驳回结论仍应生效。';
    $caughtLT = null;
    try {
        $svcLT->guardPost($postLT, $member, [], $discussionFinder);
    } catch (ValidationException $e) {
        $caughtLT = $e;
    }
    check('fail-safe: log insert failure does not hide a reject decision', $caughtLT instanceof ValidationException && str_contains($caughtLT->getAttributes()['content'], '发布未通过 AI 合规审查'));
    check('safeError: strips bearer/sk tokens and long opaque strings', ! str_contains(FlarumAiReviewer::safeError(new \RuntimeException('Authorization: Bearer abcdef123456789 sk-1234567890abcdef tail')), 'abcdef123456789') && ! str_contains(FlarumAiReviewer::safeError(new \RuntimeException('Authorization: Bearer abcdef123456789 sk-1234567890abcdef')), 'sk-1234567890abcdef'));

    echo "\n== ai review: Post\Event\Saving listener ==\n";
    [$svcLst, , $storeLst] = makeAiService([], [AiReviewOutcome::rejected('广告引流', '包含站外联系方式')]);
    $listener = new ReviewPostOnSaving($svcLst);
    $lstPost = new CommentPost();
    $lstPost->content = '加我微信买资料，站外引流。';
    $lstPost->discussion_id = 43;
    $lstCaught = null;
    try {
        $listener->handle(new PostSavingEvent($lstPost, $member, ['relationships' => ['discussion' => ['data' => ['id' => '43']]]]));
    } catch (ValidationException $e) {
        $lstCaught = $e;
    }
    check('listener: rejected new reply throws ValidationException (blocks save)', $lstCaught instanceof ValidationException && str_contains($lstCaught->getAttributes()['content'], '广告引流') && count($storeLst->rows) === 1);
    $listener->handle(new PostSavingEvent((object) ['content' => 'x'], $member, []));
    check('listener: non-CommentPost events ignored (count unchanged)', count($storeLst->rows) === 1);
    [$svcLst2, , $storeLst2] = makeAiService([], [AiReviewOutcome::passed()]);
    $listener2 = new ReviewPostOnSaving($svcLst2);
    $lstPost2 = new CommentPost();
    $lstPost2->content = '正常学术回复通过审查。';
    $lstPost2->discussion_id = 43;
    $listener2->handle(new PostSavingEvent($lstPost2, $member, ['relationships' => ['discussion' => ['data' => ['id' => '43']]]]));
    check('listener: compliant reply passes and is logged', count($storeLst2->rows) === 1 && $storeLst2->rows[0]['result'] === 'passed');
    [$svcLst3, , , $revLst3] = makeAiService([], [], new ThrowingAiStore());
    $listener3 = new ReviewPostOnSaving($svcLst3);
    $lstPost3 = new CommentPost();
    $lstPost3->content = '存储/基础设施异常时发帖必须照常成功。';
    $lstPost3->discussion_id = 43;
    $swallowed = false;
    try {
        $listener3->handle(new PostSavingEvent($lstPost3, $member, ['relationships' => ['discussion' => ['data' => ['id' => '43']]]]));
    } catch (\Throwable) {
        $swallowed = true;
    }
    check('listener: unexpected infrastructure failure swallowed (fail-open)', ! $swallowed && count($revLst3->calls) === 0);

    echo "\n== ai review: admin API controllers (Admin group only) ==\n";
    [$svcApi, $setApi, $storeApi, $revApi] = makeAiService([], [AiReviewOutcome::passed(), AiReviewOutcome::rejected('广告引流', '含站外联系方式')]);
    [$status, $data] = callAiHandler(AiReviewStateController::class, 'GET', [], $guest, $svcApi);
    check('api: guest GET state 401 AUTH_REQUIRED', $status === 401 && $data['error'] === 'AUTH_REQUIRED', [$status, $data]);
    [$status, $data] = callAiHandler(AiReviewStateController::class, 'GET', [], $member, $svcApi);
    check('api: member GET state 403 FORBIDDEN', $status === 403 && $data['error'] === 'FORBIDDEN', [$status, $data]);
    [$status, $data] = callAiHandler(AiReviewStateController::class, 'GET', [], $mod, $svcApi);
    check('api: moderator (non-admin) GET state 403 FORBIDDEN', $status === 403 && $data['error'] === 'FORBIDDEN', [$status, $data]);
    [$status, $data] = callAiHandler(AiReviewStateController::class, 'GET', [], $admin, $svcApi);
    check('api: admin GET state 200 with settings/today/ai/logs/labels', $status === 200 && isset($data['settings']['prompt'], $data['today']['summary'], $data['ai'], $data['logs'], $data['labels']['results']) && $data['settings']['enabled'] === true, [$status, array_keys((array) $data)]);
    [$status, $data] = callAiHandler(AiReviewUpdateSettingsController::class, 'PATCH', ['daily_limit' => 0], $admin, $svcApi);
    check('api: PATCH invalid settings 422 INVALID_SETTINGS', $status === 422 && $data['error'] === 'INVALID_SETTINGS' && str_contains($data['message'], '每日调用上限'), [$status, $data]);
    [$status, $data] = callAiHandler(AiReviewUpdateSettingsController::class, 'PATCH', ['enabled' => true, 'daily_limit' => 500, 'timeout' => 12, 'prompt' => '自定义：只输出 JSON'], $admin, $svcApi);
    check('api: admin PATCH settings 200 persisted', $status === 200 && $data['settings']['daily_limit'] === 500 && $data['settings']['timeout'] === 12 && $data['settings']['prompt'] === '自定义：只输出 JSON' && $data['settings']['prompt_is_custom'] === true && $setApi->get(AiReviewRules::SETTING_DAILY_LIMIT) === '500', [$status, $data['settings']['daily_limit'] ?? null]);
    [$status, $data] = callAiHandler(AiReviewUpdateSettingsController::class, 'PATCH', ['enabled' => false], $member, $svcApi);
    check('api: member PATCH settings 403', $status === 403 && $data['error'] === 'FORBIDDEN');
    [$status, $data] = callAiHandler(AiReviewResetPromptController::class, 'POST', [], $admin, $svcApi);
    check('api: admin POST reset-prompt 200 restores default', $status === 200 && $data['settings']['prompt'] === $defaultPrompt && $data['settings']['prompt_is_custom'] === false && $setApi->get(AiReviewRules::SETTING_PROMPT) === null);
    [$status, $data] = callAiHandler(AiReviewResetPromptController::class, 'POST', [], $member, $svcApi);
    check('api: member POST reset-prompt 403', $status === 403);
    // review twice so state contains passed + rejected logs and recent errors empty
    $apiPost1 = new CommentPost();
    $apiPost1->content = 'API 测试：正常讨论。';
    $apiPost1->discussion_id = 43;
    $svcApi->guardPost($apiPost1, $member, [], $discussionFinder);
    $apiPost2 = new CommentPost();
    $apiPost2->content = 'API 测试：加微信代写。';
    $apiPost2->discussion_id = 43;
    try {
        $svcApi->guardPost($apiPost2, $member, [], $discussionFinder);
    } catch (ValidationException) {
        // expected reject
    }
    [, $stateApi] = callAiHandler(AiReviewStateController::class, 'GET', [], $admin, $svcApi);
    check('api: admin state lists logs newest first with labels + today summary', count($stateApi['logs']) === 2 && $stateApi['logs'][0]['result'] === 'rejected' && $stateApi['logs'][0]['result_label'] === '驳回' && $stateApi['logs'][0]['kind_label'] === '回复' && $stateApi['logs'][1]['result'] === 'passed' && $stateApi['today']['calls'] === 2 && $stateApi['today']['summary']['passed'] === 1 && $stateApi['today']['summary']['rejected'] === 1 && $stateApi['today']['remaining'] === 498);
    check('api: review log excerpt is truncated to 500 chars', (function () use ($member, $discussionFinder): bool {
        $longSvc = makeAiService([], [AiReviewOutcome::passed()])[0];
        $p = new CommentPost();
        $p->content = str_repeat('长', 700);
        $p->discussion_id = 43;
        $longSvc->guardPost($p, $member, [], $discussionFinder);
        $row = $longSvc->state()['logs'][0];

        return mb_strlen((string) $row['excerpt']) === AiReviewRules::EXCERPT_LENGTH;
    })());

    echo "\n== ai review: migration & integration static checks ==\n";
    $migration = (string) file_get_contents(__DIR__.'/../migrations/2026_12_28_000002_create_ai_review_log_and_enable_feature.php');
    check('migration: creates forum_ai_review_log + enables official feature idempotently + has down', str_contains($migration, "create('forum_ai_review_log'") && str_contains($migration, 'hasTable(\'forum_ai_review_log\')') && str_contains($migration, 'werden-science-theme.ai-review') && str_contains($migration, 'flarum-ai.features') && str_contains($migration, 'dropIfExists(\'forum_ai_review_log\')') && str_contains($migration, '\'enabled\' => true'));
    $extendSrc = (string) file_get_contents(__DIR__.'/../extend.php');
    check('extend: registers systemFeature, Post Saving listener, 3 AI review routes, service provider', str_contains($extendSrc, "systemFeature(") && str_contains($extendSrc, "werden-science-theme.ai-review") && str_contains($extendSrc, "PostSaving::class, ReviewPostOnSaving::class") && str_contains($extendSrc, "/werden/admin/ai-review/state") && str_contains($extendSrc, "/werden/admin/ai-review/settings") && str_contains($extendSrc, "/werden/admin/ai-review/reset-prompt") && str_contains($extendSrc, 'AiReviewServiceProvider::class'));
    check('no API key storage in AI review code (no key setting / no connection key writes)', ! str_contains(implode("\n", array_map('file_get_contents', glob(__DIR__.'/../src/AiReview/*.php'))), 'flarum-ai.connections') && ! str_contains(implode("\n", array_map('file_get_contents', glob(__DIR__.'/../src/AiReview/*.php'))), "->set('flarum-ai.default_connection'"));

    echo "\n";
    echo 'PASS='.$GLOBALS['pass'].' FAIL='.$GLOBALS['fail']."\n";
    if ($GLOBALS['fail'] > 0) {
        echo 'Failures: '.implode(', ', $GLOBALS['failures'])."\n";
        exit(1);
    }
    echo "WISHES_CHECK=OK\n";
    exit(0);
}
