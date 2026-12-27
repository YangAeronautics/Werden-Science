<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Oidc;

use Flarum\Forum\Auth\Registration;
use Flarum\Forum\Auth\ResponseFactory;
use Flarum\User\LoginProvider;
use Flarum\User\User;
use Laminas\Diactoros\Response\HtmlResponse;
use Psr\Http\Message\ResponseInterface;

/**
 * OIDC 首次登录/注册的邮箱冲突守卫（Chief W514）。
 *
 * 规则：同一 email 已在 Flarum 存在、且该 Flarum 账号尚未绑定当前「provider + sub」时，
 * 首次 OIDC 登录/注册必须拒绝，并提示用户使用原方式登录或联系管理员；
 * 不得按 email 静默关联/接管既有账号，也不得新建同邮箱的重复账号。
 *
 * 背景：Flarum 2.1 的 ResponseFactory::make() 在 provider+sub 尚未绑定（LoginProvider::logIn 为空）时，
 * 会用「可信邮箱」调用 findUserToLink()：只要某个 Flarum 账号用了同一个邮箱，就直接
 * `loginProviders()->create(...)` 并登录该账号。floxum-oidc 在 email_verified=true（或配置了
 * trust_unverified_email 且无 email_verified 声明）时调用 provideTrustedEmail()，即触发这条自动关联；
 * 否则调用 suggestEmail()，进入注册弹窗后由 Flarum 的邮箱唯一校验拒绝。
 *
 * 本类继承 Flarum 的 ResponseFactory（Flarum 文档化的可覆盖点）并覆盖 make()：
 *   1. 非 `oidc-*` provider 或 provider+sub 已绑定的登录 → 原样交给 Flarum（正常返回登录，不新建账号）；
 *   2. provider+sub 未绑定，且 IdP 声明的邮箱（可信或仅建议）已属于某个 Flarum 账号 → 直接返回 409 页面，
 *      不写 login_providers、不建用户、不调用父类 findUserToLink()；
 *   3. 其余情况（新邮箱）→ 原样交给 Flarum 完成 OIDC 注册/建号流程。
 *
 * 不改 floxum-oidc 或 Flarum 核心文件；回滚 = 主题降回 v1.2.6（不再注册 GuardServiceProvider）。
 */
final class GuardedResponseFactory extends ResponseFactory
{
    public const PROVIDER_PREFIX = 'oidc-';
    public const STATUS_EMAIL_TAKEN = 409;
    public const CONTACT_EMAIL = 'hello@werdenai.com';

    public function make(string $provider, string $identifier, callable $configureRegistration, string $returnTo = '/'): ResponseInterface
    {
        // 仅处理 floxum-oidc 的流程（provider 名为 "oidc-<key>"）；其它认证方式保持 Flarum 默认行为。
        if (! str_starts_with($provider, self::PROVIDER_PREFIX)) {
            return parent::make($provider, $identifier, $configureRegistration, $returnTo);
        }

        // 这个 provider + sub 已经绑定过某个账号：正常返回登录（不会新建第二个账号）。
        if (LoginProvider::logIn($provider, $identifier) !== null) {
            return parent::make($provider, $identifier, $configureRegistration, $returnTo);
        }

        // 未绑定：读取 IdP 声明的邮箱（可信 provideTrustedEmail 或仅建议 suggestEmail，两者都检查）。
        $registration = new Registration();
        $configureRegistration($registration);

        $email = $registration->getProvided()['email'] ?? $registration->getSuggested()['email'] ?? null;

        if (is_string($email) && $this->normalizeEmail($email) !== '' && $this->emailBelongsToExistingUser($this->normalizeEmail($email))) {
            return $this->emailConflictResponse($returnTo);
        }

        return parent::make($provider, $identifier, $configureRegistration, $returnTo);
    }

    protected function normalizeEmail(string $email): string
    {
        return mb_strtolower(trim($email));
    }

    /**
     * 大小写不敏感地判断该邮箱是否已属于某个 Flarum 账号（PostgreSQL 的 varchar 比较区分大小写，
     * 这里用 LOWER(email) 避免大小写变体绕过；也覆盖 Flarum 未归一化的历史数据）。
     */
    protected function emailBelongsToExistingUser(string $normalizedEmail): bool
    {
        return User::whereRaw('LOWER(email) = ?', [$normalizedEmail])->exists();
    }

    protected function emailConflictResponse(string $returnTo): ResponseInterface
    {
        return new HtmlResponse(
            $this->renderConflictPage($this->safeReturnPath($returnTo)),
            self::STATUS_EMAIL_TAKEN,
            [
                'Content-Type' => 'text/html; charset=utf-8',
                'Cache-Control' => 'private, no-store',
                'Referrer-Policy' => 'no-referrer',
                'X-Robots-Tag' => 'noindex, nofollow',
            ]
        );
    }

    /**
     * 只接受站内相对路径作为「返回论坛」目标；与 floxum-oidc 的 safeReturnPath 同规则，并额外拒绝
     * 引号/尖括号/空白，防止属性注入（模板里仍会 htmlspecialchars）。
     */
    protected function safeReturnPath(string $returnTo): string
    {
        if (
            $returnTo === ''
            || ! str_starts_with($returnTo, '/')
            || str_starts_with($returnTo, '//')
            || str_contains($returnTo, '\\')
            || preg_match('/[\x00-\x1F\x7F\s"\'<>]/', $returnTo)
        ) {
            return '/';
        }

        return $returnTo;
    }

    protected function renderConflictPage(string $returnPath): string
    {
        $esc = static fn (string $value): string => htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');

        $contact = self::CONTACT_EMAIL;
        $returnUrl = $esc($returnPath);
        $mailtoHref = $esc('mailto:' . $contact . '?subject=' . rawurlencode('论坛科研账号登录被拒绝：邮箱已注册'));
        $contactHref = $esc('mailto:' . $contact);

        return <<<HTML
<!doctype html>
<html lang="zh-Hans">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>无法登录 · Werden Science 社区</title>
<style>
  :root { color-scheme: light dark; --bg: #fdfcf8; --ink: #1a2332; --muted: #5d6678; --line: #d9d4c6; --accent: #1554a8; --card: #ffffff; }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #101216; --ink: #ece7dc; --muted: #a7a99f; --line: #353a44; --accent: #b4d0f2; --card: #181b21; }
  }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px; background: var(--bg); color: var(--ink); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; line-height: 1.75; }
  main { width: 100%; max-width: 560px; background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 32px 28px; }
  .brand { margin: 0 0 14px; font-size: 13px; letter-spacing: 0.06em; color: var(--muted); }
  h1 { margin: 0 0 14px; font-family: "Songti SC", "STSong", "Noto Serif SC", SimSun, serif; font-weight: 600; font-size: 24px; line-height: 1.35; }
  p { margin: 0 0 12px; font-size: 15px; }
  a { color: var(--accent); }
  .actions { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 22px; }
  .btn { display: inline-flex; align-items: center; justify-content: center; min-height: 42px; padding: 0 18px; border: 1px solid var(--line); border-radius: 8px; font-size: 14.5px; font-weight: 600; text-decoration: none; color: var(--ink); }
  .btn--primary { background: var(--ink); border-color: var(--ink); color: var(--bg); }
  @media (prefers-color-scheme: dark) { .btn--primary { background: var(--accent); border-color: var(--accent); color: #191714; } }
  @media (max-width: 480px) { main { padding: 24px 20px; } h1 { font-size: 21px; } }
</style>
</head>
<body>
  <main>
    <p class="brand">Werden Science 社区 · 科研账号登录</p>
    <h1>该邮箱已注册论坛账号</h1>
    <p>你正在使用的科研账号邮箱已在论坛注册过，但还没有与这个科研账号绑定。为避免误接管账号，本次登录<strong>没有</strong>建立关联，也没有创建新账号。</p>
    <p>请返回论坛，使用原先登录该论坛账号的方式登录。如需把当前科研账号与原论坛账号绑定，或遇到其他问题，请联系管理员：<a href="{$contactHref}">{$contact}</a>。</p>
    <div class="actions">
      <a class="btn btn--primary" href="{$returnUrl}">返回论坛</a>
      <a class="btn" href="{$mailtoHref}">邮件联系管理员</a>
    </div>
  </main>
</body>
</html>
HTML;
    }
}
