<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Daily;

use WerdenScience\Theme\Wishes\WishException;
use WerdenScience\Theme\Wishes\WishRules;
use WerdenScience\Theme\Wishes\WishService;
use WerdenScience\Theme\Wishes\WishStore;

/**
 * W738 — assembles the admin "每日汇总" (daily summary) read model and handles
 * "转为愿望" (convert a forum post into a wish).
 *
 * Read-only except convertToWish(); all day windows are Asia/Shanghai natural
 * days converted to UTC for DB comparisons. Every list ignores hidden content.
 */
final class DailySummaryService
{
    private ?\DateTimeImmutable $clock = null;

    public function __construct(
        private readonly DailySummaryStore $store,
        private readonly WishStore $wishes,
        private readonly WishService $wishService,
    ) {
    }

    /** Test hook: freeze "now". */
    public function setClock(?\DateTimeImmutable $now): void
    {
        $this->clock = $now;
    }

    public function now(): \DateTimeImmutable
    {
        return $this->clock ?? new \DateTimeImmutable('now', new \DateTimeZone('UTC'));
    }

    /**
     * @return array<string, mixed>
     */
    public function summary(mixed $rangeInput = 'today'): array
    {
        $range = DailyRules::normalizeRange($rangeInput);
        $now = $this->now();
        $resolved = DailyRules::resolveRange($range, $now);
        $from = (string) $resolved['from'];
        $to = (string) $resolved['to'];

        $overview = [
            'new_discussions' => $this->store->countDiscussionsCreatedBetween($from, $to),
            'new_replies' => $this->store->countPostsCreatedBetween($from, $to, true),
            'new_users' => $this->store->countUsersJoinedBetween($from, $to),
            'active_authors' => $this->store->countActiveAuthorsBetween($from, $to),
        ];

        $discussions = [];
        foreach ($this->store->discussionsCreatedBetween($from, $to, DailyRules::LIST_LIMIT) as $row) {
            $discussions[] = $this->discussionDto($row);
        }

        $replies = [];
        foreach ($this->store->postsCreatedBetween($from, $to, true, DailyRules::LIST_LIMIT) as $row) {
            $replies[] = $this->replyDto($row);
        }

        // Per-tag dynamics: all tags (0 counts included), busiest first.
        $counts = $this->store->tagCountsBetween($from, $to);
        $tags = [];
        foreach ($this->store->allTags() as $tag) {
            $id = (int) ($tag['id'] ?? 0);
            $c = $counts[$id] ?? [];
            $tags[] = [
                'id' => $id,
                'name' => (string) ($tag['name'] ?? ''),
                'slug' => (string) ($tag['slug'] ?? ''),
                'new_discussions' => (int) ($c['new_discussions'] ?? 0),
                'new_replies' => (int) ($c['new_replies'] ?? 0),
            ];
        }
        usort($tags, static function (array $a, array $b): int {
            $ta = $a['new_discussions'] + $a['new_replies'];
            $tb = $b['new_discussions'] + $b['new_replies'];

            return [$tb, $a['name'], $a['id']] <=> [$ta, $b['name'], $b['id']];
        });

        // 7-day trend table (new discussions / replies / users per local day).
        $trend = [];
        foreach ($resolved['trend_days'] as $day) {
            $trend[] = [
                'date' => (string) $day['date'],
                'label' => (string) $day['label'],
                'new_discussions' => $this->store->countDiscussionsCreatedBetween((string) $day['from'], (string) $day['to']),
                'new_replies' => $this->store->countPostsCreatedBetween((string) $day['from'], (string) $day['to'], true),
                'new_users' => $this->store->countUsersJoinedBetween((string) $day['from'], (string) $day['to']),
            ];
        }

        $needs = [
            'zero_reply' => $this->zeroReplySection($now),
            'flags' => $this->flagsSection(),
            'pending_posts' => $this->pendingSection(),
            'hidden' => $this->hiddenSection($from, $to),
            'ai_review' => $this->aiReviewSection($from, $to),
            'wishes' => $this->wishesSection($now),
        ];

        return [
            'range' => $resolved['range'],
            'range_label' => $resolved['range_label'],
            'range_title' => $resolved['title'],
            'timezone' => DailyRules::TIMEZONE,
            'generated_at' => DailyRules::isoUtc(DailyRules::normalizeUtc($now)),
            'generated_at_local' => DailyRules::formatLocal($now),
            'window' => [
                'title' => $resolved['title'],
                'date' => $resolved['date'],
                'from' => DailyRules::isoUtc($from),
                'to' => DailyRules::isoUtc($to),
                'from_local' => $resolved['from_local'],
                'to_local' => $resolved['to_local'],
                'days' => array_map(static fn (array $d): array => [
                    'date' => $d['date'],
                    'label' => $d['label'],
                    'from' => DailyRules::isoUtc($d['from']),
                    'to' => DailyRules::isoUtc($d['to']),
                ], $resolved['days']),
            ],
            'overview' => $overview,
            'list_limit' => DailyRules::LIST_LIMIT,
            'new_discussions' => $discussions,
            'new_discussions_total' => $overview['new_discussions'],
            'new_replies' => $replies,
            'new_replies_total' => $overview['new_replies'],
            'tags' => $tags,
            'trend' => $trend,
            'needs_attention' => $needs,
            'reminders' => $this->reminders($needs),
        ];
    }

    /**
     * Create a public wish from a forum discussion (admin-confirmed prefill).
     * Status defaults to observing ("新提交（观察期）"); planned also creates the linked progress item.
     * The wish submitter is the acting admin; the source post link is stored in forum_wishes.source_url.
     *
     * @param array<string, mixed> $input discussion_id, title?, description?, status?
     * @return array{wish: array<string, mixed>, source: array<string, mixed>}
     */
    public function convertToWish(int $managerId, array $input): array
    {
        $discussionId = DailyRules::positiveInt($input['discussion_id'] ?? null);
        if ($discussionId === null) {
            throw WishException::validation('缺少来源帖子编号。', 'INVALID_DISCUSSION_ID');
        }
        $discussion = $this->store->findDiscussion($discussionId);
        if ($discussion === null) {
            throw WishException::notFound('来源帖子不存在或已隐藏。', 'DISCUSSION_NOT_FOUND');
        }

        $suggestion = DailyRules::wishSuggestion((string) ($discussion['title'] ?? ''), (string) ($discussion['content'] ?? ''));
        $title = array_key_exists('title', $input) ? $input['title'] : $suggestion['title'];
        $description = array_key_exists('description', $input) ? $input['description'] : $suggestion['description'];
        $status = array_key_exists('status', $input) ? $input['status'] : 'observing';
        $sourceUrl = DailyRules::discussionUrl($discussionId);

        $result = $this->wishService->createWishFromPost($managerId, [
            'title' => $title,
            'description' => $description,
            'status' => $status,
        ], $sourceUrl);

        return [
            'wish' => $result['wish'],
            'source' => [
                'discussion_id' => $discussionId,
                'title' => (string) ($discussion['title'] ?? ''),
                'author_name' => (string) ($discussion['author_name'] ?? ''),
                'url' => $sourceUrl,
            ],
        ];
    }

    // ————————————————————————————————————————————————————————
    // DTO builders
    // ————————————————————————————————————————————————————————

    /**
     * @param array<string, mixed> $row
     * @return array<string, mixed>
     */
    private function discussionDto(array $row): array
    {
        $created = DailyRules::normalizeUtc($row['created_at'] ?? null);
        $tags = array_values(array_map('strval', is_array($row['tags'] ?? null) ? $row['tags'] : []));
        $commentCount = max(1, (int) ($row['comment_count'] ?? 1));

        return [
            'id' => (int) ($row['id'] ?? 0),
            'title' => (string) ($row['title'] ?? ''),
            'author' => [
                'id' => isset($row['user_id']) ? (int) $row['user_id'] : null,
                'name' => (string) ($row['author_name'] ?? ''),
            ],
            'author_name' => (string) ($row['author_name'] ?? ''),
            'tags' => $tags,
            'reply_count' => max(0, $commentCount - 1),
            'created_at' => DailyRules::isoUtc($created),
            'created_at_local' => DailyRules::formatLocal($created),
            'url' => DailyRules::discussionUrl((int) ($row['id'] ?? 0)),
            'is_sticky' => (bool) ($row['is_sticky'] ?? false),
            'is_private' => (bool) ($row['is_private'] ?? false),
            'excerpt' => DailyRules::excerpt((string) ($row['content'] ?? ''), DailyRules::EXCERPT_LENGTH),
        ];
    }

    /**
     * @param array<string, mixed> $row
     * @return array<string, mixed>
     */
    private function replyDto(array $row): array
    {
        $created = DailyRules::normalizeUtc($row['created_at'] ?? null);
        $discussionId = (int) ($row['discussion_id'] ?? 0);
        $number = isset($row['number']) ? (int) $row['number'] : null;

        return [
            'id' => (int) ($row['id'] ?? 0),
            'discussion_id' => $discussionId,
            'discussion_title' => (string) ($row['discussion_title'] ?? ''),
            'number' => $number,
            'author' => [
                'id' => isset($row['user_id']) ? (int) $row['user_id'] : null,
                'name' => (string) ($row['author_name'] ?? ''),
            ],
            'author_name' => (string) ($row['author_name'] ?? ''),
            'excerpt' => DailyRules::excerpt((string) ($row['content'] ?? ''), DailyRules::EXCERPT_LENGTH),
            'created_at' => DailyRules::isoUtc($created),
            'created_at_local' => DailyRules::formatLocal($created),
            'url' => DailyRules::discussionUrl($discussionId, $number),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function zeroReplySection(\DateTimeImmutable $now): array
    {
        $threads = [];
        $attention = 0;
        $nowUtc = DailyRules::normalizeUtc($now);
        foreach ($this->store->zeroReplyDiscussions(DailyRules::ZERO_REPLY_LIMIT) as $row) {
            $created = DailyRules::normalizeUtc($row['created_at'] ?? null);
            $age = DailyRules::ageHours($created, $now);
            $tags = array_values(array_map('strval', is_array($row['tags'] ?? null) ? $row['tags'] : []));
            $isSticky = (bool) ($row['is_sticky'] ?? false);
            $decision = DailyRules::zeroReplyAttention($tags, $isSticky, $age);
            if ($decision['needs_attention']) {
                $attention++;
            }
            $threads[] = [
                'id' => (int) ($row['id'] ?? 0),
                'title' => (string) ($row['title'] ?? ''),
                'author' => [
                    'id' => isset($row['user_id']) ? (int) $row['user_id'] : null,
                    'name' => (string) ($row['author_name'] ?? ''),
                ],
                'author_name' => (string) ($row['author_name'] ?? ''),
                'tags' => $tags,
                'created_at' => DailyRules::isoUtc($created),
                'created_at_local' => DailyRules::formatLocal($created),
                'age_hours' => $age,
                'is_sticky' => $isSticky,
                'is_private' => (bool) ($row['is_private'] ?? false),
                'url' => DailyRules::discussionUrl((int) ($row['id'] ?? 0)),
                'needs_attention' => $decision['needs_attention'],
                'attention_reason' => $decision['reason'],
            ];
        }
        usort($threads, static function (array $a, array $b): int {
            return [$b['needs_attention'], $b['age_hours'], $b['id']] <=> [$a['needs_attention'], $a['age_hours'], $a['id']];
        });

        return [
            'threads' => $threads,
            'total' => count($threads),
            'attention_count' => $attention,
            'note' => '无回复 = comment_count ≤ 1；待关注 = 「问题求助」标签无回复，或非置顶、非「官方公告」且已超过约 24 小时（沿用论坛反馈日报口径）。',
            'generated_at' => DailyRules::isoUtc($nowUtc),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function flagsSection(): array
    {
        $raw = $this->store->openFlags(DailyRules::FLAG_LIMIT);
        $items = [];
        foreach (($raw['items'] ?? []) as $row) {
            $created = DailyRules::normalizeUtc($row['created_at'] ?? null);
            $discussionId = isset($row['discussion_id']) ? (int) $row['discussion_id'] : null;
            $number = isset($row['post_number']) ? (int) $row['post_number'] : null;
            $items[] = [
                'id' => (int) ($row['id'] ?? 0),
                'post_id' => (int) ($row['post_id'] ?? 0),
                'discussion_id' => $discussionId,
                'discussion_title' => (string) ($row['discussion_title'] ?? ''),
                'post_number' => $number,
                'url' => $discussionId !== null ? DailyRules::discussionUrl($discussionId, $number) : null,
                'type' => (string) ($row['type'] ?? ''),
                'reason' => isset($row['reason']) && $row['reason'] !== '' ? (string) $row['reason'] : null,
                'reason_detail' => isset($row['reason_detail']) && $row['reason_detail'] !== '' ? (string) $row['reason_detail'] : null,
                'flagger' => (string) ($row['flagger_name'] ?? ''),
                'created_at' => DailyRules::isoUtc($created),
                'created_at_local' => DailyRules::formatLocal($created),
            ];
        }

        return [
            'available' => (bool) ($raw['available'] ?? false),
            'count' => (int) ($raw['count'] ?? count($items)),
            'items' => $items,
            'url' => '/flags',
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function pendingSection(): array
    {
        $raw = $this->store->pendingApprovals(DailyRules::PENDING_LIMIT);
        $posts = [];
        foreach (($raw['posts'] ?? []) as $row) {
            $created = DailyRules::normalizeUtc($row['created_at'] ?? null);
            $discussionId = (int) ($row['discussion_id'] ?? 0);
            $number = isset($row['number']) ? (int) $row['number'] : null;
            $posts[] = [
                'id' => (int) ($row['id'] ?? 0),
                'discussion_id' => $discussionId,
                'discussion_title' => (string) ($row['discussion_title'] ?? ''),
                'number' => $number,
                'author_name' => (string) ($row['author_name'] ?? ''),
                'excerpt' => DailyRules::excerpt((string) ($row['content'] ?? ''), DailyRules::EXCERPT_LENGTH),
                'url' => DailyRules::discussionUrl($discussionId, $number),
                'created_at' => DailyRules::isoUtc($created),
                'created_at_local' => DailyRules::formatLocal($created),
            ];
        }
        $discussions = [];
        foreach (($raw['discussions'] ?? []) as $row) {
            $created = DailyRules::normalizeUtc($row['created_at'] ?? null);
            $discussions[] = [
                'id' => (int) ($row['id'] ?? 0),
                'title' => (string) ($row['title'] ?? ''),
                'author_name' => (string) ($row['author_name'] ?? ''),
                'created_at' => DailyRules::isoUtc($created),
                'created_at_local' => DailyRules::formatLocal($created),
                'url' => DailyRules::discussionUrl((int) ($row['id'] ?? 0)),
            ];
        }

        return [
            'available' => (bool) ($raw['available'] ?? false),
            'posts_count' => (int) ($raw['posts_count'] ?? count($posts)),
            'discussions_count' => (int) ($raw['discussions_count'] ?? count($discussions)),
            'posts' => $posts,
            'discussions' => $discussions,
            'url' => '/flags',
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function hiddenSection(string $from, string $to): array
    {
        $raw = $this->store->hiddenContentBetween($from, $to, DailyRules::HIDDEN_LIMIT);
        $items = [];
        foreach (($raw['items'] ?? []) as $row) {
            $hiddenAt = DailyRules::normalizeUtc($row['hidden_at'] ?? null);
            $kind = (string) ($row['kind'] ?? 'post');
            $items[] = [
                'kind' => $kind,
                'kind_label' => $kind === 'discussion' ? '主题' : '帖子',
                'id' => (int) ($row['id'] ?? 0),
                'discussion_id' => isset($row['discussion_id']) ? (int) $row['discussion_id'] : null,
                'title' => (string) ($row['title'] ?? ''),
                'excerpt' => DailyRules::excerpt((string) ($row['excerpt'] ?? ''), DailyRules::EXCERPT_LENGTH),
                'hidden_at' => DailyRules::isoUtc($hiddenAt),
                'hidden_at_local' => DailyRules::formatLocal($hiddenAt),
                'hidden_by' => (string) ($row['hidden_by_name'] ?? ''),
            ];
        }

        return [
            'available' => (bool) ($raw['available'] ?? false),
            'posts' => (int) ($raw['hidden_posts'] ?? 0),
            'discussions' => (int) ($raw['hidden_discussions'] ?? 0),
            'items' => $items,
            'deleted_trackable' => false,
            'note' => '统计 hidden_at 落在时间窗内的隐藏帖子/主题；彻底删除的内容不保留记录，未计入。',
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function aiReviewSection(string $from, string $to): array
    {
        $raw = $this->store->aiReviewBetween($from, $to, DailyRules::AI_LOG_LIMIT);
        $summary = [];
        foreach (DailyRules::AI_RESULT_LABELS as $key => $label) {
            $summary[$key] = (int) ($raw['summary'][$key] ?? 0);
        }

        return [
            'available' => (bool) ($raw['available'] ?? false),
            'summary' => $summary,
            'labels' => DailyRules::AI_RESULT_LABELS,
            'called' => (int) ($raw['called'] ?? 0),
            'recent_rejected' => $this->aiLogRows($raw['recent_rejected'] ?? []),
            'recent_errors' => $this->aiLogRows($raw['recent_errors'] ?? []),
        ];
    }

    /**
     * @param array<int, mixed> $rows
     * @return list<array<string, mixed>>
     */
    private function aiLogRows(array $rows): array
    {
        $out = [];
        foreach ($rows as $row) {
            if (! is_array($row)) {
                continue;
            }
            $created = DailyRules::normalizeUtc($row['created_at'] ?? null);
            $result = (string) ($row['result'] ?? '');
            $kind = (string) ($row['kind'] ?? '');
            $out[] = [
                'id' => (int) ($row['id'] ?? 0),
                'user_id' => isset($row['user_id']) ? (int) $row['user_id'] : null,
                'username' => (string) ($row['username'] ?? ''),
                'discussion_id' => isset($row['discussion_id']) ? (int) $row['discussion_id'] : null,
                'kind' => $kind,
                'kind_label' => $kind === 'discussion' ? '新主题' : '回复',
                'title' => (string) ($row['title'] ?? ''),
                'excerpt' => (string) ($row['excerpt'] ?? ''),
                'result' => $result,
                'result_label' => DailyRules::AI_RESULT_LABELS[$result] ?? $result,
                'category' => isset($row['category']) && $row['category'] !== '' ? (string) $row['category'] : null,
                'reason' => isset($row['reason']) && $row['reason'] !== '' ? (string) $row['reason'] : null,
                'error' => isset($row['error']) && $row['error'] !== '' ? (string) $row['error'] : null,
                'created_at' => DailyRules::isoUtc($created),
                'created_at_local' => DailyRules::formatLocal($created),
            ];
        }

        return $out;
    }

    /**
     * @return array<string, mixed>
     */
    private function wishesSection(\DateTimeImmutable $now): array
    {
        $counts = array_fill_keys(['pending', 'observing', 'planned', 'in_progress', 'shipped', 'rejected'], 0);
        $merged = 0;
        $createdToday = 0;
        [$todayFrom, $todayTo] = WishRules::todayRangeUtc($now);

        foreach ($this->wishes->allWishes() as $row) {
            $status = (string) ($row['status'] ?? '');
            $created = DailyRules::normalizeUtc($row['created_at'] ?? null);
            if ($created !== null && $created >= $todayFrom && $created < $todayTo) {
                $createdToday++;
            }
            if (isset($row['merged_into_id']) && $row['merged_into_id'] !== null && $row['merged_into_id'] !== '') {
                $merged++;
                continue;
            }
            if (array_key_exists($status, $counts)) {
                $counts[$status]++;
            }
        }

        return [
            'pending' => $counts['pending'],
            'observing' => $counts['observing'],
            'planned' => $counts['planned'],
            'in_progress' => $counts['in_progress'],
            'shipped' => $counts['shipped'],
            'rejected' => $counts['rejected'],
            'merged' => $merged,
            'created_today' => $createdToday,
        ];
    }

    /**
     * @param array<string, mixed> $needs
     * @return list<array{key:string,label:string,count:int,target:?string,url:?string,level:string}>
     */
    private function reminders(array $needs): array
    {
        $ai = $needs['ai_review']['summary'];
        $items = [
            ['key' => 'pending_wishes', 'label' => '待审核愿望', 'count' => (int) $needs['wishes']['pending'], 'target' => 'pending', 'url' => null],
            ['key' => 'flags', 'label' => '未处理举报', 'count' => (int) $needs['flags']['count'], 'target' => 'url', 'url' => '/flags'],
            ['key' => 'pending_posts', 'label' => '待审帖子', 'count' => (int) $needs['pending_posts']['posts_count'], 'target' => 'url', 'url' => '/flags'],
            ['key' => 'ai_rejected', 'label' => 'AI 审查驳回', 'count' => (int) ($ai['rejected'] ?? 0), 'target' => 'ai', 'url' => null],
            ['key' => 'ai_errors', 'label' => 'AI 审查异常放行', 'count' => (int) ($ai['error'] ?? 0) + (int) ($ai['limit'] ?? 0) + (int) ($ai['unconfigured'] ?? 0), 'target' => 'ai', 'url' => null],
            ['key' => 'zero_reply', 'label' => '待关注无回复帖', 'count' => (int) $needs['zero_reply']['attention_count'], 'target' => 'none', 'url' => null],
        ];

        return array_map(static function (array $item): array {
            $item['level'] = $item['count'] > 0 ? 'warn' : 'ok';

            return $item;
        }, $items);
    }
}
