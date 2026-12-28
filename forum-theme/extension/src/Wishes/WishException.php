<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Wishes;

/**
 * Expected business failure of the wishes / progress feature.
 *
 * Controllers convert this into a JSON response `{ "error": code, "message": text }`
 * with the given HTTP status (no stack trace / SQL detail leaks to clients).
 */
final class WishException extends \RuntimeException
{
    public function __construct(
        public readonly string $errorCode,
        public readonly int $status,
        string $message,
    ) {
        parent::__construct($message);
    }

    public static function validation(string $message, string $code = 'VALIDATION'): self
    {
        return new self($code, 422, $message);
    }

    public static function notFound(string $message = '愿望不存在或已不可见。', string $code = 'WISH_NOT_FOUND'): self
    {
        return new self($code, 404, $message);
    }

    public static function auth(string $message = '请先登录科研账号。'): self
    {
        return new self('AUTH_REQUIRED', 401, $message);
    }

    public static function forbidden(string $message = '需要管理员权限。'): self
    {
        return new self('FORBIDDEN', 403, $message);
    }
}
