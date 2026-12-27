<?php

declare(strict_types=1);

namespace Werden\ForumAuth;

use Illuminate\Contracts\Cache\Repository as CacheRepository;

/** Minimal cache seam so the limiter can be unit-tested without Flarum. */
interface RateLimitStore
{
    public function get(string $key): mixed;

    public function put(string $key, mixed $value, int $ttlSeconds): void;
}

/** Flarum cache adapter (Illuminate cache repository). */
final class FlarumRateLimitStore implements RateLimitStore
{
    public function __construct(private readonly CacheRepository $cache)
    {
    }

    public function get(string $key): mixed
    {
        return $this->cache->get($key);
    }

    public function put(string $key, mixed $value, int $ttlSeconds): void
    {
        $this->cache->put($key, $value, $ttlSeconds);
    }
}

final class RateLimitDecision
{
    public function __construct(
        public readonly bool $limited,
        public readonly int $retryAfterSeconds,
        public readonly int $remaining,
        public readonly int $limit
    ) {
    }
}

/**
 * Fixed-window limiter. Callers pass an already hashed bucket id
 * (see RateLimiter::bucket()), so raw IPs and subjects never reach the cache.
 */
final class RateLimiter
{
    public const CACHE_PREFIX = 'werden_forum_auth_rl_';

    public function __construct(private readonly RateLimitStore $store)
    {
    }

    public static function bucket(string $scope, string $value): string
    {
        return hash('sha256', $scope . "\0" . $value);
    }

    public function hit(string $bucket, int $limit, int $windowSeconds = 60): RateLimitDecision
    {
        if ($limit <= 0) {
            return new RateLimitDecision(false, 0, PHP_INT_MAX, 0);
        }

        $now = time();
        $key = self::CACHE_PREFIX . $bucket;
        $entry = $this->store->get($key);
        $count = 0;
        $reset = $now + $windowSeconds;

        if (is_array($entry)
            && isset($entry['count'], $entry['reset'])
            && is_int($entry['count'])
            && is_int($entry['reset'])
            && $entry['reset'] > $now) {
            $count = $entry['count'];
            $reset = $entry['reset'];
        }

        if ($count >= $limit) {
            return new RateLimitDecision(true, max(1, $reset - $now), 0, $limit);
        }

        $count++;
        $this->store->put($key, ['count' => $count, 'reset' => $reset], max(1, $reset - $now));

        return new RateLimitDecision(false, 0, max(0, $limit - $count), $limit);
    }
}
