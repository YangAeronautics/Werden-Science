<?php

declare(strict_types=1);

use PHPUnit\Framework\TestCase;
use Werden\ForumAuth\RateLimiter;
use Werden\ForumAuth\RateLimitStore;

final class InMemoryRateLimitStore implements RateLimitStore
{
    /** @var array<string, mixed> */
    public array $data = [];

    /** @var list<array{key: string, value: mixed, ttl: int}> */
    public array $writes = [];

    public function get(string $key): mixed
    {
        return $this->data[$key] ?? null;
    }

    public function put(string $key, mixed $value, int $ttlSeconds): void
    {
        $this->data[$key] = $value;
        $this->writes[] = ['key' => $key, 'value' => $value, 'ttl' => $ttlSeconds];
    }
}

final class RateLimiterTest extends TestCase
{
    public function testFixedWindowLimitAndRetryAfter(): void
    {
        $store = new InMemoryRateLimitStore();
        $limiter = new RateLimiter($store);
        $bucket = RateLimiter::bucket('session-ip', '203.0.113.9');

        $first = $limiter->hit($bucket, 2, 60);
        self::assertFalse($first->limited);
        self::assertSame(1, $first->remaining);

        $second = $limiter->hit($bucket, 2, 60);
        self::assertFalse($second->limited);
        self::assertSame(0, $second->remaining);

        $third = $limiter->hit($bucket, 2, 60);
        self::assertTrue($third->limited);
        self::assertSame(0, $third->remaining);
        self::assertGreaterThanOrEqual(1, $third->retryAfterSeconds);
        self::assertLessThanOrEqual(60, $third->retryAfterSeconds);
    }

    public function testExpiredWindowResetsAndZeroDisables(): void
    {
        $store = new InMemoryRateLimitStore();
        $limiter = new RateLimiter($store);
        $bucket = RateLimiter::bucket('session-sub', 'subject-1');
        $store->data[RateLimiter::CACHE_PREFIX . $bucket] = ['count' => 99, 'reset' => time() - 5];

        $decision = $limiter->hit($bucket, 3, 60);
        self::assertFalse($decision->limited);
        self::assertSame(2, $decision->remaining);

        $disabled = $limiter->hit($bucket, 0, 60);
        self::assertFalse($disabled->limited);
        self::assertSame(0, $disabled->limit);
    }

    public function testBucketIsHashedSoRawIpsAndSubjectsNeverReachCache(): void
    {
        $bucket = RateLimiter::bucket('session-ip', '198.51.100.7');
        self::assertMatchesRegularExpression('/^[a-f0-9]{64}$/', $bucket);
        self::assertStringNotContainsString('198.51.100.7', $bucket);
        self::assertNotSame($bucket, RateLimiter::bucket('session-sub', '198.51.100.7'));

        $store = new InMemoryRateLimitStore();
        (new RateLimiter($store))->hit($bucket, 5, 60);
        $key = $store->writes[0]['key'] ?? '';
        self::assertStringStartsWith(RateLimiter::CACHE_PREFIX, $key);
        self::assertStringNotContainsString('198.51.100.7', $key);
    }
}
