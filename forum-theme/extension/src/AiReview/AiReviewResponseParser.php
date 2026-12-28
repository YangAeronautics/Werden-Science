<?php

declare(strict_types=1);

namespace WerdenScience\Theme\AiReview;

/**
 * Tolerant parser for the reviewer model's JSON reply.
 *
 * Expected object: {"compliant": boolean, "category": string, "reason": string}.
 * Tolerates markdown code fences and short prose around the object, but never
 * guesses compliance: an unparseable or schema-less reply is an error (the
 * service then fails open and logs it).
 */
final class AiReviewResponseParser
{
    /**
     * @return array{ok: bool, compliant?: bool, category?: string, reason?: string, error?: string}
     */
    public static function parse(?string $text): array
    {
        $raw = trim((string) $text);
        if ($raw === '') {
            return ['ok' => false, 'error' => '模型返回为空'];
        }

        foreach (self::candidates($raw) as $candidate) {
            $decoded = json_decode($candidate, true);
            if (! is_array($decoded)) {
                continue;
            }
            $parsed = self::fromArray($decoded);
            if ($parsed !== null) {
                return $parsed;
            }
        }

        return ['ok' => false, 'error' => '模型返回不是有效的 JSON 审查结果'];
    }

    /** @return list<string> */
    private static function candidates(string $raw): array
    {
        $out = [$raw];

        if (preg_match('/```(?:json)?\s*(.*?)\s*```/si', $raw, $m) === 1) {
            $out[] = trim($m[1]);
        }

        $start = strpos($raw, '{');
        $end = strrpos($raw, '}');
        if ($start !== false && $end !== false && $end > $start) {
            $out[] = substr($raw, $start, $end - $start + 1);
        }

        return array_values(array_unique(array_filter($out, static fn ($c) => $c !== '')));
    }

    /** @param array<string, mixed> $data */
    private static function fromArray(array $data): ?array
    {
        if (! array_key_exists('compliant', $data)) {
            return null;
        }
        $compliant = self::toBool($data['compliant']);
        if ($compliant === null) {
            return null;
        }

        $category = self::stringField($data['category'] ?? '', 80);
        $reason = self::stringField($data['reason'] ?? '', AiReviewRules::REASON_STORED_LENGTH);

        if ($compliant) {
            return [
                'ok' => true,
                'compliant' => true,
                'category' => $category !== '' && $category !== '无' ? $category : '无',
                'reason' => $reason !== '' ? $reason : '内容合规',
            ];
        }

        if ($reason === '' && $category === '') {
            return null;
        }

        return [
            'ok' => true,
            'compliant' => false,
            'category' => $category !== '' ? $category : '内容不合规',
            'reason' => $reason !== '' ? $reason : '内容违反社区合规要求',
        ];
    }

    private static function toBool(mixed $value): ?bool
    {
        if (is_bool($value)) {
            return $value;
        }
        if (is_string($value)) {
            $v = strtolower(trim($value));
            if (in_array($v, ['true', '1', 'yes'], true)) {
                return true;
            }
            if (in_array($v, ['false', '0', 'no'], true)) {
                return false;
            }
        }
        if ($value === 1 || $value === 0) {
            return $value === 1;
        }

        return null;
    }

    private static function stringField(mixed $value, int $max): string
    {
        if (! is_string($value) && ! is_numeric($value)) {
            return '';
        }

        return AiReviewRules::compact((string) $value, $max);
    }
}
