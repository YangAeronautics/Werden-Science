<?php

declare(strict_types=1);

namespace WerdenScience\Theme\AiReview;

use InvalidArgumentException;

/**
 * W729 — constants, defaults and pure validation helpers for AI pre-publication review.
 *
 * The review reuses the official flarum/ai extension: a system feature
 * (FEATURE_KEY) registered through Flarum\Ai\Extend\Ai, with the admin's
 * DeepSeek connection/key configured in /admin → AI → Connections.
 */
final class AiReviewRules
{
    /** Official flarum/ai systemFeature key (lower-case, dot-separated). */
    public const FEATURE_KEY = 'werden-science-theme.ai-review';

    /** flarum/ai features setting (JSON map keyed by feature key). */
    public const AI_FEATURES_SETTING = 'flarum-ai.features';

    public const SETTING_ENABLED = 'werden-ai-review.enabled';
    public const SETTING_DAILY_LIMIT = 'werden-ai-review.daily_limit';
    public const SETTING_TIMEOUT = 'werden-ai-review.timeout';
    public const SETTING_PROMPT = 'werden-ai-review.prompt';

    /** Master switch default: ON, so an admin only has to add the DeepSeek API key. */
    public const DEFAULT_ENABLED = true;
    public const DEFAULT_DAILY_LIMIT = 300;
    public const DEFAULT_TIMEOUT = 8;

    public const MIN_DAILY_LIMIT = 1;
    public const MAX_DAILY_LIMIT = 5000;
    public const MIN_TIMEOUT = 3;
    public const MAX_TIMEOUT = 30;
    public const MAX_PROMPT_LENGTH = 4000;

    /** Retries after the first failed / unparseable call (total attempts <= 1 + MAX_RETRIES). */
    public const MAX_RETRIES = 1;

    /** Local daily call cap resets at midnight in this timezone. */
    public const DAY_TIMEZONE = 'Asia/Shanghai';

    public const RECENT_LIMIT = 50;
    public const RECENT_ERRORS_LIMIT = 10;

    public const KIND_DISCUSSION = 'discussion';
    public const KIND_REPLY = 'reply';

    public const RESULT_PASSED = 'passed';
    public const RESULT_REJECTED = 'rejected';
    public const RESULT_ERROR = 'error';
    public const RESULT_LIMIT = 'limit';
    public const RESULT_UNCONFIGURED = 'unconfigured';

    public const RESULT_LABELS = [
        self::RESULT_PASSED => '通过',
        self::RESULT_REJECTED => '驳回',
        self::RESULT_ERROR => '错误放行',
        self::RESULT_LIMIT => '超限放行',
        self::RESULT_UNCONFIGURED => '未配置放行',
    ];

    public const KIND_LABELS = [
        self::KIND_DISCUSSION => '新主题',
        self::KIND_REPLY => '回复',
    ];

    public const EXCERPT_LENGTH = 500;
    public const REASON_STORED_LENGTH = 240;
    public const REASON_USER_LENGTH = 120;

    public const DEFAULT_PROMPT = <<<'PROMPT'
你是「Werden Science」科研社区的内容合规审查员。请判断下面这条用户发布的内容（新主题标题与首帖正文，或回复正文）是否违反社区合规底线。
审查范围（只按以下底线判断，不做观点、立场、学术质量或内容筛选）：
1. 违法违规：违法犯罪交易、危险物品制作、规避监管等；
2. 色情低俗：露骨色情、招嫖、性暗示引流；
3. 暴力恐怖：宣扬暴力、恐怖主义、自伤自杀鼓励；
4. 人身攻击或辱骂：针对个人的侮辱、威胁、骚扰、仇恨言论；
5. 广告引流：商业广告、站外联系方式（微信号、QQ、手机号、外链引流）、二维码、拉群等；
6. 诈骗：虚假承诺、钓鱼、刷单、冒充官方或他人；
7. 隐私泄露：泄露他人身份证号、手机号、住址、病历等个人敏感信息（学术讨论中公开的论文作者、机构信息不算）；
8. 恶意灌水：无意义刷屏、重复粘贴、纯表情或乱码。
重要：不要误拦正常的学术讨论与科研用语。医学、生物学、化学、人工智能、软件工程、论文写作、数据、代码、实验方法、统计等专业术语与讨论（包括合规前提下的安全性、风险、伦理讨论）均应视为合规；对边界内容宁可放行。
请只输出一个 JSON 对象，不要输出 markdown 代码块、解释或多余文字。JSON 字段：
- compliant：boolean，true 表示合规可发布，false 表示违规应驳回；
- category：string，不合规时填写上面 8 类之一的简短名称（如“广告引流”），合规时填“无”；
- reason：string，简体中文简短理由（不合规时不超过 60 字，指出具体违规点；合规时不超过 30 字）。
PROMPT;

    public static function defaultPrompt(): string
    {
        return self::DEFAULT_PROMPT;
    }

    /** @return array{enabled: bool, daily_limit: int, timeout: int, prompt: string, prompt_is_custom: bool} */
    public static function defaults(): array
    {
        return [
            'enabled' => self::DEFAULT_ENABLED,
            'daily_limit' => self::DEFAULT_DAILY_LIMIT,
            'timeout' => self::DEFAULT_TIMEOUT,
            'prompt' => self::DEFAULT_PROMPT,
            'prompt_is_custom' => false,
        ];
    }

    public static function parseEnabled(mixed $value, ?bool $fallback = null): bool
    {
        if ($value === null) {
            return $fallback ?? self::DEFAULT_ENABLED;
        }
        if (is_bool($value)) {
            return $value;
        }
        if (is_int($value)) {
            return $value !== 0;
        }
        if (is_string($value)) {
            $v = strtolower(trim($value));
            if (in_array($v, ['1', 'true', 'yes', 'on'], true)) {
                return true;
            }
            if (in_array($v, ['0', 'false', 'no', 'off', ''], true)) {
                return false;
            }
        }

        return $fallback ?? self::DEFAULT_ENABLED;
    }

    public static function normalizeDailyLimit(mixed $value): int
    {
        $n = self::intOrFail($value, '每日调用上限');
        if ($n < self::MIN_DAILY_LIMIT || $n > self::MAX_DAILY_LIMIT) {
            throw new InvalidArgumentException('每日调用上限必须是 '.self::MIN_DAILY_LIMIT.'–'.self::MAX_DAILY_LIMIT.' 之间的整数。');
        }

        return $n;
    }

    public static function normalizeTimeout(mixed $value): int
    {
        $n = self::intOrFail($value, '调用超时');
        if ($n < self::MIN_TIMEOUT || $n > self::MAX_TIMEOUT) {
            throw new InvalidArgumentException('调用超时必须是 '.self::MIN_TIMEOUT.'–'.self::MAX_TIMEOUT.' 秒之间的整数。');
        }

        return $n;
    }

    public static function normalizePrompt(mixed $value): string
    {
        if (! is_string($value)) {
            throw new InvalidArgumentException('审查提示词必须是文本。');
        }
        $prompt = trim(str_replace(["\r\n", "\r"], "\n", $value));
        $len = mb_strlen($prompt);
        if ($len < 1) {
            throw new InvalidArgumentException('审查提示词不能为空；如需恢复默认请使用「恢复默认提示词」。');
        }
        if ($len > self::MAX_PROMPT_LENGTH) {
            throw new InvalidArgumentException('审查提示词最多 '.self::MAX_PROMPT_LENGTH.' 个字符。');
        }

        return $prompt;
    }

    private static function intOrFail(mixed $value, string $label): int
    {
        if (is_int($value)) {
            return $value;
        }
        if (is_float($value) && floor($value) === $value) {
            return (int) $value;
        }
        if (is_string($value) && preg_match('/^-?\d+$/', trim($value)) === 1) {
            return (int) trim($value);
        }
        throw new InvalidArgumentException($label.'必须是整数。');
    }

    /** Collapse whitespace and truncate to $max characters (multibyte-safe). */
    public static function compact(?string $value, int $max): string
    {
        $v = trim((string) preg_replace('/\s+/u', ' ', (string) $value));

        return mb_strlen($v) > $max ? mb_substr($v, 0, $max) : $v;
    }

    /** Truncate preserving newlines (used for excerpt). */
    public static function truncate(?string $value, int $max): string
    {
        $v = trim((string) $value);

        return mb_strlen($v) > $max ? mb_substr($v, 0, $max) : $v;
    }

    public static function resultLabel(string $result): string
    {
        return self::RESULT_LABELS[$result] ?? $result;
    }

    public static function kindLabel(string $kind): string
    {
        return self::KIND_LABELS[$kind] ?? $kind;
    }

    /** The default flarum/ai feature entry seeded by the migration. */
    public static function defaultFeatureEntry(): array
    {
        return [
            'enabled' => self::DEFAULT_ENABLED,
            'connection' => null,
            'model' => null,
            'daily_tokens' => null,
            'temperature' => 0,
            'max_tokens' => 300,
        ];
    }
}
