<?php

declare(strict_types=1);

use Illuminate\Database\Schema\Blueprint;
use Illuminate\Database\Schema\Builder;

/**
 * W738 (v1.5.0) — add an optional source link to forum_wishes.
 *
 * "转为愿望" (daily summary → convert a post into a wish) keeps the originating forum
 * discussion link in forum_wishes.source_url (site-relative, e.g. /d/24). Existing wishes
 * keep NULL (no data backfill). Idempotent and reversible; no other tables/rows touched.
 */
return [
    'up' => function (Builder $schema) {
        if (! $schema->hasTable('forum_wishes')) {
            return;
        }
        if (! $schema->hasColumn('forum_wishes', 'source_url')) {
            $schema->table('forum_wishes', function (Blueprint $table): void {
                $table->string('source_url', 500)->nullable();
            });
        }
    },

    'down' => function (Builder $schema) {
        if ($schema->hasTable('forum_wishes') && $schema->hasColumn('forum_wishes', 'source_url')) {
            $schema->table('forum_wishes', function (Blueprint $table): void {
                $table->dropColumn('source_url');
            });
        }
    },
];
