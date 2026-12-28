<?php

declare(strict_types=1);

namespace WerdenScience\Theme\AiReview;

use Illuminate\Contracts\Container\Container;
use Throwable;

/**
 * Reads the official flarum/ai status for the admin AI tab (no writes, no key access).
 */
final class FlarumAiInspector implements AiReviewInspector
{
    public function __construct(
        private readonly Container $container,
        private readonly AiReviewSettingsStore $settings
    ) {
    }

    public function inspect(): array
    {
        $out = [
            'available' => false,
            'feature_enabled' => false,
            'connection' => null,
            'model' => null,
            'reason' => null,
        ];

        $out['feature_enabled'] = $this->officialFeatureEnabled();

        try {
            $ai = $this->container->make(\Flarum\Ai\Ai::class);
            $call = $ai->feature(AiReviewRules::FEATURE_KEY)->asSystem();
            try {
                $out['connection'] = $call->connection();
                $out['model'] = $call->model();
            } catch (Throwable $e) {
                // reported through available/reason below
            }

            if (! $out['feature_enabled']) {
                $out['reason'] = '官方 AI 的「Werden 内容合规审查」功能未启用：在本页保存设置会自动同步启用；也可到 AI 页面启用。';
            } elseif ($out['connection'] === null) {
                $out['reason'] = '尚未配置 AI 连接：请到 Flarum 后台 → AI → Connections 添加 DeepSeek 官方 API Key，并设置默认连接。';
            } elseif ($call->available()) {
                $out['available'] = true;
            } else {
                $out['reason'] = 'AI 审查功能暂不可用：请检查官方 AI 的功能开关与连接配置。';
            }
        } catch (Throwable $e) {
            $out['reason'] = '官方 AI 扩展不可用或尚未启用：'.FlarumAiReviewer::safeError($e);
        }

        return $out;
    }

    private function officialFeatureEnabled(): bool
    {
        $raw = $this->settings->get(AiReviewRules::AI_FEATURES_SETTING);
        if ($raw === null || $raw === '') {
            return false;
        }
        $decoded = json_decode($raw, true);
        if (! is_array($decoded)) {
            return false;
        }
        $entry = $decoded[AiReviewRules::FEATURE_KEY] ?? null;

        return is_array($entry) && ($entry['enabled'] ?? false) === true;
    }
}
