<?php

declare(strict_types=1);

use Illuminate\Database\Schema\Builder;

/**
 * v1.3.0 — manager permission + initial progress items from the user-approved list (W722).
 *
 * Only the items the user explicitly supplied are seeded:
 *   大类：UI美化（第一批）
 *     - 输入框UI美化
 *     - 能力目录、能力市场、工坊卡片的界面层级以及布局统一设计，以及卡片统一设计
 *     - 论坛无需重复显示LOGO
 *     - LOGO需要换成最新的（参考文件在用户本机 E:\Download\Logo-WerdenAI-横版-浅色底用.html；这只是条目备注，原型不用改 LOGO）
 *   其他待开发问题：各个子智能体可以使用本机Agent，并且设计好菜单选择UI
 * Statuses are placeholders (计划开发 / 还没排期) and can be changed by a manager later.
 * The W712/W718 prototype draft items (主题 v1.2.8 / 邮件周报 …) are intentionally NOT seeded.
 *
 * Idempotent: rows are identified by seed_key and only inserted when missing.
 * Down removes only seed_key rows (plus the seeded permission) so admin-created data is untouched.
 */
return [
    'up' => function (Builder $schema) {
        $db = $schema->getConnection();

        // —— manager permission: Flarum admin group = id 1. Admins already pass isAdmin() in the Gate;
        //    the row also lets us grant the permission to other groups later via the admin UI. ——
        $permission = ['group_id' => 1, 'permission' => 'werden.wishes.manage'];
        if ($db->table('groups')->where('id', 1)->exists()
            && $db->table('group_permission')->where($permission)->doesntExist()) {
            $db->table('group_permission')->insert($permission);
        }

        if (! $schema->hasTable('forum_progress_items')) {
            return;
        }

        $now = gmdate('Y-m-d H:i:s');

        $insertIfMissing = function (string $seedKey, array $row) use ($db, $now): int {
            $existing = $db->table('forum_progress_items')->where('seed_key', $seedKey)->first();
            if ($existing) {
                return (int) $existing->id;
            }

            return (int) $db->table('forum_progress_items')->insertGetId($row + [
                'seed_key' => $seedKey,
                'note' => '',
                'wish_id' => null,
                'created_by' => null,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        };

        // 大类：UI美化（第一批） → 4 个子项（计划开发，占位）
        $parentId = $insertIfMissing('seed:wish:ui-beautify', [
            'title' => 'UI美化（第一批）',
            'status' => 'planned',
            'parent_id' => null,
            'position' => 1,
        ]);

        $children = [
            'seed:wish:ui-beautify/input-ui' => ['输入框UI美化', 2],
            'seed:wish:ui-beautify/capability-cards' => ['能力目录、能力市场、工坊卡片的界面层级以及布局统一设计，以及卡片统一设计', 3],
            'seed:wish:ui-beautify/no-dup-logo' => ['论坛无需重复显示LOGO', 4],
            'seed:wish:ui-beautify/new-logo' => ['LOGO需要换成最新的（参考文件在用户本机 E:\Download\Logo-WerdenAI-横版-浅色底用.html；这只是条目备注，原型不用改 LOGO）', 5],
        ];
        foreach ($children as $key => [$title, $position]) {
            $insertIfMissing($key, [
                'title' => $title,
                'status' => 'planned',
                'parent_id' => $parentId,
                'position' => $position,
            ]);
        }

        // 其他待开发问题：…（顶级，还没排期占位）
        $insertIfMissing('seed:wish:other-questions', [
            'title' => '其他待开发问题：各个子智能体可以使用本机Agent，并且设计好菜单选择UI',
            'status' => 'unscheduled',
            'parent_id' => null,
            'position' => 6,
        ]);
    },

    'down' => function (Builder $schema) {
        $db = $schema->getConnection();

        $db->table('group_permission')->where([
            'group_id' => 1,
            'permission' => 'werden.wishes.manage',
        ])->delete();

        if (! $schema->hasTable('forum_progress_items')) {
            return;
        }

        // Children first so the self-referencing FK is satisfied even without ON DELETE CASCADE.
        $db->table('forum_progress_items')
            ->where('seed_key', 'like', 'seed:wish:%')
            ->whereNotNull('parent_id')
            ->delete();
        $db->table('forum_progress_items')
            ->where('seed_key', 'like', 'seed:wish:%')
            ->delete();
    },
];
