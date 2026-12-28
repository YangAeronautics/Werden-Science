<?php

declare(strict_types=1);

use Illuminate\Database\Schema\Blueprint;
use Illuminate\Database\Schema\Builder;

/**
 * v1.3.0 — 愿望清单 / 开发进度 schema (Flarum's PostgreSQL, table prefix applied by the connection).
 *
 * Tables:
 *   forum_wishes          one row per wish (pending → observing → planned / in_progress / shipped / rejected; merged via merged_into_id)
 *   forum_wish_votes      one row per (wish, user) — primary key enforces "每人每项一票"
 *   forum_progress_items  progress nodes; parent_id self-reference gives the 大类 → 子项 tree (max 2 levels, enforced in WishService)
 *
 * Idempotent: each table is only created when missing. Down drops them in reverse dependency order.
 */
return [
    'up' => function (Builder $schema) {
        if (! $schema->hasTable('forum_wishes')) {
            $schema->create('forum_wishes', function (Blueprint $table) {
                $table->increments('id');
                $table->string('title', 80);
                $table->string('description', 240)->default('');
                $table->unsignedInteger('user_id')->index('forum_wishes_user_idx');
                $table->string('status', 20)->default('pending');
                $table->string('reject_reason', 255)->nullable();
                $table->unsignedInteger('merged_into_id')->nullable()->index('forum_wishes_merged_idx');
                $table->unsignedInteger('reviewed_by')->nullable();
                $table->dateTime('reviewed_at')->nullable();
                $table->dateTime('created_at');
                $table->dateTime('updated_at')->nullable();

                $table->index(['status', 'created_at'], 'forum_wishes_status_created_idx');
                $table->index(['user_id', 'created_at'], 'forum_wishes_user_created_idx');

                $table->foreign('user_id', 'forum_wishes_user_fk')
                    ->references('id')->on('users')->onDelete('cascade');
                $table->foreign('merged_into_id', 'forum_wishes_merged_fk')
                    ->references('id')->on('forum_wishes')->onDelete('set null');
                $table->foreign('reviewed_by', 'forum_wishes_reviewer_fk')
                    ->references('id')->on('users')->onDelete('set null');
            });
        }

        if (! $schema->hasTable('forum_wish_votes')) {
            $schema->create('forum_wish_votes', function (Blueprint $table) {
                $table->unsignedInteger('wish_id');
                $table->unsignedInteger('user_id');
                $table->dateTime('created_at');

                // One vote per user per wish; cancelling deletes the row.
                $table->primary(['wish_id', 'user_id'], 'forum_wish_votes_primary');
                $table->index('user_id', 'forum_wish_votes_user_idx');

                $table->foreign('wish_id', 'forum_wish_votes_wish_fk')
                    ->references('id')->on('forum_wishes')->onDelete('cascade');
                $table->foreign('user_id', 'forum_wish_votes_user_fk')
                    ->references('id')->on('users')->onDelete('cascade');
            });
        }

        if (! $schema->hasTable('forum_progress_items')) {
            $schema->create('forum_progress_items', function (Blueprint $table) {
                $table->increments('id');
                $table->string('title', 200);
                $table->string('note', 255)->default('');
                $table->string('status', 20)->default('planned');
                $table->unsignedInteger('parent_id')->nullable()->index('forum_progress_parent_idx');
                $table->unsignedInteger('wish_id')->nullable()->index('forum_progress_wish_idx');
                $table->integer('position')->default(0);
                $table->unsignedInteger('created_by')->nullable();
                // Stable key for the initial seeded items (idempotent seed + precise rollback); null for later items.
                $table->string('seed_key', 64)->nullable()->unique('forum_progress_seed_key_unique');
                $table->dateTime('created_at');
                $table->dateTime('updated_at')->nullable();

                $table->index(['parent_id', 'position'], 'forum_progress_parent_position_idx');
                $table->index('status', 'forum_progress_status_idx');

                $table->foreign('parent_id', 'forum_progress_parent_fk')
                    ->references('id')->on('forum_progress_items')->onDelete('cascade');
                $table->foreign('wish_id', 'forum_progress_wish_fk')
                    ->references('id')->on('forum_wishes')->onDelete('set null');
                $table->foreign('created_by', 'forum_progress_creator_fk')
                    ->references('id')->on('users')->onDelete('set null');
            });
        }
    },

    'down' => function (Builder $schema) {
        if ($schema->hasTable('forum_progress_items')) {
            $schema->drop('forum_progress_items');
        }
        if ($schema->hasTable('forum_wish_votes')) {
            $schema->drop('forum_wish_votes');
        }
        if ($schema->hasTable('forum_wishes')) {
            $schema->drop('forum_wishes');
        }
    },
];
