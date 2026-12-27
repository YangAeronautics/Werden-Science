<?php

declare(strict_types=1);

/**
 * Re-runnable verification for the default-avatar mapping v1 contract.
 *
 * Usage: php tests/verify-default-avatars.php
 * No Flarum bootstrap or database is needed. Exits 0 only when all vectors,
 * 16 assets, URL shapes and the 1..10000 distribution checks pass.
 */

require __DIR__ . '/../src/Avatar/DefaultAvatarMap.php';

use WerdenScience\Theme\Avatar\DefaultAvatarMap;

$failures = [];
$check = static function (bool $ok, string $message) use (&$failures): void {
    if (! $ok) {
        $failures[] = $message;
    }
    echo ($ok ? 'PASS ' : 'FAIL ') . $message . PHP_EOL;
};

$vectors = [
    1 => [2595240228, 4, 'code-development'],
    2 => [2645573085, 13, 'knowledge-curation'],
    3 => [2628795466, 10, 'math-reasoning'],
    5 => [2528129752, 8, 'ideation'],
    42 => [593651739, 11, 'presentation'],
];

foreach ($vectors as $userId => [$expectedHash, $expectedIndex, $expectedName]) {
    $hash = DefaultAvatarMap::hashForUserId($userId);
    $index = DefaultAvatarMap::indexForUserId($userId);
    $name = DefaultAvatarMap::filenameForUserId($userId);
    $check(
        $hash === $expectedHash && $index === $expectedIndex && $name === $expectedName,
        sprintf('vector id=%d hash=%d index=%d name=%s', $userId, $hash, $index, $name)
    );
}

$check(DefaultAvatarMap::PREFIX === 'werden-forum-avatar:v1:', 'prefix is werden-forum-avatar:v1:');
$check(count(DefaultAvatarMap::FILENAMES) === 16, 'exactly 16 filenames');
$check(count(array_unique(DefaultAvatarMap::FILENAMES)) === 16, 'filenames are unique');
$check(DefaultAvatarMap::FILENAMES[0] === 'coordinator', 'index 0 is coordinator');
$check(DefaultAvatarMap::FILENAMES[15] === 'academic-translation', 'index 15 is academic-translation');

foreach (DefaultAvatarMap::FILENAMES as $index => $name) {
    foreach ([128, 256] as $size) {
        $file = __DIR__ . '/../assets/avatars/v1/' . $size . '/' . $name . '.png';
        $exists = is_file($file);
        $png = $exists && file_get_contents($file, false, null, 0, 8) === "\x89PNG\r\n\x1a\n";
        $dims = $exists ? @getimagesize($file) : false;
        $check(
            $exists && $png && is_array($dims) && $dims[0] === $size && $dims[1] === $size,
            sprintf('asset %d/%s.png (%dx%d)', $size, $name, $size, $size)
        );
    }
}

foreach ([1, 2, 3, 5, 42] as $id) {
    $expected = '/assets/extensions/werden-science-theme/avatars/v1/256/'
        . DefaultAvatarMap::filenameForUserId($id) . '.png';
    $check(DefaultAvatarMap::relativePathForUserId($id, 256) === $expected, sprintf('url path id=%d', $id));
}

$counts = array_fill(0, 16, 0);
for ($id = 1; $id <= 10000; $id++) {
    $counts[DefaultAvatarMap::indexForUserId($id)]++;
}
$min = min($counts);
$max = max($counts);
$check($min >= 608 && $max <= 642, sprintf('distribution ids 1..10000 min=%d max=%d', $min, $max));

echo PHP_EOL;
if ($failures !== []) {
    echo 'DEFAULT_AVATAR_V1_CHECK=FAIL (' . count($failures) . ' failures)' . PHP_EOL;
    exit(1);
}
echo 'DEFAULT_AVATAR_V1_CHECK=OK' . PHP_EOL;
exit(0);
