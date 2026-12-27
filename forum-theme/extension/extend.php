<?php

use Flarum\Api\Context;
use Flarum\Api\Endpoint\Create;
use Flarum\Api\Resource\UserResource;
use Flarum\Extend;
use WerdenScience\Theme\Api\UserAvatarFields;
use WerdenScience\Theme\Avatar\DefaultAvatarDriver;
use WerdenScience\Theme\Oidc\GuardServiceProvider;
use WerdenScience\Theme\Oidc\OidcRegistrationGate;

return [
    // v1.2.8（Chief W514）：OIDC 首次登录/注册时，若 IdP 邮箱已属于某个 Flarum 账号且未绑定当前
    // provider+sub，则拒绝并提示联系管理员；不按 email 自动关联、不建同邮箱重复账号。
    // 通过容器绑定覆盖 Flarum\Forum\Auth\ResponseFactory（floxum-oidc 的 AuthController 注入使用）。
    (new Extend\ServiceProvider())
        ->register(GuardServiceProvider::class),

    // v1.2.8（Chief W514 方案 B）：allow_sign_up=0 时，游客 POST /api/users（含 /register 的内部转发）
    // 仍被拒；仅当请求 body 的 data.attributes.token 是「floxum-oidc 验签通过后由 Flarum 签发、
    // 未过期、provider 为 oidc-* 的 registration token」时，才放行这一次建号请求。
    // 规则实现见 src/Oidc/OidcRegistrationGate.php；原 allow_sign_up / 管理员逻辑保持不变。
    (new Extend\ApiResource(UserResource::class))
        ->endpoint(Create::class, function (Create $endpoint) {
            $endpoint->visible(fn (Context $context) => OidcRegistrationGate::allows($context));

            return $endpoint;
        }),

    (new Extend\Frontend('forum'))
        ->css(__DIR__ . '/assets/forum.css')
        ->js(__DIR__ . '/js/forum.js'),

    (new Extend\Theme())
        ->logo(__DIR__ . '/assets/logo-light.png')
        ->logoDarkMode(__DIR__ . '/assets/logo-dark.png'),

    // Core-supported avatar driver: used by User::getAvatarUrlAttribute() only when
    // no uploaded avatar_url exists, so uploaded avatars keep priority automatically.
    (new Extend\User())
        ->avatarDriver('werden-science-default', DefaultAvatarDriver::class),

    // Expose a boolean so API clients can distinguish a generated default avatar
    // from an uploaded one (e.g. avoiding a "remove avatar" action for defaults).
    (new Extend\ApiResource(UserResource::class))
        ->fields(UserAvatarFields::class),
];
