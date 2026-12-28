<?php

declare(strict_types=1);

namespace WerdenScience\Theme\AiReview;

use Closure;
use DateTimeImmutable;
use DateTimeZone;
use InvalidArgumentException;
use Throwable;

/**
 * W729 — AI pre-publication compliance review.
 *
 * Flow for a new post (checked in Flarum\Post\Event\Saving before the row is saved):
 *   1. admins and moderators (discussion.hide / post.hide) are exempt;
 *   2. master switch off -> allowed, no log;
 *   3. local daily call cap reached -> allowed + log (result=limit, called=false);
 *   4. call the official flarum/ai systemFeature via AiReviewer (timeout, then one retry
 *      for provider errors / unparseable replies);
 *   5. compliant=false -> rejected (the listener throws ValidationException, nothing saved);
 *      compliant=true -> allowed + log; errors / no key / no connection / official limit
 *      -> allowed + log (fail open, forum never stops posting because AI is unavailable).
 */
final class AiReviewService
{
    /** @var Closure(): DateTimeImmutable|null */
    private readonly ?Closure $clock;

    public function __construct(
        private readonly AiReviewSettingsStore $settings,
        private readonly AiReviewStore $store,
        private readonly AiReviewer $reviewer,
        private readonly AiReviewInspector $inspector,
        ?Closure $clock = null
    ) {
        $this->clock = $clock;
    }

    public function now(): DateTimeImmutable
    {
        return $this->clock !== null ? ($this->clock)() : new DateTimeImmutable('now', new DateTimeZone('UTC'));
    }

    public function isEnabled(): bool
    {
        return AiReviewRules::parseEnabled($this->settings->get(AiReviewRules::SETTING_ENABLED));
    }

    public function dailyLimit(): int
    {
        $raw = $this->settings->get(AiReviewRules::SETTING_DAILY_LIMIT);
        if ($raw === null || $raw === '') {
            return AiReviewRules::DEFAULT_DAILY_LIMIT;
        }
        try {
            return AiReviewRules::normalizeDailyLimit($raw);
        } catch (InvalidArgumentException) {
            return AiReviewRules::DEFAULT_DAILY_LIMIT;
        }
    }

    public function timeout(): int
    {
        $raw = $this->settings->get(AiReviewRules::SETTING_TIMEOUT);
        if ($raw === null || $raw === '') {
            return AiReviewRules::DEFAULT_TIMEOUT;
        }
        try {
            return AiReviewRules::normalizeTimeout($raw);
        } catch (InvalidArgumentException) {
            return AiReviewRules::DEFAULT_TIMEOUT;
        }
    }

    public function policyPrompt(): string
    {
        $raw = $this->settings->get(AiReviewRules::SETTING_PROMPT);
        if ($raw === null || trim($raw) === '') {
            return AiReviewRules::defaultPrompt();
        }

        return $raw;
    }

    public function isPromptCustom(): bool
    {
        $raw = $this->settings->get(AiReviewRules::SETTING_PROMPT);
        if ($raw === null || trim($raw) === '') {
            return false;
        }

        return trim($raw) !== AiReviewRules::defaultPrompt();
    }

    /** Local "today" (Asia/Shanghai) start, converted to UTC for DB comparisons. */
    public function dayStartUtc(?DateTimeImmutable $now = null): DateTimeImmutable
    {
        $now = $now ?? $this->now();

        return $now->setTimezone(new DateTimeZone(AiReviewRules::DAY_TIMEZONE))
            ->setTime(0, 0, 0)
            ->setTimezone(new DateTimeZone('UTC'));
    }

    /** @return array<string, mixed> */
    public function state(): array
    {
        $now = $this->now();
        $since = $this->dayStartUtc($now);
        $limit = $this->dailyLimit();
        $calls = $this->store->countSince($since);

        $summary = array_fill_keys(array_keys(AiReviewRules::RESULT_LABELS), 0);
        foreach ($this->store->summarySince($since) as $result => $count) {
            $summary[(string) $result] = (int) $count;
        }

        $ai = $this->inspector->inspect();

        return [
            'feature_key' => AiReviewRules::FEATURE_KEY,
            'settings' => [
                'enabled' => $this->isEnabled(),
                'prompt' => $this->policyPrompt(),
                'default_prompt' => AiReviewRules::defaultPrompt(),
                'prompt_is_custom' => $this->isPromptCustom(),
                'daily_limit' => $limit,
                'timeout' => $this->timeout(),
                'max_prompt_length' => AiReviewRules::MAX_PROMPT_LENGTH,
                'limits' => [
                    'daily_limit' => [AiReviewRules::MIN_DAILY_LIMIT, AiReviewRules::MAX_DAILY_LIMIT],
                    'timeout' => [AiReviewRules::MIN_TIMEOUT, AiReviewRules::MAX_TIMEOUT],
                ],
            ],
            'today' => [
                'date' => $now->setTimezone(new DateTimeZone(AiReviewRules::DAY_TIMEZONE))->format('Y-m-d'),
                'calls' => $calls,
                'limit' => $limit,
                'remaining' => max(0, $limit - $calls),
                'summary' => $summary,
            ],
            'ai' => $ai,
            'logs' => array_map([self::class, 'formatLog'], $this->store->recent(AiReviewRules::RECENT_LIMIT)),
            'recent_errors' => array_map([self::class, 'formatLog'], $this->store->recentErrors(AiReviewRules::RECENT_ERRORS_LIMIT)),
            'labels' => [
                'results' => AiReviewRules::RESULT_LABELS,
                'kinds' => AiReviewRules::KIND_LABELS,
            ],
        ];
    }

    /** @return array<string, mixed> */
    public function updateSettings(array $input): array
    {
        $known = ['enabled', 'daily_limit', 'timeout', 'prompt'];
        $touched = array_intersect($known, array_keys($input));
        if ($touched === []) {
            throw new InvalidArgumentException('没有可保存的设置。');
        }

        $enabled = null;
        $dailyLimit = null;
        $timeout = null;
        $prompt = null;

        if (array_key_exists('enabled', $input)) {
            $rawEnabled = $input['enabled'];
            if (is_bool($rawEnabled)) {
                $enabled = $rawEnabled;
            } elseif ($rawEnabled === 0 || $rawEnabled === 1) {
                $enabled = $rawEnabled === 1;
            } elseif (is_string($rawEnabled) && in_array(strtolower(trim($rawEnabled)), ['1', '0', 'true', 'false', 'yes', 'no', 'on', 'off'], true)) {
                $enabled = AiReviewRules::parseEnabled($rawEnabled);
            } else {
                throw new InvalidArgumentException('总开关必须是布尔值。');
            }
        }
        if (array_key_exists('daily_limit', $input)) {
            $dailyLimit = AiReviewRules::normalizeDailyLimit($input['daily_limit']);
        }
        if (array_key_exists('timeout', $input)) {
            $timeout = AiReviewRules::normalizeTimeout($input['timeout']);
        }
        if (array_key_exists('prompt', $input)) {
            $prompt = AiReviewRules::normalizePrompt($input['prompt']);
        }

        if ($enabled !== null) {
            $this->settings->set(AiReviewRules::SETTING_ENABLED, $enabled ? '1' : '0');
        }
        if ($dailyLimit !== null) {
            $this->settings->set(AiReviewRules::SETTING_DAILY_LIMIT, (string) $dailyLimit);
        }
        if ($timeout !== null) {
            $this->settings->set(AiReviewRules::SETTING_TIMEOUT, (string) $timeout);
        }
        if ($prompt !== null) {
            if ($prompt === AiReviewRules::defaultPrompt()) {
                $this->settings->delete(AiReviewRules::SETTING_PROMPT);
            } else {
                $this->settings->set(AiReviewRules::SETTING_PROMPT, $prompt);
            }
        }

        // Keep the official flarum/ai systemFeature flag in sync with our master switch,
        // so "add DeepSeek key + keep switch on" is all an admin has to do.
        $this->syncOfficialFeature($this->isEnabled());

        return $this->state();
    }

    /** @return array<string, mixed> */
    public function resetPrompt(): array
    {
        $this->settings->delete(AiReviewRules::SETTING_PROMPT);

        return $this->state();
    }

    /**
     * Store our enabled flag into the flarum-ai.features JSON map, preserving every
     * other feature's settings and preserving connection/model/limits chosen on the
     * official AI page.
     */
    public function syncOfficialFeature(bool $enabled): void
    {
        $raw = $this->settings->get(AiReviewRules::AI_FEATURES_SETTING);
        $features = [];
        if ($raw !== null && $raw !== '') {
            $decoded = json_decode($raw, true);
            if (is_array($decoded)) {
                $features = $decoded;
            }
        }

        $entry = $features[AiReviewRules::FEATURE_KEY] ?? null;
        if (! is_array($entry)) {
            $entry = AiReviewRules::defaultFeatureEntry();
        }
        $entry['enabled'] = $enabled;

        $features[AiReviewRules::FEATURE_KEY] = $entry;

        $json = json_encode($features, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        if (is_string($json)) {
            $this->settings->set(AiReviewRules::AI_FEATURES_SETTING, $json);
        }
    }

    /**
     * Called from the Post\Event\Saving listener for NEW posts only (edits are exempt).
     * Throws Flarum\Foundation\ValidationException when the content must be rejected.
     *
     * @param object $post  Flarum\Post\CommentPost (or a test double with the same public properties)
     * @param object $actor Flarum\User\User (or a test double)
     * @param array<string, mixed> $data Event's $data (JSON:API data of the request)
     * @param callable(int): ?object|null $discussionFinder resolves id -> Discussion-like object
     */
    public function guardPost(object $post, object $actor, array $data = [], ?callable $discussionFinder = null): void
    {
        if (! empty($post->exists)) {
            return;
        }
        if (! isset($actor->exists) || ! $actor->exists) {
            return;
        }
        if (method_exists($actor, 'isGuest') && $actor->isGuest()) {
            return;
        }
        if (method_exists($actor, 'isAdmin') && $actor->isAdmin()) {
            return;
        }
        // Optional moderator exemption (implemented via Flarum's standard moderation permissions).
        if (method_exists($actor, 'hasPermission') && ($actor->hasPermission('discussion.hide') || $actor->hasPermission('post.hide'))) {
            return;
        }

        $content = '';
        if (isset($post->content) && is_string($post->content)) {
            $content = $post->content;
        }
        if (trim($content) === '' && isset($data['attributes']['content']) && is_string($data['attributes']['content'])) {
            $content = $data['attributes']['content'];
        }
        if (trim($content) === '') {
            return;
        }

        $discussionId = 0;
        if (isset($post->discussion_id) && $post->discussion_id) {
            $discussionId = (int) $post->discussion_id;
        } elseif (isset($data['relationships']['discussion']['data']['id'])) {
            $discussionId = (int) $data['relationships']['discussion']['data']['id'];
        }

        $discussion = null;
        if ($discussionId > 0) {
            if ($discussionFinder !== null) {
                $discussion = $discussionFinder($discussionId);
            } elseif (class_exists(\Flarum\Discussion\Discussion::class)) {
                try {
                    $discussion = \Flarum\Discussion\Discussion::query()->find($discussionId);
                } catch (Throwable) {
                    $discussion = null;
                }
            }
        }

        $kind = ($discussion !== null && empty($discussion->first_post_id))
            ? AiReviewRules::KIND_DISCUSSION
            : AiReviewRules::KIND_REPLY;
        $title = ($discussion !== null && isset($discussion->title)) ? (string) $discussion->title : '';

        $decision = $this->reviewSubmission($actor, $kind, $title, $content, $discussionId ?: null);

        if ($decision['rejected'] === true) {
            throw new \Flarum\Foundation\ValidationException(['content' => (string) $decision['message']]);
        }
    }

    /**
     * Review one submission; always returns (never throws for AI/log problems).
     *
     * @return array{rejected: bool, result: string, message?: string, category?: ?string, reason?: ?string}
     */
    public function reviewSubmission(object $actor, string $kind, string $title, string $content, ?int $discussionId = null): array
    {
        if (! $this->isEnabled()) {
            return ['rejected' => false, 'result' => 'disabled'];
        }

        $now = $this->now();
        $base = [
            'user_id' => isset($actor->id) && is_numeric($actor->id) ? (int) $actor->id : null,
            'username' => isset($actor->username) ? AiReviewRules::truncate((string) $actor->username, 150) : null,
            'discussion_id' => $discussionId,
            'kind' => $kind === AiReviewRules::KIND_DISCUSSION ? AiReviewRules::KIND_DISCUSSION : AiReviewRules::KIND_REPLY,
            'title' => $title !== '' ? AiReviewRules::compact($title, 255) : null,
            'excerpt' => AiReviewRules::truncate($content, AiReviewRules::EXCERPT_LENGTH),
            'created_at' => $now->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s'),
        ];

        $limit = $this->dailyLimit();
        $calls = $this->store->countSince($this->dayStartUtc($now));
        if ($calls >= $limit) {
            $message = "今日 AI 审查调用已达本地每日上限（{$limit} 次），本条内容已放行并记录。";
            $this->safeLog($base + [
                'result' => AiReviewRules::RESULT_LIMIT,
                'called' => false,
                'error_code' => 'daily_limit',
                'error' => $message,
                'latency_ms' => 0,
            ]);

            return ['rejected' => false, 'result' => AiReviewRules::RESULT_LIMIT];
        }

        $policy = $this->policyPrompt();
        $timeout = $this->timeout();
        $attempts = 0;
        $totalLatency = 0;
        $outcome = null;

        do {
            $attempts++;
            try {
                $outcome = $this->reviewer->review($policy, $base['kind'], $title, $content, $timeout);
            } catch (Throwable $e) {
                $outcome = AiReviewOutcome::error('api_error', FlarumAiReviewer::safeError($e), true, null, null, 0);
            }
            $totalLatency += $outcome->latencyMs;
        } while ($outcome->retryable && $outcome->called && $attempts <= AiReviewRules::MAX_RETRIES);

        $this->safeLog($base + [
            'result' => $outcome->result,
            'category' => $outcome->category !== null ? AiReviewRules::compact($outcome->category, 80) : null,
            'reason' => $outcome->reason !== null ? AiReviewRules::compact($outcome->reason, AiReviewRules::REASON_STORED_LENGTH) : null,
            'error_code' => $outcome->errorCode,
            'error' => $outcome->error !== null ? AiReviewRules::compact($outcome->error, 300) : null,
            'called' => $outcome->called,
            'model' => $outcome->model !== null ? AiReviewRules::truncate($outcome->model, 120) : null,
            'connection' => $outcome->connection !== null ? AiReviewRules::truncate($outcome->connection, 120) : null,
            'latency_ms' => $totalLatency,
        ]);

        if ($outcome->isRejected()) {
            $category = $outcome->category !== null ? AiReviewRules::compact($outcome->category, 60) : '';
            $reason = $outcome->reason !== null ? AiReviewRules::compact($outcome->reason, AiReviewRules::REASON_USER_LENGTH) : '';
            $message = '发布未通过 AI 合规审查'
                .($category !== '' && $category !== '无' ? "（{$category}）" : '')
                .'：'.($reason !== '' ? $reason : '内容不符合社区合规要求')
                .'。请修改后重试。';

            return [
                'rejected' => true,
                'result' => AiReviewRules::RESULT_REJECTED,
                'message' => $message,
                'category' => $category,
                'reason' => $reason,
            ];
        }

        return ['rejected' => false, 'result' => $outcome->result];
    }

    /** @param array<string, mixed> $row */
    private function safeLog(array $row): void
    {
        try {
            $this->store->log($row);
        } catch (Throwable) {
            // Logging must never block or fail a post; the review outcome still applies.
        }
    }

    /** @param array<string, mixed> $row */
    public static function formatLog(array $row): array
    {
        $row['id'] = isset($row['id']) ? (int) $row['id'] : null;
        $row['user_id'] = isset($row['user_id']) && $row['user_id'] !== null ? (int) $row['user_id'] : null;
        $row['discussion_id'] = isset($row['discussion_id']) && $row['discussion_id'] !== null ? (int) $row['discussion_id'] : null;
        $row['called'] = ! empty($row['called']);
        $row['latency_ms'] = isset($row['latency_ms']) && $row['latency_ms'] !== null ? (int) $row['latency_ms'] : null;
        $result = (string) ($row['result'] ?? '');
        $kind = (string) ($row['kind'] ?? '');
        $row['result_label'] = AiReviewRules::resultLabel($result);
        $row['kind_label'] = AiReviewRules::kindLabel($kind);
        if (! empty($row['created_at']) && is_string($row['created_at'])) {
            // Database timestamps are UTC without an offset; parse them as UTC so the
            // ISO value is stable regardless of the PHP process timezone.
            $raw = $row['created_at'];
            $hasZone = preg_match('/(Z|[+-]\d\d:?\d\d)$/i', $raw) === 1;
            $ts = strtotime($hasZone ? $raw : $raw.' UTC');
            if ($ts !== false) {
                $row['created_at'] = gmdate('Y-m-d\TH:i:s\Z', $ts);
            }
        }

        return $row;
    }
}
