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
        public function __construct(
            public ?int $id,
            public string $username = '',
            public string $display_name = '',
            public ?string $avatar_url = null,
            public bool $isAdminFlag = false,
            public array $permissions = [],
        ) {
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

    echo "\n";
    echo 'PASS='.$GLOBALS['pass'].' FAIL='.$GLOBALS['fail']."\n";
    if ($GLOBALS['fail'] > 0) {
        echo 'Failures: '.implode(', ', $GLOBALS['failures'])."\n";
        exit(1);
    }
    echo "WISHES_CHECK=OK\n";
    exit(0);
}
