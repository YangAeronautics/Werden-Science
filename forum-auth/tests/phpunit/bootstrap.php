<?php

declare(strict_types=1);

/**
 * PHPUnit bootstrap: loads Flarum's vendor autoloader (for lcobucci/jwt and
 * Illuminate cache interfaces) and the pure extension classes under test.
 * Override FLARUM_AUTOLOAD when running against another checkout.
 */
$autoload = getenv('FLARUM_AUTOLOAD') ?: '/opt/flarum/vendor/autoload.php';
if (is_readable($autoload)) {
    require_once $autoload;
}

$src = __DIR__ . '/../../src';
require_once $src . '/JwtRejected.php';
require_once $src . '/AccountRules.php';
require_once $src . '/RateLimiter.php';
require_once $src . '/KeycloakVerifier.php';
