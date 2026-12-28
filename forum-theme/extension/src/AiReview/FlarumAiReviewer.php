<?php

declare(strict_types=1);

namespace WerdenScience\Theme\AiReview;

use Flarum\Ai\Exception\FeatureDisabledException;
use Flarum\Ai\Exception\LimitReachedException;
use Flarum\Ai\Exception\NotConfiguredException;
use Flarum\User\Exception\PermissionDeniedException;
use Illuminate\Contracts\Container\Container;
use Throwable;

/**
 * Production reviewer built on the official flarum/ai extension:
 *
 *   resolve(Flarum\Ai\Ai::class)->feature('werden-science-theme.ai-review')->asSystem()
 *       ->prompt(new ComplianceReviewAgent($policy), $userPrompt, [], $timeout)
 *
 * Connection, model, official limits and the ai_usage ledger all come from
 * flarum/ai — this class never touches the API key or provider settings.
 * Failures are normalised: a disabled feature / missing connection / official
 * limit is "unconfigured" or "limit" (not counted as a call, fail open); a
 * provider error / timeout / unparseable reply is "error" (retryable once).
 */
final class FlarumAiReviewer implements AiReviewer
{
    public function __construct(private readonly Container $container)
    {
    }

    public function review(string $policy, string $kind, string $title, string $content, int $timeout): AiReviewOutcome
    {
        $started = microtime(true);
        $connection = null;
        $model = null;

        try {
            $ai = $this->container->make(\Flarum\Ai\Ai::class);
            $call = $ai->feature(AiReviewRules::FEATURE_KEY)->asSystem();
        } catch (Throwable $e) {
            return AiReviewOutcome::unconfigured('ai_unavailable', '官方 AI 扩展不可用或尚未启用：'.self::safeError($e), null, null, 0);
        }

        try {
            $connection = $call->connection();
            $model = $call->model();
        } catch (Throwable $e) {
            // Informational only; the call below reports the real configuration problem.
        }

        try {
            $agent = new ComplianceReviewAgent($policy);
            $response = $call->prompt(
                $agent,
                ComplianceReviewAgent::userPrompt($kind, $title, $content),
                [],
                $timeout
            );
            $text = isset($response->text) ? (string) $response->text : (string) $response;
            $parsed = AiReviewResponseParser::parse($text);
            $latency = self::elapsedMs($started);

            if (($parsed['ok'] ?? false) !== true) {
                return AiReviewOutcome::error('parse_error', (string) ($parsed['error'] ?? '模型返回无法解析'), true, $connection, $model, $latency);
            }

            if ($parsed['compliant'] === true) {
                return AiReviewOutcome::passed($connection, $model, $latency);
            }

            return AiReviewOutcome::rejected(
                (string) ($parsed['category'] ?? '内容不合规'),
                (string) ($parsed['reason'] ?? '内容违反社区合规要求'),
                $connection,
                $model,
                $latency
            );
        } catch (FeatureDisabledException $e) {
            return AiReviewOutcome::unconfigured('feature_disabled', '官方 AI 中本审查功能未启用（可在「AI 审查」页保存设置或到 AI 页面启用）', $connection, $model, self::elapsedMs($started));
        } catch (NotConfiguredException $e) {
            return AiReviewOutcome::unconfigured('not_configured', '尚未配置可用的 AI 连接：请到 Flarum 后台 → AI → Connections 添加 DeepSeek 官方 API Key 并设置默认连接', $connection, $model, self::elapsedMs($started));
        } catch (LimitReachedException $e) {
            return AiReviewOutcome::limit('official_limit', '官方 AI 用量限额已用尽：'.self::safeError($e), $connection, $model, self::elapsedMs($started));
        } catch (PermissionDeniedException $e) {
            return AiReviewOutcome::unconfigured('permission_denied', '无权调用 AI 审查功能', $connection, $model, self::elapsedMs($started));
        } catch (Throwable $e) {
            return AiReviewOutcome::error('api_error', self::safeError($e), true, $connection, $model, self::elapsedMs($started));
        }
    }

    private static function elapsedMs(float $started): int
    {
        return max(0, (int) round((microtime(true) - $started) * 1000));
    }

    /** Keep error text short and strip anything that looks like a credential. */
    public static function safeError(Throwable $e): string
    {
        $message = trim($e->getMessage());
        if ($message === '') {
            $message = get_class($e);
        }
        $message = (string) preg_replace('/(Bearer\s+)[A-Za-z0-9._\-]+/i', '$1***', $message);
        $message = (string) preg_replace('/sk-[A-Za-z0-9_\-]{8,}/', 'sk-***', $message);
        $message = (string) preg_replace('/[A-Za-z0-9_\-]{32,}/', '***', $message);

        return AiReviewRules::compact($message, 300);
    }
}
