<?php

declare(strict_types=1);

use Illuminate\Database\Schema\Blueprint;
use Illuminate\Database\Schema\Builder;

/**
 * W729 — AI pre-publication review (v1.4.0).
 *
 * 1) Creates forum_ai_review_log: admin-only review history (author snapshot,
 *    content excerpt, result passed/rejected/error/limit/unconfigured, category,
 *    reason, error, called flag, model/connection, latency). No prompts/replies
 *    of the model beyond the short reason; no API keys.
 * 2) Turns ON the official flarum/ai systemFeature "werden-science-theme.ai-review"
 *    in the flarum-ai.features setting (default ON) so an admin only needs to add
 *    the DeepSeek API key in /admin → AI → Connections. Other features and their
 *    settings are preserved. Idempotent.
 */
return [
    'up' => function (Builder $schema) {
        if (! $schema->hasTable('forum_ai_review_log')) {
            $schema->create('forum_ai_review_log', function (Blueprint $table) {
                $table->increments('id');
                $table->unsignedInteger('user_id')->nullable();
                $table->string('username', 150)->nullable();
                $table->unsignedInteger('discussion_id')->nullable();
                $table->string('kind', 20)->default('reply');
                $table->string('title', 255)->nullable();
                $table->string('excerpt', 500)->nullable();
                $table->string('result', 20);
                $table->string('category', 80)->nullable();
                $table->string('reason', 300)->nullable();
                $table->string('error_code', 40)->nullable();
                $table->string('error', 400)->nullable();
                $table->boolean('called')->default(false);
                $table->string('model', 120)->nullable();
                $table->string('connection', 120)->nullable();
                $table->unsignedInteger('latency_ms')->nullable();
                $table->dateTime('created_at');

                $table->index('created_at');
                $table->index(['result', 'created_at']);
                $table->index('called');
                $table->index('user_id');
            });
        }

        // Enable our systemFeature in the official flarum/ai features setting.
        $db = $schema->getConnection();
        if (! $db->getSchemaBuilder()->hasTable('settings')) {
            return;
        }
        $row = $db->table('settings')->where('key', 'flarum-ai.features')->first();
        $features = [];
        if ($row && isset($row->value) && is_string($row->value) && $row->value !== '') {
            $decoded = json_decode($row->value, true);
            if (is_array($decoded)) {
                $features = $decoded;
            }
        }

        $key = 'werden-science-theme.ai-review';
        if (! isset($features[$key]) || ! is_array($features[$key])) {
            $features[$key] = [
                'enabled' => true,
                'connection' => null,
                'model' => null,
                'daily_tokens' => null,
                'temperature' => 0,
                'max_tokens' => 300,
            ];
        }

        $json = json_encode($features, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        if ($row) {
            $db->table('settings')->where('key', 'flarum-ai.features')->update(['value' => $json]);
        } else {
            $db->table('settings')->insert(['key' => 'flarum-ai.features', 'value' => $json]);
        }
    },

    'down' => function (Builder $schema) {
        $schema->dropIfExists('forum_ai_review_log');

        $db = $schema->getConnection();
        if (! $db->getSchemaBuilder()->hasTable('settings')) {
            return;
        }
        $row = $db->table('settings')->where('key', 'flarum-ai.features')->first();
        if (! $row || ! isset($row->value) || ! is_string($row->value)) {
            return;
        }
        $features = json_decode($row->value, true);
        if (is_array($features) && array_key_exists('werden-science-theme.ai-review', $features)) {
            unset($features['werden-science-theme.ai-review']);
            $db->table('settings')->where('key', 'flarum-ai.features')->update([
                'value' => json_encode($features, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
            ]);
        }
    },
];
