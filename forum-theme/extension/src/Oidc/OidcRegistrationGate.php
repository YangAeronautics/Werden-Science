<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Oidc;

use Flarum\Api\Context;
use Flarum\Settings\SettingsRepositoryInterface;
use Flarum\User\RegistrationToken;

/**
 * 方案 B（Chief W514，主题 v1.2.8）：`allow_sign_up=0` 下只放行「可信 OIDC 首次建号」。
 *
 * 背景：Flarum 2.1 的 UserResource Create 端点（flarum/core 的 UserResource::endpoints()）原逻辑是
 *
 *     if (! $this->settings->get('allow_sign_up')) {
 *         return $context->getActor()->isAdmin();
 *     }
 *     return true;
 *
 * 所以 allow_sign_up=0 时，刚通过 floxum-oidc 验签、持有合法 registration token 的访客也会在
 * 建号步骤被 403 挡住。本类把 Create 端点（POST /api/users，含 /register 的内部转发）的可见性
 * 改成：原逻辑（allow_sign_up / 管理员）保持不变，另外仅当请求 body 携带「有效、未过期、
 * provider 为 oidc-* 的 registration token」时才放行。
 *
 * 为什么不可伪造：令牌不是请求头/会话标记/query，而是 Flarum 的 ResponseFactory::make() 在
 * floxum-oidc AuthController 完成 ID Token 验签（签名/JWKS、iss、aud、nonce、PKCE）之后签发的
 * 40 位随机串（RegistrationToken，存 registration_tokens 表、24 小时有效、建号成功即删除）。
 * Gate 只做 RegistrationToken::validOrFail($token) + provider 前缀（oidc-）校验；
 * 无令牌、空令牌、伪造/过期/已消费令牌、非 oidc-* 令牌、令牌不在 data.attributes.token
 * 一律返回 false → Flarum 照常返回 403。
 *
 * 不改 floxum-oidc、Flarum 核心、/register 路由、CSRF 与限流；回滚 = 主题降回 v1.2.6。
 */
final class OidcRegistrationGate
{
    /** floxum-oidc 注册到 Flarum 的 provider 名前缀（"oidc-<key>"）。 */
    public const PROVIDER_PREFIX = 'oidc-';

    /**
     * UserResource Create 端点新的 visible 判定。
     */
    public static function allows(Context $context): bool
    {
        $settings = app(SettingsRepositoryInterface::class);

        // 原逻辑 1：站点开启自助注册时照旧放行。
        if ($settings->get('allow_sign_up')) {
            return true;
        }

        // 原逻辑 2：管理员始终可以创建用户（后台新建用户不受影响）。
        if ($context->getActor()->isAdmin()) {
            return true;
        }

        // 方案 B：只认「有效 OIDC 注册令牌」。
        return self::hasValidOidcToken($context);
    }

    /**
     * 当前请求的 body 是否携带一个有效、未过期、provider 为 oidc-* 的 registration token。
     */
    public static function hasValidOidcToken(Context $context): bool
    {
        $body = $context->body();
        $token = is_array($body) ? ($body['data']['attributes']['token'] ?? null) : null;

        if (! is_string($token) || $token === '') {
            return false;
        }

        try {
            $record = RegistrationToken::validOrFail($token);
        } catch (\Throwable) {
            // 不存在 / 已过期 / 已消费 / 存储异常：一律 fail-closed（403）。
            return false;
        }

        $provider = $record->provider ?? null;

        return is_string($provider) && str_starts_with($provider, self::PROVIDER_PREFIX);
    }
}
