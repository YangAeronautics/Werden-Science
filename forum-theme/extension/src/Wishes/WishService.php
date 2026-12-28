<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Wishes;

/**
 * Business rules for 愿望清单 + 开发进度.
 *
 * All writes that touch more than one row run inside a store transaction.
 * Authorization (guest / member / manager) is enforced by the HTTP controllers
 * before these methods are called; this service assumes the actor id is valid.
 */
final class WishService
{
    /** Test hook: freeze "now" for deterministic day-boundary / timestamp tests. */
    private ?\DateTimeImmutable $clock = null;

    public function __construct(private readonly WishStore $store)
    {
    }

    public function setClock(?\DateTimeImmutable $now): void
    {
        $this->clock = $now;
    }

    private function now(): \DateTimeImmutable
    {
        return $this->clock ?? new \DateTimeImmutable('now');
    }

    private function nowUtc(): string
    {
        return WishRules::nowUtc($this->now());
    }

    // ————————————————————————————————————————————————————————
    // Public reads
    // ————————————————————————————————————————————————————————

    /**
     * @return array{wishes: array<int, array<string, mixed>>, mine: array<int, array<string, mixed>>}
     */
    public function publicState(?int $actorId): array
    {
        $all = $this->allWishRows();
        $votes = $this->store->voteCounts();
        $voted = $actorId ? array_fill_keys($this->store->votedWishIds($actorId), true) : [];
        $users = $this->usersFor($this->collectUserIds($all));

        $public = array_values(array_filter($all, static fn (array $w): bool => WishRules::isPublicWish($w)));
        usort($public, static function (array $a, array $b): int {
            return [$b['created_at'], $b['id']] <=> [$a['created_at'], $a['id']];
        });

        $mine = [];
        if ($actorId !== null) {
            $mine = array_values(array_filter($all, static fn (array $w): bool => $w['status'] === 'pending' && $w['user_id'] === $actorId));
        }

        return [
            'wishes' => array_map(fn (array $w): array => $this->wishDto($w, $votes, $voted, $users), $public),
            'mine' => array_map(fn (array $w): array => $this->wishDto($w, $votes, $voted, $users), $mine),
        ];
    }

    /**
     * @return array{progress: array<int, array<string, mixed>>}
     */
    public function progressState(): array
    {
        $rows = $this->allProgressRows();

        return ['progress' => array_map(fn (array $p): array => $this->progressDto($p), $rows)];
    }

    /**
     * Everything a manager needs: pending queue, all non-pending wishes (incl. merged), all progress items.
     *
     * @return array{pending: array<int, array<string, mixed>>, wishes: array<int, array<string, mixed>>, progress: array<int, array<string, mixed>>}
     */
    public function adminState(int $managerId): array
    {
        $all = $this->allWishRows();
        $votes = $this->store->voteCounts();
        $voted = array_fill_keys($this->store->votedWishIds($managerId), true);
        $users = $this->usersFor($this->collectUserIds($all));

        $pending = array_values(array_filter($all, static fn (array $w): bool => $w['status'] === 'pending'));
        $wishes = array_values(array_filter($all, static fn (array $w): bool => $w['status'] !== 'pending'));
        usort($pending, static fn (array $a, array $b): int => [$a['created_at'], $a['id']] <=> [$b['created_at'], $b['id']]);
        usort($wishes, static fn (array $a, array $b): int => [$b['created_at'], $b['id']] <=> [$a['created_at'], $a['id']]);

        $progress = $this->allProgressRows();

        return [
            'pending' => array_map(fn (array $w): array => $this->wishDto($w, $votes, $voted, $users), $pending),
            'wishes' => array_map(fn (array $w): array => $this->wishDto($w, $votes, $voted, $users, true), $wishes),
            'progress' => array_map(fn (array $p): array => $this->progressDto($p), $progress),
        ];
    }

    /**
     * @return array{today_count: int, day_limit: int}
     */
    public function todayMeta(?int $actorId): array
    {
        if ($actorId === null) {
            return ['today_count' => 0, 'day_limit' => WishRules::DAY_LIMIT];
        }

        [$from, $to] = WishRules::todayRangeUtc($this->now());

        return [
            'today_count' => $this->store->countWishesCreatedBetween($actorId, $from, $to),
            'day_limit' => WishRules::DAY_LIMIT,
        ];
    }

    // ————————————————————————————————————————————————————————
    // Member writes
    // ————————————————————————————————————————————————————————

    /**
     * Submit a wish → pending (visible only to the submitter and managers).
     *
     * @return array<string, mixed> wish DTO
     */
    public function submitWish(int $actorId, mixed $title, mixed $description): array
    {
        $data = WishRules::validateWishInput($title, $description);
        $now = $this->nowUtc();

        $wish = $this->store->transaction(function () use ($actorId, $data, $now): array {
            // Serialize concurrent submissions from the same user before counting today's rows.
            $this->store->lockUser($actorId);
            [$from, $to] = WishRules::todayRangeUtc($this->now());
            $today = $this->store->countWishesCreatedBetween($actorId, $from, $to);
            if ($today >= WishRules::DAY_LIMIT) {
                throw new WishException('DAILY_LIMIT', 422, '今天已提交 3 条愿望，明天再来。');
            }

            $id = $this->store->insertWish([
                'title' => $data['title'],
                'description' => $data['description'],
                'user_id' => $actorId,
                'status' => 'pending',
                'reject_reason' => null,
                'merged_into_id' => null,
                'reviewed_by' => null,
                'reviewed_at' => null,
                'source_url' => null,
                'created_at' => $now,
                'updated_at' => $now,
            ]);

            $row = $this->wishRow($this->store->findWish($id));
            if ($row === null) {
                throw new \RuntimeException('wish insert failed');
            }

            return $row;
        });

        return $this->singleWishDto($wish);
    }

    /**
     * W738 (v1.5.0): create a wish directly from a forum discussion (admin "转为愿望").
     *
     * The acting admin is recorded as submitter and reviewer; the member daily limit does
     * not apply to this admin action. Default status is observing ("新提交（观察期）");
     * planned also creates the linked progress item in the same transaction.
     *
     * @param array<string, mixed> $input title, description, status? (observing|planned)
     * @return array{wish: array<string, mixed>}
     */
    public function createWishFromPost(int $managerId, array $input, ?string $sourceUrl = null): array
    {
        $data = WishRules::validateWishInput($input['title'] ?? null, $input['description'] ?? null);
        $status = $input['status'] ?? 'observing';
        if (! is_string($status) || ! in_array($status, ['observing', 'planned'], true)) {
            throw WishException::validation('新愿望状态只能是「新提交（观察期）」或「已采纳（计划中）」。', 'INVALID_STATUS');
        }
        $sourceUrl = WishRules::validateSourceUrl($sourceUrl);
        $now = $this->nowUtc();

        $wish = $this->store->transaction(function () use ($managerId, $data, $status, $sourceUrl, $now): array {
            $id = $this->store->insertWish([
                'title' => $data['title'],
                'description' => $data['description'],
                'user_id' => $managerId,
                'status' => $status,
                'reject_reason' => null,
                'merged_into_id' => null,
                'reviewed_by' => $managerId,
                'reviewed_at' => $now,
                'source_url' => $sourceUrl,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
            $row = $this->requireWish($id);
            if (WishRules::progressStatusForWish($status) !== null) {
                $this->ensureProgressForWish($row);
            }

            return $this->requireWish($id);
        });

        return ['wish' => $this->singleWishDto($wish)];
    }

    /**
     * Cast (idempotent) or remove a vote on a public wish.
     *
     * @return array{id: int, votes: int, voted: bool}
     */
    public function castVote(int $actorId, int $wishId, bool $on): array
    {
        $wish = $this->requireWish($wishId);
        if (! WishRules::canVote($wish)) {
            throw WishException::notFound();
        }

        if ($on) {
            $this->store->addVote($wishId, $actorId);
        } else {
            $this->store->removeVote($wishId, $actorId);
        }

        $counts = $this->store->voteCounts();
        $voted = in_array($wishId, $this->store->votedWishIds($actorId), true);

        return ['id' => $wishId, 'votes' => (int) ($counts[$wishId] ?? 0), 'voted' => $voted];
    }

    // ————————————————————————————————————————————————————————
    // Manager writes: review / status / merge
    // ————————————————————————————————————————————————————————

    /** @return array{wish: array<string, mixed>} */
    public function approveWish(int $wishId, int $managerId): array
    {
        $wish = $this->requireWish($wishId);
        if ($wish['status'] !== 'pending') {
            throw WishException::validation('只有待审核的愿望可以通过。', 'INVALID_STATUS');
        }

        $now = $this->nowUtc();
        $updated = $this->store->transaction(function () use ($wish, $managerId, $now): array {
            $this->store->updateWish($wish['id'], [
                'status' => 'observing',
                'reject_reason' => null,
                'reviewed_by' => $managerId,
                'reviewed_at' => $now,
                'updated_at' => $now,
            ]);
            $row = $this->requireWish($wish['id']);
            // observing has no progress item; clean up defensively in case a stray row exists.
            $this->removeProgressForWish($row);

            return $this->requireWish($wish['id']);
        });

        return ['wish' => $this->singleWishDto($updated)];
    }

    /** @return array{wish: array<string, mixed>} */
    public function rejectWish(int $wishId, int $managerId, mixed $reason): array
    {
        $wish = $this->requireWish($wishId);
        if ($wish['status'] !== 'pending') {
            throw WishException::validation('只有待审核的愿望可以拒绝。', 'INVALID_STATUS');
        }
        $reason = WishRules::validateReason($reason);

        $now = $this->nowUtc();
        $updated = $this->store->transaction(function () use ($wish, $managerId, $reason, $now): array {
            $this->store->updateWish($wish['id'], [
                'status' => 'rejected',
                'reject_reason' => $reason,
                'reviewed_by' => $managerId,
                'reviewed_at' => $now,
                'updated_at' => $now,
            ]);
            $row = $this->requireWish($wish['id']);
            $this->removeProgressForWish($row);

            return $this->requireWish($wish['id']);
        });

        return ['wish' => $this->singleWishDto($updated)];
    }

    /**
     * Change a wish's public status; keeps the linked progress item in sync in the same transaction.
     *   observing / rejected          → remove linked progress item (with its children)
     *   planned / in_progress / shipped → create or update linked progress item
     *
     * @param array<string, mixed> $input
     * @return array{wish: array<string, mixed>}
     */
    public function updateWish(int $wishId, int $managerId, array $input): array
    {
        $wish = $this->requireWish($wishId);
        if ($wish['status'] === 'pending') {
            throw WishException::validation('待审核的愿望请使用「通过」或「拒绝」处理。', 'INVALID_STATUS');
        }
        if ($wish['merged_into_id'] !== null) {
            throw WishException::validation('已合并的愿望请先取消合并，再修改状态。', 'INVALID_STATUS');
        }

        $status = $input['status'] ?? null;
        if (! is_string($status)) {
            throw WishException::validation('缺少愿望状态。', 'INVALID_STATUS');
        }
        $status = WishRules::assertManageableWishStatus($status);

        $reason = null;
        if ($status === 'rejected') {
            $reason = WishRules::validateReason($input['reject_reason'] ?? $wish['reject_reason']);
        }

        $now = $this->nowUtc();
        $updated = $this->store->transaction(function () use ($wish, $managerId, $status, $reason, $now): array {
            $this->store->updateWish($wish['id'], [
                'status' => $status,
                'reject_reason' => $reason,
                'reviewed_by' => $managerId,
                'reviewed_at' => $now,
                'updated_at' => $now,
            ]);
            $row = $this->requireWish($wish['id']);

            if ($status === 'observing' || $status === 'rejected') {
                $this->removeProgressForWish($row);
            } else {
                $this->ensureProgressForWish($row);
            }

            return $this->requireWish($wish['id']);
        });

        return ['wish' => $this->singleWishDto($updated)];
    }

    /**
     * Merge a duplicate into another public wish. The source row is kept (not deleted);
     * setting merged_into_id hides it from the public list. Unmerge clears it again.
     *
     * @return array{wish: array<string, mixed>}
     */
    public function mergeWish(int $wishId, int $intoId): array
    {
        $wish = $this->requireWish($wishId);
        if ($wish['status'] === 'pending') {
            throw WishException::validation('待审核的愿望请先通过或拒绝，再合并。', 'INVALID_MERGE');
        }
        if ($wishId === $intoId) {
            throw WishException::validation('不能把愿望合并到它自己。', 'INVALID_MERGE');
        }
        $target = $this->requireWish($intoId);
        if ($target['status'] === 'pending') {
            throw WishException::validation('不能合并到一条待审核的愿望。', 'INVALID_MERGE');
        }
        if ($target['merged_into_id'] !== null) {
            throw WishException::validation('目标愿望已被合并到其他愿望，请选择另一条。', 'INVALID_MERGE');
        }

        $this->store->updateWish($wishId, ['merged_into_id' => $intoId, 'updated_at' => $this->nowUtc()]);

        return ['wish' => $this->singleWishDto($this->requireWish($wishId))];
    }

    /** @return array{wish: array<string, mixed>} */
    public function unmergeWish(int $wishId): array
    {
        $wish = $this->requireWish($wishId);
        if ($wish['merged_into_id'] !== null) {
            $this->store->updateWish($wishId, ['merged_into_id' => null, 'updated_at' => $this->nowUtc()]);
        }

        return ['wish' => $this->singleWishDto($this->requireWish($wishId))];
    }

    // ————————————————————————————————————————————————————————
    // Manager writes: progress items (two-level tree)
    // ————————————————————————————————————————————————————————

    /**
     * @param array<string, mixed> $input title, note?, status, parent_id?
     * @return array{item: array<string, mixed>}
     */
    public function createProgress(int $managerId, array $input): array
    {
        $title = WishRules::validateProgressTitle($input['title'] ?? null);
        $note = WishRules::validateProgressNote($input['note'] ?? '');
        $statusRaw = $input['status'] ?? null;
        if (! is_string($statusRaw) || $statusRaw === '') {
            throw WishException::validation('请选择进度状态。', 'INVALID_STATUS');
        }
        $status = WishRules::assertProgressStatus($statusRaw);

        $parentId = WishRules::normalizeParentId($input['parent_id'] ?? null);
        $parentRow = $parentId !== null ? $this->progressRow($this->store->findProgress($parentId)) : null;
        $parentId = WishRules::validateParentRelation($parentRow, $parentId, 0, false);

        $now = $this->nowUtc();
        $item = $this->store->transaction(function () use ($managerId, $title, $note, $status, $parentId, $now): array {
            $position = $this->store->maxProgressPosition($parentId) + 1;
            $id = $this->store->insertProgress([
                'title' => $title,
                'note' => $note,
                'status' => $status,
                'parent_id' => $parentId,
                'wish_id' => null,
                'position' => $position,
                'created_by' => $managerId,
                'seed_key' => null,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
            $row = $this->progressRow($this->store->findProgress($id));
            if ($row === null) {
                throw new \RuntimeException('progress insert failed');
            }

            return $row;
        });

        return ['item' => $this->progressDto($item)];
    }

    /**
     * Update a progress item (title / note / status / parent_id). Partial updates are allowed.
     * Changing status on an item linked to a wish syncs the wish's status.
     *
     * @param array<string, mixed> $input
     * @return array{item: array<string, mixed>, progress: array<int, array<string, mixed>>}
     */
    public function updateProgress(int $id, array $input): array
    {
        $row = $this->requireProgress($id);
        $fields = [];

        if (array_key_exists('title', $input)) {
            $fields['title'] = WishRules::validateProgressTitle($input['title']);
        }
        if (array_key_exists('note', $input)) {
            $fields['note'] = WishRules::validateProgressNote($input['note']);
        }
        if (array_key_exists('status', $input)) {
            if (! is_string($input['status']) || $input['status'] === '') {
                throw WishException::validation('无效的进度状态。', 'INVALID_STATUS');
            }
            $fields['status'] = WishRules::assertProgressStatus($input['status']);
        }
        if (array_key_exists('parent_id', $input)) {
            $parentId = WishRules::normalizeParentId($input['parent_id']);
            $children = count($this->progressChildren($row['id']));
            $parentRow = $parentId !== null ? $this->progressRow($this->store->findProgress($parentId)) : null;
            $parentId = WishRules::validateParentRelation($parentRow, $parentId, $row['id'], $children > 0);
            if ($parentId !== $row['parent_id']) {
                $fields['parent_id'] = $parentId;
                $fields['position'] = $this->store->maxProgressPosition($parentId) + 1;
            }
        }

        if ($fields === []) {
            return ['item' => $this->progressDto($row), 'progress' => $this->progressState()['progress']];
        }

        $now = $this->nowUtc();
        $item = $this->store->transaction(function () use ($row, $fields, $now): array {
            $fields['updated_at'] = $now;
            $this->store->updateProgress($row['id'], $fields);
            $updated = $this->requireProgress($row['id']);

            // Progress → wish sync (only for a live, non-merged wish that is still in the dev pipeline).
            if (isset($fields['status']) && $updated['wish_id'] !== null) {
                $wish = $this->wishRow($this->store->findWish($updated['wish_id']));
                if ($wish !== null
                    && $wish['merged_into_id'] === null
                    && in_array($wish['status'], ['planned', 'in_progress', 'shipped'], true)) {
                    $target = WishRules::wishStatusForProgress($fields['status']);
                    if ($target !== null && $target !== $wish['status']) {
                        $this->store->updateWish($wish['id'], ['status' => $target, 'updated_at' => $now]);
                    }
                }
            }

            return $updated;
        });

        return ['item' => $this->progressDto($item), 'progress' => $this->progressState()['progress']];
    }

    /**
     * Delete a progress item. Deleting a top-level 大类 also deletes its children.
     * Linked wishes that were in_progress/shipped fall back to planned.
     *
     * @return array{deleted: int, wishes_updated: int, progress: array<int, array<string, mixed>>}
     */
    public function deleteProgress(int $id): array
    {
        $row = $this->requireProgress($id);
        $children = $this->progressChildren($id);
        $ids = array_merge([$row['id']], array_map(static fn (array $c): int => $c['id'], $children));

        $now = $this->nowUtc();
        $result = $this->store->transaction(function () use ($row, $children, $ids, $now): array {
            $all = [];
            $root = $this->progressRow($this->store->findProgress($row['id']));
            if ($root !== null) {
                $all[] = $root;
            }
            foreach ($children as $child) {
                $fresh = $this->progressRow($this->store->findProgress($child['id']));
                if ($fresh !== null) {
                    $all[] = $fresh;
                }
            }

            $wishesUpdated = 0;
            $touched = [];
            foreach ($all as $item) {
                if ($item['wish_id'] === null) {
                    continue;
                }
                $wish = $this->wishRow($this->store->findWish($item['wish_id']));
                if ($wish === null || $wish['merged_into_id'] !== null) {
                    continue;
                }
                if (in_array($wish['status'], ['in_progress', 'shipped'], true)) {
                    $this->store->updateWish($wish['id'], ['status' => 'planned', 'updated_at' => $now]);
                    $touched[$wish['id']] = true;
                }
            }
            $wishesUpdated = count($touched);

            // Delete children before the parent so a database without ON DELETE CASCADE still succeeds.
            $childIds = array_map(static fn (array $c): int => $c['id'], $children);
            if ($childIds !== []) {
                $this->store->deleteProgressIds($childIds);
            }
            $this->store->deleteProgressIds([$row['id']]);

            return ['deleted' => count($ids), 'wishes_updated' => $wishesUpdated];
        });

        return $result + ['progress' => $this->progressState()['progress']];
    }

    // ————————————————————————————————————————————————————————
    // Internals
    // ————————————————————————————————————————————————————————

    /**
     * @return array<string, mixed>
     */
    private function requireWish(int $id): array
    {
        $row = $this->wishRow($this->store->findWish($id));
        if ($row === null) {
            throw WishException::notFound();
        }

        return $row;
    }

    /**
     * @return array<string, mixed>
     */
    private function requireProgress(int $id): array
    {
        $row = $this->progressRow($this->store->findProgress($id));
        if ($row === null) {
            throw new WishException('PROGRESS_NOT_FOUND', 404, '进度条目不存在。');
        }

        return $row;
    }

    /** @return array<int, array<string, mixed>> */
    private function allWishRows(): array
    {
        return array_values(array_filter(array_map(fn ($r): ?array => $this->wishRow(is_array($r) ? $r : null), $this->store->allWishes())));
    }

    /** @return array<int, array<string, mixed>> */
    private function allProgressRows(): array
    {
        return array_values(array_filter(array_map(fn ($r): ?array => $this->progressRow(is_array($r) ? $r : null), $this->store->allProgress())));
    }

    /** @return array<int, array<string, mixed>> */
    private function progressChildren(int $parentId): array
    {
        return array_values(array_filter($this->allProgressRows(), static fn (array $p): bool => $p['parent_id'] === $parentId));
    }

    /**
     * Delete any progress item linked to the wish, together with its children.
     */
    private function removeProgressForWish(array $wish): int
    {
        $roots = array_values(array_filter($this->allProgressRows(), static fn (array $p): bool => $p['wish_id'] === $wish['id']));
        if ($roots === []) {
            return 0;
        }

        $ids = [];
        foreach ($roots as $root) {
            $ids[$root['id']] = true;
            foreach ($this->progressChildren($root['id']) as $child) {
                $ids[$child['id']] = true;
            }
        }

        $childIds = [];
        foreach ($roots as $root) {
            foreach ($this->progressChildren($root['id']) as $child) {
                $childIds[] = $child['id'];
            }
        }
        if ($childIds !== []) {
            $this->store->deleteProgressIds($childIds);
        }
        $rootIds = array_map(static fn (array $r): int => $r['id'], $roots);
        $this->store->deleteProgressIds($rootIds);

        return count($ids);
    }

    /**
     * Create (or update) the progress item linked to a wish in the development pipeline.
     */
    private function ensureProgressForWish(array $wish): ?array
    {
        $target = WishRules::progressStatusForWish($wish['status']);
        if ($target === null) {
            return null;
        }

        $linked = null;
        foreach ($this->allProgressRows() as $item) {
            if ($item['wish_id'] === $wish['id']) {
                $linked = $item;
                break;
            }
        }

        $now = $this->nowUtc();
        if ($linked === null) {
            $position = $this->store->maxProgressPosition(null) + 1;
            $id = $this->store->insertProgress([
                'title' => $wish['title'],
                'note' => $wish['description'],
                'status' => $target,
                'parent_id' => null,
                'wish_id' => $wish['id'],
                'position' => $position,
                'created_by' => null,
                'seed_key' => null,
                'created_at' => $now,
                'updated_at' => $now,
            ]);

            return $this->progressRow($this->store->findProgress($id));
        }

        if ($linked['status'] !== $target) {
            $this->store->updateProgress($linked['id'], ['status' => $target, 'updated_at' => $now]);
        }

        return $this->progressRow($this->store->findProgress($linked['id']));
    }

    /**
     * @param array<int, array<string, mixed>> $wishes
     * @return int[]
     */
    private function collectUserIds(array $wishes): array
    {
        $ids = [];
        foreach ($wishes as $wish) {
            $ids[] = $wish['user_id'];
            if ($wish['reviewed_by'] !== null) {
                $ids[] = $wish['reviewed_by'];
            }
        }

        return $ids;
    }

    /**
     * @param int[] $ids
     * @return array<int, array{name: string, avatar: ?string}>
     */
    private function usersFor(array $ids): array
    {
        $found = $this->store->usersById($ids);
        $users = [];
        foreach ($found as $id => $info) {
            $users[(int) $id] = [
                'name' => (string) ($info['name'] ?? ''),
                'avatar' => $info['avatar'] ?? null,
            ];
        }

        return $users;
    }

    /**
     * @param array<int, int> $votes wish_id => count
     * @param array<int, bool> $voted wish_id => true
     * @param array<int, array{name: string, avatar: ?string}> $users
     * @return array<string, mixed>
     */
    private function wishDto(array $w, array $votes, array $voted, array $users, bool $withReview = false): array
    {
        $user = $users[$w['user_id']] ?? ['name' => '用户 #'.$w['user_id'], 'avatar' => null];
        $dto = [
            'id' => $w['id'],
            'title' => $w['title'],
            'description' => $w['description'],
            'status' => $w['status'],
            'reject_reason' => $w['reject_reason'],
            'merged_into_id' => $w['merged_into_id'],
            'source_url' => $w['source_url'] ?? null,
            'submitter_id' => $w['user_id'],
            'submitter_name' => $user['name'],
            'submitter_avatar' => $user['avatar'],
            'votes' => (int) ($votes[$w['id']] ?? 0),
            'voted' => isset($voted[$w['id']]),
            'created_at' => $this->iso($w['created_at']),
            'updated_at' => $this->iso($w['updated_at']),
        ];

        if ($withReview) {
            $dto['reviewed_by'] = $w['reviewed_by'];
            $dto['reviewed_at'] = $this->iso($w['reviewed_at']);
        }

        return $dto;
    }

    /** @return array<string, mixed> */
    private function singleWishDto(array $wish): array
    {
        $votes = $this->store->voteCounts();
        $users = $this->usersFor([$wish['user_id']]);

        return $this->wishDto($wish, $votes, [], $users, true);
    }

    /** @return array<string, mixed> */
    private function progressDto(array $p): array
    {
        return [
            'id' => $p['id'],
            'title' => $p['title'],
            'note' => $p['note'],
            'status' => $p['status'],
            'parent_id' => $p['parent_id'],
            'wish_id' => $p['wish_id'],
            'position' => $p['position'],
            'created_at' => $this->iso($p['created_at']),
            'updated_at' => $this->iso($p['updated_at']),
        ];
    }

    /**
     * Normalize a raw wishes row to strict types.
     *
     * @param array<string, mixed>|null $r
     * @return array<string, mixed>|null
     */
    private function wishRow(?array $r): ?array
    {
        if ($r === null) {
            return null;
        }

        return [
            'id' => (int) $r['id'],
            'title' => (string) $r['title'],
            'description' => (string) ($r['description'] ?? ''),
            'user_id' => (int) $r['user_id'],
            'status' => (string) $r['status'],
            'reject_reason' => ($r['reject_reason'] ?? null) !== null && $r['reject_reason'] !== '' ? (string) $r['reject_reason'] : null,
            'merged_into_id' => ($r['merged_into_id'] ?? null) !== null ? (int) $r['merged_into_id'] : null,
            'reviewed_by' => ($r['reviewed_by'] ?? null) !== null ? (int) $r['reviewed_by'] : null,
            'reviewed_at' => ($r['reviewed_at'] ?? null) !== null ? (string) $r['reviewed_at'] : null,
            'source_url' => ($r['source_url'] ?? null) !== null && $r['source_url'] !== '' ? (string) $r['source_url'] : null,
            'created_at' => (string) $r['created_at'],
            'updated_at' => (string) ($r['updated_at'] ?? $r['created_at']),
        ];
    }

    /**
     * Normalize a raw progress row to strict types.
     *
     * @param array<string, mixed>|null $r
     * @return array<string, mixed>|null
     */
    private function progressRow(?array $r): ?array
    {
        if ($r === null) {
            return null;
        }

        return [
            'id' => (int) $r['id'],
            'title' => (string) $r['title'],
            'note' => (string) ($r['note'] ?? ''),
            'status' => (string) $r['status'],
            'parent_id' => ($r['parent_id'] ?? null) !== null ? (int) $r['parent_id'] : null,
            'wish_id' => ($r['wish_id'] ?? null) !== null ? (int) $r['wish_id'] : null,
            'position' => (int) ($r['position'] ?? 0),
            'created_by' => ($r['created_by'] ?? null) !== null ? (int) $r['created_by'] : null,
            'seed_key' => ($r['seed_key'] ?? null) !== null ? (string) $r['seed_key'] : null,
            'created_at' => (string) $r['created_at'],
            'updated_at' => (string) ($r['updated_at'] ?? $r['created_at']),
        ];
    }

    private function iso(?string $dt): ?string
    {
        if ($dt === null || $dt === '') {
            return null;
        }
        if (str_contains($dt, 'T')) {
            return $dt;
        }

        return str_replace(' ', 'T', $dt).'Z';
    }
}
