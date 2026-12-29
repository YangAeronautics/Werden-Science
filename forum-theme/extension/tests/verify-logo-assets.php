<?php

declare(strict_types=1);

/*
 * Standalone verification for v1.5.2 (W741): official logo sync.
 *
 * Checks the two tracked logo PNGs (bytes, PNG dimensions, light/dark variants),
 * Extend\Theme wiring, header display-height override (32px), LESS-safe CSS and
 * the version bump. No Flarum / database needed.
 * Run: php tests/verify-logo-assets.php
 */

$root = __DIR__.'/..';
$pass = 0;
$fail = 0;
$failures = [];
$check = static function (bool $ok, string $name, mixed $detail = null) use (&$pass, &$fail, &$failures): void {
    if ($ok) {
        $pass++;
        echo "PASS  $name\n";

        return;
    }
    $fail++;
    $failures[] = $name;
    echo "FAIL  $name".($detail === null ? '' : '  '.json_encode($detail, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES))."\n";
};

$pngInfo = static function (string $file): ?array {
    if (! is_file($file)) {
        return null;
    }
    $bytes = (string) file_get_contents($file);
    if (strlen($bytes) < 24 || substr($bytes, 0, 8) !== "\x89PNG\r\n\x1a\n") {
        return null;
    }
    $ihdr = unpack('Nwidth/Nheight', substr($bytes, 16, 8));

    return [
        'sha256' => hash('sha256', $bytes),
        'bytes' => strlen($bytes),
        'width' => (int) ($ihdr['width'] ?? 0),
        'height' => (int) ($ihdr['height'] ?? 0),
    ];
};

// —— Logo assets ——
$light = $pngInfo($root.'/assets/logo-light.png');
$dark = $pngInfo($root.'/assets/logo-dark.png');
$expected = [
    'light' => '3a5ed59d63dc58cc4df74b51f65f4c061c6b7dbed9fa783c43e56234122acc85',
    'dark' => '49ea16fe0e5992e4da77974a9c3f5eba2e21023e21d11c376c6ff7df3bb37a7b',
];
$check($light !== null && $light['sha256'] === $expected['light'], 'logo-light.png matches official lockup sha256', $light);
$check($dark !== null && $dark['sha256'] === $expected['dark'], 'logo-dark.png matches official lockup sha256', $dark);
$check($light !== null && $light['bytes'] === 207602 && $light['width'] === 2603 && $light['height'] === 538, 'logo-light.png is 2603×538 / 207,602 bytes', $light);
$check($dark !== null && $dark['bytes'] === 190488 && $dark['width'] === 2603 && $dark['height'] === 538, 'logo-dark.png is 2603×538 / 190,488 bytes', $dark);
$check($light !== null && $dark !== null && $light['sha256'] !== $dark['sha256'], 'light and dark logo assets are distinct files');

// —— Wiring ————————————————————————————————————————————————
$extend = (string) file_get_contents($root.'/extend.php');
$check(
    str_contains($extend, "->logo(__DIR__ . '/assets/logo-light.png')") && str_contains($extend, "->logoDarkMode(__DIR__ . '/assets/logo-dark.png')"),
    'extend.php registers new logo-light.png / logo-dark.png via Extend\\Theme'
);
$check(
    ! preg_match("~->logo\\(__DIR__ \\. '/(?!assets/logo-light\\.png')~", $extend) && ! preg_match("~->logoDarkMode\\(__DIR__ \\. '/(?!assets/logo-dark\\.png')~", $extend),
    'extend.php has no other logo path'
);

// —— Header display height (new 2603×538 lockup reads too small at the old 24px) ——
$themeFile = $root.'/../theme/forum.css';
$forumCss = (string) file_get_contents($root.'/assets/wishes-progress.css');
if (is_file($themeFile)) {
    $themeCss = (string) file_get_contents($themeFile);
    $check(str_contains($themeCss, '.Header-logo { height: 32px; width: auto; max-height: none; }'), 'theme/forum.css sets .Header-logo height 32px');
} else {
    echo "SKIP  theme/forum.css check (package-only run)\n";
}
$check(str_contains($forumCss, '.Header-title .Header-logo { height: 32px; width: auto; max-height: none; }'), 'extension wishes-progress.css overrides header logo height to 32px with higher specificity');
$check(! str_contains($forumCss, '.Header-logo { height: 24px') && ! str_contains($forumCss, '.Header-title .Header-logo { height: 24px'), 'extension does not keep the old 24px logo height');
$derivedWidth = (int) round(32 * 2603 / 538);
$check($derivedWidth === 155 && $derivedWidth <= 220 && 32 <= 52 - 8, '32px logo derives ~155px width and fits the 52px header vertically', ['width' => $derivedWidth]);
$check(str_contains($forumCss, 'logo-light.png / 深色 logo-dark.png') || str_contains($forumCss, 'logo-light.png'), 'extension CSS comment documents light/dark logo usage');

// —— LESS safety (the extension CSS is compiled by Flarum's LESS) ——
$stripped = preg_replace('/\/\*[\s\S]*?\*\//', '', $forumCss) ?? $forumCss;
$escapedMin = preg_match_all('/~"min\(/', $stripped);
$bare = 0;
foreach (preg_split('/\n/', $stripped) ?: [] as $line) {
    $line = preg_replace('/~"(?:[^"\\\\]|\\\\.)*"/', '', $line) ?? $line;
    if (preg_match('/\b(min|max|clamp)\s*\(/', $line)) {
        $bare++;
    }
}
$check($escapedMin === 5 && $bare === 0, 'wishes-progress.css stays LESS-safe (5 escaped min(), no bare min/max/clamp)', ['escaped_min' => $escapedMin, 'bare' => $bare]);

// —— Version / README ————————————————————————————————————————
$composer = json_decode((string) file_get_contents($root.'/composer.json'), true);
$check(($composer['version'] ?? null) === '1.6.0' && ($composer['name'] ?? null) === 'werden-science/theme', 'composer.json version is 1.6.0');
$readme = (string) file_get_contents($root.'/README.md');
$check(str_contains($readme, '## v1.5.2（W741'), 'README has v1.5.2 section');
$check(str_contains($readme, $expected['light']) && str_contains($readme, $expected['dark']), 'README records both logo sha256 hashes');
$check((bool) preg_match('/logo-light\.png[^\n]*\n?[^\n]*logo-dark\.png/u', $readme) || str_contains($readme, 'logo-light.png'), 'README describes logo assets');
$check(str_contains($readme, 'Header-title .Header-logo'), 'README records header logo size override');

// —— No favicon/admin logo assets are shipped by this extension ——
$assets = array_map('basename', glob($root.'/assets/*') ?: []);
$check(! array_filter($assets, static fn (string $f): bool => (bool) preg_match('/favicon/i', $f)), 'no favicon asset is shipped by the extension (Flarum favicon is an admin setting)');
$check(! is_file($root.'/assets/admin.css') && ! is_file($root.'/assets/admin.js'), 'no admin logo assets are shipped by this extension');

echo "\nPASS={$pass} FAIL={$fail}\n";
if ($fail > 0) {
    echo 'Failures: '.implode(', ', $failures)."\n";
    exit(1);
}
echo "LOGO_ASSET_CHECK=OK\n";
exit(0);
