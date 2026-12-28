<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Daily;

use WerdenScience\Theme\Wishes\WishException;

/**
 * W738 — pure rules for the admin "daily summary" (每日汇总) tab.
 *
 * No Flarum / DB dependency so the calendar window, timezone boundaries and
 * attention rules can be verified without booting Flarum or PostgreSQL.
 * All ranges are Asia/Shanghai natural days; DB comparisons use UTC.
 */
final class DailyRules
{
    public const TIMEZONE = 'Asia/Shanghai';

    public const RANGES = ['today', 'yesterday', '7d'];
    public const RANGE_LABELS = [
        'today' => '今天',
        'yesterday' => '昨天',
        '7d' => '近 7 天',
    ];

    /** Zero-reply threads older than this need attention (same as the forum feedback daily script). */
    public const ZERO_REPLY_HOURS = 24;
    public const HELP_TAG = '问题求助';
    public const OFFICIAL_TAG = '官方公告';

    /** Max rows returned in list sections; totals come from separate COUNT queries. */
    public const LIST_LIMIT = 100;
    public const ZERO_REPLY_LIMIT = 100;
    public const FLAG_LIMIT = 20;
    public const PENDING_LIMIT = 20;
    public const HIDDEN_LIMIT = 20;
    public const AI_LOG_LIMIT = 10;
    public const EXCERPT_LENGTH = 160;

    /** Suggestion limits for a wish converted from a post (matches WishRules title/description caps). */
    public const WISH_TITLE_MAX = 40;
    public const WISH_DESCRIPTION_MAX = 80;

    public const AI_RESULT_LABELS = [
        'passed' => '通过',
        'rejected' => '驳回',
        'error' => '错误放行',
        'limit' => '超限放行',
        'unconfigured' => '未配置放行',
    ];

    /**
     * Validate the ?range= query value. Missing/empty → today; garbage → 422.
     */
    public static function normalizeRange(mixed $range): string
    {
        if ($range === null || $range === '') {
            return 'today';
        }
        if (! is_string($range) || ! in_array($range, self::RANGES, true)) {
            throw new WishException('INVALID_RANGE', 422, '无效的时间范围，可选 today / yesterday / 7d。');
        }

        return $range;
    }

    /**
     * Resolve a range into UTC DB bounds, local labels and the 7-day trend buckets.
     *
     * @return array<string, mixed>
     */
    public static function resolveRange(string $range, \DateTimeImmutable $now): array
    {
        $range = self::normalizeRange($range);
        $tz = new \DateTimeZone(self::TIMEZONE);
        $utc = new \DateTimeZone('UTC');

        $localNow = $now->setTimezone($tz);
        $todayStart = $localNow->setTime(0, 0, 0);

        if ($range === 'today') {
            $start = $todayStart;
            $end = $todayStart->modify('+1 day');
            $lastDay = $todayStart;
        } elseif ($range === 'yesterday') {
            $start = $todayStart->modify('-1 day');
            $end = $todayStart;
            $lastDay = $start;
        } else {
            $start = $todayStart->modify('-6 days');
            $end = $todayStart->modify('+1 day');
            $lastDay = $todayStart;
        }

        $days = [];
        for ($d = $start; $d < $end; $d = $d->modify('+1 day')) {
            $days[] = self::dayInfo($d, $utc);
        }

        // 7-day trend: the 7 local days ending with the last day of the selected range.
        $trendStart = $lastDay->modify('-6 days');
        $trend = [];
        for ($i = 0; $i < 7; $i++) {
            $trend[] = self::dayInfo($trendStart->modify('+'.$i.' days'), $utc);
        }

        $dayLabel = static fn (\DateTimeImmutable $d): string => $d->format('n').' 月 '.$d->format('j').' 日';
        if ($range === 'today') {
            $title = '今天（'.$dayLabel($todayStart).'）';
        } elseif ($range === 'yesterday') {
            $title = '昨天（'.$dayLabel($lastDay).'）';
        } else {
            $title = '近 7 天（'.$dayLabel($start).' – '.$dayLabel($lastDay).'）';
        }

        return [
            'range' => $range,
            'range_label' => self::RANGE_LABELS[$range],
            'title' => $title,
            'date' => $lastDay->format('Y-m-d'),
            'from' => $start->setTimezone($utc)->format('Y-m-d H:i:s'),
            'to' => $end->setTimezone($utc)->format('Y-m-d H:i:s'),
            'from_local' => $start->format('Y-m-d H:i'),
            'to_local' => $end->format('Y-m-d H:i'),
            'days' => $days,
            'trend_days' => $trend,
        ];
    }

    /**
     * @return array{date: string, label: string, from: string, to: string}
     */
    private static function dayInfo(\DateTimeImmutable $localStart, \DateTimeZone $utc): array
    {
        $end = $localStart->modify('+1 day');

        return [
            'date' => $localStart->format('Y-m-d'),
            'label' => $localStart->format('m-d'),
            'from' => $localStart->setTimezone($utc)->format('Y-m-d H:i:s'),
            'to' => $end->setTimezone($utc)->format('Y-m-d H:i:s'),
        ];
    }

    /**
     * Convert a stored UTC 'Y-m-d H:i:s' string to an ISO-8601 UTC timestamp.
     */
    public static function isoUtc(mixed $utc): ?string
    {
        $normalized = self::normalizeUtc($utc);
        if ($normalized === null) {
            return null;
        }

        return str_replace(' ', 'T', $normalized).'Z';
    }

    /**
     * Normalize a DB datetime (string / DateTimeInterface) to UTC 'Y-m-d H:i:s'.
     */
    public static function normalizeUtc(mixed $value): ?string
    {
        if ($value === null || $value === '') {
            return null;
        }
        if ($value instanceof \DateTimeInterface) {
            return \DateTimeImmutable::createFromInterface($value)->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s');
        }

        $raw = trim((string) $value);
        if ($raw === '') {
            return null;
        }
        $hasZone = preg_match('/(Z|[+-]\d\d:?\d\d)$/i', $raw) === 1 || str_contains($raw, '+00') || str_contains($raw, 'GMT');
        $ts = $hasZone ? strtotime($raw) : strtotime($raw.' UTC');

        return $ts === false ? null : gmdate('Y-m-d H:i:s', $ts);
    }

    /**
     * Format a stored UTC timestamp in the site timezone (Asia/Shanghai).
     */
    public static function formatLocal(mixed $utc, string $format = 'Y-m-d H:i'): string
    {
        $normalized = self::normalizeUtc($utc);
        if ($normalized === null) {
            return '';
        }
        $dt = \DateTimeImmutable::createFromFormat('Y-m-d H:i:s', $normalized, new \DateTimeZone('UTC'));
        if ($dt === false) {
            return '';
        }

        return $dt->setTimezone(new \DateTimeZone(self::TIMEZONE))->format($format);
    }

    /** Hours elapsed from $utc until $now (one decimal, never negative). */
    public static function ageHours(mixed $utc, \DateTimeImmutable $now): float
    {
        $normalized = self::normalizeUtc($utc);
        if ($normalized === null) {
            return 0.0;
        }
        $ts = strtotime($normalized.' UTC');
        if ($ts === false) {
            return 0.0;
        }

        return max(0.0, round(($now->getTimestamp() - $ts) / 3600, 1));
    }

    /**
     * Plain-text excerpt of post content (strips HTML tags / collapses whitespace,
     * truncates by UTF-8 characters with an ellipsis).
     */
    public static function excerpt(mixed $content, int $limit = self::EXCERPT_LENGTH): string
    {
        if (! is_string($content)) {
            return '';
        }
        $text = html_entity_decode(strip_tags($content), ENT_QUOTES | ENT_HTML5, 'UTF-8');
        $text = preg_replace('/\s+/u', ' ', $text) ?? $text;
        $text = trim($text);
        if ($text === '') {
            return '';
        }

        $len = function_exists('mb_strlen') ? mb_strlen($text, 'UTF-8') : (preg_match_all('/./us', $text) ?: 0);
        if ($len <= $limit) {
            return $text;
        }
        $cut = function_exists('mb_substr') ? mb_substr($text, 0, max(0, $limit - 1), 'UTF-8') : substr($text, 0, max(0, $limit - 1));

        return rtrim($cut).'…';
    }

    /** Truncate plain text to at most $limit characters (adds an ellipsis when cut). */
    public static function truncate(mixed $text, int $limit): string
    {
        $text = trim(preg_replace('/\s+/u', ' ', (string) $text) ?? (string) $text);
        if ($text === '') {
            return '';
        }
        $len = function_exists('mb_strlen') ? mb_strlen($text, 'UTF-8') : (preg_match_all('/./us', $text) ?: 0);
        if ($len <= $limit) {
            return $text;
        }
        $cut = function_exists('mb_substr') ? mb_substr($text, 0, max(0, $limit - 1), 'UTF-8') : substr($text, 0, max(0, $limit - 1));

        return rtrim($cut).'…';
    }

    /**
     * Zero-reply attention rules, mirroring analysis/forum-daily/collect-daily.mjs:
     *  - a zero-reply thread tagged 「问题求助」 always needs attention;
     *  - otherwise a non-sticky, non-「官方公告」 thread with no reply for >= 24h needs attention.
     *
     * @param string[] $tagNames
     * @return array{needs_attention: bool, reason: string}
     */
    public static function zeroReplyAttention(array $tagNames, bool $isSticky, float $ageHours): array
    {
        $hasHelp = in_array(self::HELP_TAG, $tagNames, true);
        $isOfficial = in_array(self::OFFICIAL_TAG, $tagNames, true);

        if ($hasHelp) {
            return ['needs_attention' => true, 'reason' => '「问题求助」标签暂无回复'];
        }
        if (! $isSticky && ! $isOfficial && $ageHours >= self::ZERO_REPLY_HOURS) {
            return ['needs_attention' => true, 'reason' => '超过 24 小时仍无回复'];
        }
        if ($isSticky || $isOfficial) {
            return ['needs_attention' => false, 'reason' => '置顶/官方公告不计入待关注'];
        }

        return ['needs_attention' => false, 'reason' => '未满 24 小时'];
    }

    /** Forum discussion URL (post number appended only when it points to a real reply). */
    public static function discussionUrl(int $discussionId, ?int $postNumber = null): string
    {
        $url = '/d/'.$discussionId;
        if ($postNumber !== null && $postNumber > 1) {
            $url .= '/'.$postNumber;
        }

        return $url;
    }

    /** Validate a positive integer id from query/body input; null when invalid. */
    public static function positiveInt(mixed $value): ?int
    {
        if (is_int($value) && $value > 0) {
            return $value;
        }
        if (is_string($value) && ctype_digit($value) && (int) $value > 0) {
            return (int) $value;
        }

        return null;
    }

    /**
     * Suggested wish fields for "转为愿望": title ≤ 40 chars, description ≤ 80 chars.
     *
     * @return array{title: string, description: string}
     */
    public static function wishSuggestion(string $title, string $content): array
    {
        $cleanTitle = trim(preg_replace('/\s+/u', ' ', $title) ?? $title);
        $excerpt = self::excerpt($content, 400);

        return [
            'title' => self::truncate($cleanTitle, self::WISH_TITLE_MAX),
            'description' => self::truncate($excerpt, self::WISH_DESCRIPTION_MAX),
        ];
    }
}
