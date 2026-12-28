<?php

declare(strict_types=1);

namespace WerdenScience\Theme\AiReview;

/** Normalised result of one reviewer call (or of a short-circuit before calling). */
final class AiReviewOutcome
{
    public function __construct(
        public readonly string $result,
        public readonly bool $called,
        public readonly bool $retryable = false,
        public readonly ?string $category = null,
        public readonly ?string $reason = null,
        public readonly ?string $error = null,
        public readonly ?string $errorCode = null,
        public readonly ?string $connection = null,
        public readonly ?string $model = null,
        public readonly int $latencyMs = 0,
    ) {
    }

    public static function passed(?string $connection = null, ?string $model = null, int $latencyMs = 0): self
    {
        return new self(AiReviewRules::RESULT_PASSED, true, false, '无', '内容合规', null, null, $connection, $model, $latencyMs);
    }

    public static function rejected(string $category, string $reason, ?string $connection = null, ?string $model = null, int $latencyMs = 0): self
    {
        return new self(
            AiReviewRules::RESULT_REJECTED,
            true,
            false,
            $category !== '' ? $category : '内容不合规',
            $reason !== '' ? $reason : '内容违反社区合规要求',
            null,
            null,
            $connection,
            $model,
            $latencyMs
        );
    }

    public static function error(string $code, string $message, bool $retryable, ?string $connection = null, ?string $model = null, int $latencyMs = 0): self
    {
        return new self(AiReviewRules::RESULT_ERROR, true, $retryable, null, null, $message, $code, $connection, $model, $latencyMs);
    }

    public static function limit(string $code, string $message, ?string $connection = null, ?string $model = null, int $latencyMs = 0): self
    {
        return new self(AiReviewRules::RESULT_LIMIT, false, false, null, null, $message, $code, $connection, $model, $latencyMs);
    }

    public static function unconfigured(string $code, string $message, ?string $connection = null, ?string $model = null, int $latencyMs = 0): self
    {
        return new self(AiReviewRules::RESULT_UNCONFIGURED, false, false, null, null, $message, $code, $connection, $model, $latencyMs);
    }

    public function isRejected(): bool
    {
        return $this->result === AiReviewRules::RESULT_REJECTED;
    }
}
