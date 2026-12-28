<?php

use Flarum\Api\Context;
use Flarum\Api\Endpoint\Create;
use Flarum\Api\Resource\UserResource;
use Flarum\Extend;
use Flarum\Post\Event\Saving as PostSaving;
use WerdenScience\Theme\AiReview\AiReviewServiceProvider;
use WerdenScience\Theme\AiReview\Api\AiReviewResetPromptController;
use WerdenScience\Theme\AiReview\Api\AiReviewStateController;
use WerdenScience\Theme\AiReview\Api\AiReviewUpdateSettingsController;
use WerdenScience\Theme\AiReview\Listeners\ReviewPostOnSaving;
use WerdenScience\Theme\Api\UserAvatarFields;
use WerdenScience\Theme\Daily\Api\ConvertPostToWishController;
use WerdenScience\Theme\Daily\Api\DailySummaryController;
use WerdenScience\Theme\Avatar\DefaultAvatarDriver;
use WerdenScience\Theme\Oidc\GuardServiceProvider;
use WerdenScience\Theme\Oidc\OidcRegistrationGate;
use WerdenScience\Theme\User\UsernameRules;
use WerdenScience\Theme\Wishes\Api\AdminPageController;
use WerdenScience\Theme\Wishes\Api\AdminStateController;
use WerdenScience\Theme\Wishes\Api\ApproveWishController;
use WerdenScience\Theme\Wishes\Api\CastVoteController;
use WerdenScience\Theme\Wishes\Api\CreateProgressController;
use WerdenScience\Theme\Wishes\Api\DeleteProgressController;
use WerdenScience\Theme\Wishes\Api\ListProgressController;
use WerdenScience\Theme\Wishes\Api\ListWishesController;
use WerdenScience\Theme\Wishes\Api\MergeWishController;
use WerdenScience\Theme\Wishes\Api\RejectWishController;
use WerdenScience\Theme\Wishes\Api\RemoveVoteController;
use WerdenScience\Theme\Wishes\Api\SubmitWishController;
use WerdenScience\Theme\Wishes\Api\UnmergeWishController;
use WerdenScience\Theme\Wishes\Api\UpdateProgressController;
use WerdenScience\Theme\Wishes\Api\UpdateWishController;
use WerdenScience\Theme\Wishes\WishServiceProvider;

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

    // v1.3.0（W722）：愿望清单 + 开发进度容器绑定（WishStore → DbWishStore，WishService）。
    (new Extend\ServiceProvider())
        ->register(WishServiceProvider::class),

    // v1.4.0（W729）：AI 自动审查 —— 复用官方 flarum/ai（W725 已启用）：注册 systemFeature，
    // 在「新主题首帖 / 新回复」保存前（Flarum\Post\Event\Saving）审查，不合规抛 ValidationException 阻止落库。
    // API Key 只存在官方 AI → Connections；本扩展只保存开关/上限/超时/提示词与审查日志。
    (new Extend\ServiceProvider())
        ->register(AiReviewServiceProvider::class),
    (new \Flarum\Ai\Extend\Ai())
        ->systemFeature(
            'werden-science-theme.ai-review',
            'Werden 内容合规审查',
            '新主题与回复保存前调用官方 AI 连接做合规审查；API 错误/未配置时放行并记录。'
        ),
    (new Extend\Event())
        ->listen(PostSaving::class, ReviewPostOnSaving::class),

    // v1.3.0（W722）：论坛前端脚本仍只有 js/forum.js 一个入口（Flarum 2.1 的 Frontend::js 只能设一个文件）；
    // 打包时把 extension/js/wishes-progress.js 追加到 js/forum.js 末尾（见 README「v1.3.0 打包」）。
    (new Extend\Frontend('forum'))
        ->css(__DIR__ . '/assets/forum.css')
        ->css(__DIR__ . '/assets/wishes-progress.css')
        ->js(__DIR__ . '/js/forum.js'),

    // v1.3.0（W726）：管理台放进 Flarum 原生 /admin ——
    //  · 页面：GET /admin/werden（AdminPageController 返回自包含 HTML，仅 Admin 组），
    //  · 入口：admin 前端 JS 在原生 /admin 侧栏注入「Werden 管理」链接（跳转 /admin/werden）。
    // admin 前端 JS 是独立 bundle，只有一个 js 槽位；js/admin-nav.js 末尾带 module.exports = { extend: [] }。
    (new Extend\Frontend('admin'))
        ->js(__DIR__ . '/js/admin-nav.js'),

    // v1.3.0（W722/W726）：同源 /api/werden/... 自定义路由。认证、CSRF 校验与 actor 注入复用 Flarum API 中间件；
    // 管理接口仅 Admin 组（isAdmin()），输入校验在各 handler（WishService 负责业务规则）。所有写接口必须带 X-CSRF-Token。
    (new Extend\Routes('api'))
        // 公开只读 + 本人待审（登录时附带）
        ->get('/werden/wishes', 'werden.wishes.index', ListWishesController::class)
        ->get('/werden/progress', 'werden.progress.index', ListProgressController::class)
        // 登录用户：提交愿望（每日 3 条由服务端校验）、投票 / 取消（每人每项一票）
        ->post('/werden/wishes', 'werden.wishes.submit', SubmitWishController::class)
        ->post('/werden/wishes/{id}/vote', 'werden.wishes.vote.cast', CastVoteController::class)
        ->delete('/werden/wishes/{id}/vote', 'werden.wishes.vote.remove', RemoveVoteController::class)
        // 管理员（W726：仅 Admin 组，isAdmin()）
        ->get('/werden/admin/state', 'werden.admin.state', AdminStateController::class)
        ->post('/werden/admin/wishes/{id}/approve', 'werden.admin.wishes.approve', ApproveWishController::class)
        ->post('/werden/admin/wishes/{id}/reject', 'werden.admin.wishes.reject', RejectWishController::class)
        ->patch('/werden/admin/wishes/{id}', 'werden.admin.wishes.update', UpdateWishController::class)
        ->post('/werden/admin/wishes/{id}/merge', 'werden.admin.wishes.merge', MergeWishController::class)
        ->delete('/werden/admin/wishes/{id}/merge', 'werden.admin.wishes.unmerge', UnmergeWishController::class)
        ->post('/werden/admin/progress', 'werden.admin.progress.create', CreateProgressController::class)
        ->patch('/werden/admin/progress/{id}', 'werden.admin.progress.update', UpdateProgressController::class)
        ->delete('/werden/admin/progress/{id}', 'werden.admin.progress.delete', DeleteProgressController::class)
        // v1.5.0（W738）：每日汇总（仅 Admin 组；只读查询 + 「转为愿望」管理员操作）
        ->get('/werden/admin/daily', 'werden.admin.daily', DailySummaryController::class)
        ->post('/werden/admin/daily/convert', 'werden.admin.daily.convert', ConvertPostToWishController::class)
        // v1.4.0（W729）：AI 审查（仅 Admin 组；控制器内 isAdmin() 再校验）
        ->get('/werden/admin/ai-review/state', 'werden.admin.ai-review.state', AiReviewStateController::class)
        ->patch('/werden/admin/ai-review/settings', 'werden.admin.ai-review.settings', AiReviewUpdateSettingsController::class)
        ->post('/werden/admin/ai-review/reset-prompt', 'werden.admin.ai-review.reset-prompt', AiReviewResetPromptController::class),

    // v1.3.0（W726）：「Werden 管理」页面 —— 位于 Flarum 原生 /admin 下的服务器路由（/admin/werden）。
    // 该集合的中间件包含 RequireAdministrateAbility、StartSession、CSRF 等；控制器内再强制 isAdmin()。
    (new Extend\Routes('admin'))
        ->get('/werden', 'werden.admin.page', AdminPageController::class),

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

    // v1.4.2（W736）：用户名允许中文（U+4E00–U+9FFF）+ 英文字母/数字/下划线/连字符，2–30 字符。
    // Flarum 2.1 的建号/改名校验在 UserResource 的 username 字段规则（不是 UserValidator）；
    // 用公开的 Extend\ApiResource 字段 mutator 替换规则，不改 vendor core。覆盖 floxum OIDC
    // 首次登录 SignUpModal → POST /api/users 以及用户改名；OIDC 注册闸门/邮箱冲突守卫不变。
    (new Extend\ApiResource(UserResource::class))
        ->field('username', [UsernameRules::class, 'configureField']),
];
