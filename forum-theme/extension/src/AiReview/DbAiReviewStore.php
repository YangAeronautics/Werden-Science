<?php

declare(strict_types=1);

namespace WerdenScience\Theme\AiReview;

use DateTimeImmutable;
use Illuminate\Database\ConnectionInterface;

/**
 * Production store: Flarum's PostgreSQL connection through Illuminate's query builder.
 * Table name has no configured prefix; the connection applies Flarum's prefix.
 */
final class DbAiReviewStore implements AiReviewStore
{
    private const COLUMNS = [
        'user_id', 'username', 'discussion_id', 'kind', 'title', 'excerpt', 'result', 'category',
        'reason', 'error_code', 'error', 'called', 'model', 'connection', 'latency_ms', 'created_at',
    ];

    public function __construct(private readonly ConnectionInterface $db)
    {
    }

    public function log(array $row): array
    {
        $insert = [];
        foreach (self::COLUMNS as $column) {
            if (array_key_exists($column, $row)) {
                $insert[$column] = $row[$column];
            }
        }
        $insert['called'] = ! empty($insert['called']) ? 1 : 0;
        $id = $this->db->table('forum_ai_review_log')->insertGetId($insert);

        return self::format((array) $this->db->table('forum_ai_review_log')->where('id', $id)->first());
    }

    public function recent(int $limit): array
    {
        return $this->db->table('forum_ai_review_log')
            ->orderByDesc('id')
            ->limit($limit)
            ->get()
            ->map(fn ($row) => self::format((array) $row))
            ->all();
    }

    public function recentErrors(int $limit): array
    {
        return $this->db->table('forum_ai_review_log')
            ->whereIn('result', [AiReviewRules::RESULT_ERROR, AiReviewRules::RESULT_LIMIT, AiReviewRules::RESULT_UNCONFIGURED])
            ->orderByDesc('id')
            ->limit($limit)
            ->get()
            ->map(fn ($row) => self::format((array) $row))
            ->all();
    }

    public function countSince(DateTimeImmutable $since): int
    {
        return (int) $this->db->table('forum_ai_review_log')
            ->where('called', 1)
            ->where('created_at', '>=', $since->format('Y-m-d H:i:s'))
            ->count();
    }

    public function summarySince(DateTimeImmutable $since): array
    {
        $rows = $this->db->table('forum_ai_review_log')
            ->where('created_at', '>=', $since->format('Y-m-d H:i:s'))
            ->groupBy('result')
            ->selectRaw('result, COUNT(*) as total')
            ->get();

        $out = [];
        foreach ($rows as $row) {
            $out[(string) $row->result] = (int) $row->total;
        }

        return $out;
    }

    /** @param array<string, mixed> $row */
    public static function format(array $row): array
    {
        if (isset($row['created_at']) && ! $row['created_at'] instanceof \DateTimeInterface) {
            $raw = (string) $row['created_at'];
            $hasZone = preg_match('/(Z|[+-]\d\d:?\d\d)$/i', $raw) === 1;
            $ts = strtotime($hasZone ? $raw : $raw.' UTC');
            $row['created_at'] = $ts === false ? null : gmdate('Y-m-d\TH:i:s\Z', $ts);
        } elseif (isset($row['created_at'])) {
            $row['created_at'] = gmdate('Y-m-d\TH:i:s\Z', $row['created_at']->getTimestamp());
        }
        $row['id'] = isset($row['id']) ? (int) $row['id'] : null;
        $row['user_id'] = isset($row['user_id']) ? (int) $row['user_id'] : null;
        $row['discussion_id'] = isset($row['discussion_id']) ? (int) $row['discussion_id'] : null;
        $row['called'] = ! empty($row['called']);
        $row['latency_ms'] = isset($row['latency_ms']) ? (int) $row['latency_ms'] : null;

        return $row;
    }
}
