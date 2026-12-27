<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Avatar;

/**
 * Deterministic default-avatar mapping v1 (see forum-theme/docs/default-avatars.md).
 *
 * User id -> UTF-8 input "werden-forum-avatar:v1:<userId>" -> FNV-1a 32-bit ->
 * unsigned hash modulo 16 -> filename from FILENAMES.
 */
final class DefaultAvatarMap
{
    public const VERSION = 'v1';
    public const PREFIX = 'werden-forum-avatar:v1:';
    public const ASSET_BASE = '/assets/extensions/werden-science-theme/avatars/v1';

    /** Order is part of the contract: index = hash % 16. Never reorder without bumping VERSION. */
    public const FILENAMES = [
        'coordinator',
        'paper-reading',
        'literature-search',
        'academic-writing',
        'code-development',
        'data-analysis',
        'experiment-design',
        'peer-review',
        'ideation',
        'evidence-verification',
        'math-reasoning',
        'presentation',
        'project-planning',
        'knowledge-curation',
        'chart-visualization',
        'academic-translation',
    ];

    public static function hashForUserId(string|int $userId): int
    {
        $id = (string) $userId;

        if ($id === '' || ! ctype_digit($id)) {
            throw new \InvalidArgumentException('Flarum user id must be a non-negative decimal integer.');
        }

        $hash = 0x811c9dc5;

        foreach (str_split(self::PREFIX . $id) as $byte) {
            $hash ^= ord($byte);
            // 32-bit FNV prime; mask to unsigned 32-bit on 64-bit PHP.
            $hash = ($hash * 0x01000193) & 0xFFFFFFFF;
        }

        return $hash;
    }

    public static function indexForUserId(string|int $userId): int
    {
        return self::hashForUserId($userId) % count(self::FILENAMES);
    }

    public static function filenameForUserId(string|int $userId): string
    {
        return self::FILENAMES[self::indexForUserId($userId)];
    }

    public static function relativePathForUserId(string|int $userId, int $size = 256): string
    {
        if ($size !== 128 && $size !== 256) {
            throw new \InvalidArgumentException('Default avatar size must be 128 or 256.');
        }

        return self::ASSET_BASE . '/' . $size . '/' . self::filenameForUserId($userId) . '.png';
    }
}
