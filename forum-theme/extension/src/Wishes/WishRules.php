<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Wishes;

/**
 * Pure rules for the wishes / progress feature (no Flarum or DB dependency).
 *
 * Kept dependency-free so the exact rules can be verified by
 * `php tests/verify-wishes.php` without booting Flarum or PostgreSQL.
 */
final class WishRules
{
    public const DAY_LIMIT = 3;
    /** Site-local calendar day used for the "3 per day" rule (matches the prototype). */
    public const DAY_TIMEZONE = 'Asia/Shanghai';

    /** Stored wish statuses. `pending` is private to its submitter and managers. */
    public const WISH_STATUSES = ['pending', 'observing', 'planned', 'in_progress', 'shipped', 'rejected'];
    /** Statuses visible in the public wishes list (pending is never public). */
    public const PUBLIC_STATUSES = ['observing', 'planned', 'in_progress', 'shipped', 'rejected'];
    /** Statuses a manager may set directly (pending is only left through approve/reject). */
    public const MANAGEABLE_STATUSES = ['observing', 'planned', 'in_progress', 'shipped', 'rejected'];

    public const WISH_LABELS = [
        'pending' => '待审核',
        'observing' => '新提交（观察期）',
        'planned' => '已采纳（计划中）',
        'in_progress' => '开发中',
        'shipped' => '已上线',
        'rejected' => '暂不采纳',
        'merged' => '已合并',
    ];

    public const PROGRESS_STATUSES = ['done', 'in_progress', 'planned', 'unscheduled'];
    public const PROGRESS_LABELS = [
        'done' => '已完成',
        'in_progress' => '正在开发',
        'planned' => '计划开发',
        'unscheduled' => '还没排期',
    ];

    /** Wish status → the progress item status it creates / maps to. */
    public const WISH_TO_PROGRESS = ['planned' => 'planned', 'in_progress' => 'in_progress', 'shipped' => 'done'];
    /** Progress item status → the linked wish status it syncs to. */
    public const PROGRESS_TO_WISH = [
        'done' => 'shipped',
        'in_progress' => 'in_progress',
        'planned' => 'planned',
        'unscheduled' => 'planned',
    ];

    public const TITLE_MIN = 2;
    public const TITLE_MAX = 40;
    public const DESC_MIN = 4;
    public const DESC_MAX = 80;
    public const REASON_MIN = 1;
    public const REASON_MAX = 120;
    public const PROGRESS_TITLE_MIN = 2;
    public const PROGRESS_TITLE_MAX = 160;
    public const PROGRESS_NOTE_MAX = 200;
    /** v1.5.0 (W738): wish converted from a forum post keeps the source link (relative /d/<id>[/<number>]). */
    public const SOURCE_URL_MAX = 500;

    /** UTF-8 character length; works with or without mbstring. */
    public static function charLength(string $value): int
    {
        if (function_exists('mb_strlen')) {
            return mb_strlen($value, 'UTF-8');
        }

        $count = preg_match_all('/./us', $value);

        return $count === false ? strlen($value) : $count;
    }

    /** Trim, collapse internal whitespace, strip control characters. */
    public static function normalizeText(mixed $value): string
    {
        if (! is_string($value)) {
            return '';
        }

        $value = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $value) ?? $value;
        $value = preg_replace('/\s+/u', ' ', $value) ?? $value;

        return trim($value);
    }

    /**
     * Validate + normalize a wish submission.
     *
     * @return array{title: string, description: string}
     * @throws WishException
     */
    public static function validateWishInput(mixed $title, mixed $description): array
    {
        $title = self::normalizeText($title);
        $description = self::normalizeText($description);

        $titleLen = self::charLength($title);
        if ($titleLen < self::TITLE_MIN) {
            throw WishException::validation('请填写愿望名（至少 2 个字）。', 'INVALID_TITLE');
        }
        if ($titleLen > self::TITLE_MAX) {
            throw WishException::validation('愿望名最多 40 个字。', 'INVALID_TITLE');
        }

        $descLen = self::charLength($description);
        if ($descLen < self::DESC_MIN) {
            throw WishException::validation('请用一句话说明这个愿望（至少 4 个字）。', 'INVALID_DESCRIPTION');
        }
        if ($descLen > self::DESC_MAX) {
            throw WishException::validation('一句话说明最多 80 个字。', 'INVALID_DESCRIPTION');
        }

        return ['title' => $title, 'description' => $description];
    }

    /**
     * Validate a rejection reason (required when rejecting).
     */
    public static function validateReason(mixed $reason): string
    {
        $reason = self::normalizeText($reason);
        $len = self::charLength($reason);
        if ($len < self::REASON_MIN) {
            throw WishException::validation('拒绝时必须写明理由。', 'INVALID_REASON');
        }
        if ($len > self::REASON_MAX) {
            throw WishException::validation('拒绝理由最多 120 个字。', 'INVALID_REASON');
        }

        return $reason;
    }

    /**
     * Optional source forum link for a wish (v1.5.0 / W738 "转为愿望").
     * Only site-relative discussion links are accepted: /d/<id> or /d/<id>/<postNumber>.
     * Anything else (javascript:, external URLs, junk) is rejected with 422.
     */
    public static function validateSourceUrl(mixed $url): ?string
    {
        if ($url === null || $url === '') {
            return null;
        }
        if (! is_string($url)) {
            throw WishException::validation('来源帖子链接无效。', 'INVALID_SOURCE');
        }
        $url = trim($url);
        if ($url === '') {
            return null;
        }
        if (strlen($url) > self::SOURCE_URL_MAX || preg_match('#^/d/([1-9]\d{0,9})(?:/([1-9]\d{0,9}))?$#', $url) !== 1) {
            throw WishException::validation('来源帖子链接无效。', 'INVALID_SOURCE');
        }

        return $url;
    }

    public static function assertWishStatus(string $status): string
    {
        if (! in_array($status, self::WISH_STATUSES, true)) {
            throw WishException::validation('无效的愿望状态。', 'INVALID_STATUS');
        }

        return $status;
    }

    public static function assertManageableWishStatus(string $status): string
    {
        if (! in_array($status, self::MANAGEABLE_STATUSES, true)) {
            throw WishException::validation('无效的愿望状态。', 'INVALID_STATUS');
        }

        return $status;
    }

    public static function assertProgressStatus(string $status): string
    {
        if (! in_array($status, self::PROGRESS_STATUSES, true)) {
            throw WishException::validation('无效的进度状态。', 'INVALID_STATUS');
        }

        return $status;
    }

    /** Validate progress title (2–160 chars; long ones are kept verbatim for admin entries). */
    public static function validateProgressTitle(mixed $title): string
    {
        $title = self::normalizeText($title);
        $len = self::charLength($title);
        if ($len < self::PROGRESS_TITLE_MIN) {
            throw WishException::validation('请填写进度条目标题（至少 2 个字）。', 'INVALID_TITLE');
        }
        if ($len > self::PROGRESS_TITLE_MAX) {
            throw WishException::validation('进度条目标题最多 160 个字。', 'INVALID_TITLE');
        }

        return $title;
    }

    public static function validateProgressNote(mixed $note): string
    {
        $note = self::normalizeText($note);
        if (self::charLength($note) > self::PROGRESS_NOTE_MAX) {
            throw WishException::validation('进度条目说明最多 200 个字。', 'INVALID_NOTE');
        }

        return $note;
    }

    /**
     * Interpret a parent_id input: null / '' / missing → null; otherwise a positive integer.
     *
     * @throws WishException
     */
    public static function normalizeParentId(mixed $value): ?int
    {
        if ($value === null || $value === '' || $value === false) {
            return null;
        }
        if (is_int($value) && $value > 0) {
            return $value;
        }
        if (is_string($value) && ctype_digit($value) && (int) $value > 0) {
            return (int) $value;
        }

        throw WishException::validation('父项无效。', 'INVALID_PARENT');
    }

    /**
     * Validate the parent relation for creating / moving a progress item.
     *
     * Tree rules (max two levels):
     *  - a parent must exist and be top-level (parent.parent_id === null);
     *  - an item that already has children must stay top-level;
     *  - an item can never be its own parent.
     *
     * @param array|null $parentRow the row of the requested parent (or null if missing / none requested)
     * @param int $itemId 0 when creating; existing id when updating
     * @param bool $itemHasChildren whether the item being moved already has children
     * @throws WishException
     */
    public static function validateParentRelation(?array $parentRow, ?int $parentId, int $itemId = 0, bool $itemHasChildren = false): ?int
    {
        if ($parentId === null) {
            return null;
        }
        if ($itemHasChildren) {
            throw WishException::validation('含有子项的大类必须保持为顶级条目，不能移动到其他大类下。', 'PARENT_NOT_ALLOWED');
        }
        if ($parentId === $itemId) {
            throw WishException::validation('不能把条目设为自身的子项。', 'INVALID_PARENT');
        }
        if ($parentRow === null) {
            throw WishException::validation('父项不存在，请重新选择。', 'INVALID_PARENT');
        }
        if ($parentRow['parent_id'] !== null && $parentRow['parent_id'] !== '') {
            throw WishException::validation('最多支持两级：只能挂在顶级大类下，子项不能再建子项。', 'INVALID_PARENT');
        }

        return $parentId;
    }

    /** Public visibility of a wish row (pending and merged items never appear publicly). */
    public static function isPublicWish(array $wish): bool
    {
        return in_array($wish['status'] ?? '', self::PUBLIC_STATUSES, true)
            && ($wish['merged_into_id'] ?? null) === null;
    }

    public static function canVote(array $wish): bool
    {
        return self::isPublicWish($wish);
    }

    public static function progressStatusForWish(string $wishStatus): ?string
    {
        return self::WISH_TO_PROGRESS[$wishStatus] ?? null;
    }

    public static function wishStatusForProgress(string $progressStatus): ?string
    {
        return self::PROGRESS_TO_WISH[$progressStatus] ?? null;
    }

    /**
     * UTC range [from, to) of the site-local calendar day containing $now.
     *
     * @return array{0: string, 1: string}
     */
    public static function todayRangeUtc(?\DateTimeImmutable $now = null): array
    {
        $tz = new \DateTimeZone(self::DAY_TIMEZONE);
        $utc = new \DateTimeZone('UTC');
        $localNow = $now ? $now->setTimezone($tz) : new \DateTimeImmutable('now', $tz);
        $start = $localNow->setTime(0, 0, 0);
        $end = $start->modify('+1 day');

        return [
            $start->setTimezone($utc)->format('Y-m-d H:i:s'),
            $end->setTimezone($utc)->format('Y-m-d H:i:s'),
        ];
    }

    /** ISO-8601 UTC timestamp for "now" (nullable $now for tests). */
    public static function nowUtc(?\DateTimeImmutable $now = null): string
    {
        return ($now ?? new \DateTimeImmutable('now'))->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s');
    }
}
