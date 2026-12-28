<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Wishes\Api;

use Flarum\Http\RequestUtil;
use Laminas\Diactoros\Response\HtmlResponse;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use Psr\Http\Server\RequestHandlerInterface;

/**
 * GET /admin/werden — 「Werden 管理」 page inside Flarum's native /admin area (W726).
 *
 * Access: Flarum's admin middleware (RequireAdministrateAbility) runs first; this
 * controller additionally requires User::isAdmin() so only the Admin group can
 * open the page (non-admins receive a plain 403 HTML page).
 *
 * The page is self-contained: our CSS + JS are inlined (no extra asset publishing),
 * it lives at /admin/werden and links back to /admin#/ and the forum.
 */
final class AdminPageController implements RequestHandlerInterface
{
    public function handle(ServerRequestInterface $request): ResponseInterface
    {
        $actor = RequestUtil::getActor($request);
        if (! $actor->isAdmin()) {
            return new HtmlResponse(
                '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>403</title></head><body><h1>仅管理员可访问</h1><p>「Werden 管理」页面仅对 Flarum Admin 组开放。</p></body></html>',
                403,
                ['Content-Type' => 'text/html; charset=UTF-8', 'Cache-Control' => 'no-store']
            );
        }

        $root = dirname(__DIR__, 3); // extension root
        $template = (string) @file_get_contents($root.'/views/admin-page.html');
        $css = (string) @file_get_contents($root.'/assets/wishes-progress.css');
        $adminCss = (string) @file_get_contents($root.'/assets/wishes-admin-page.css');
        $js = (string) @file_get_contents($root.'/js/wishes-admin-page.js');

        if ($template === '' || $css === '' || $adminCss === '' || $js === '') {
            return new HtmlResponse('Werden 管理页面资源缺失，请检查主题扩展包。', 500, ['Content-Type' => 'text/html; charset=UTF-8']);
        }

        // Derive the install base path from the current URL (/admin/werden → base).
        $path = $request->getUri()->getPath();
        $suffix = '/admin/werden';
        $base = str_ends_with($path, $suffix) ? substr($path, 0, -strlen($suffix)) : '';

        $session = $request->getAttribute('session');
        $csrf = '';
        if (is_object($session) && method_exists($session, 'token')) {
            $csrf = (string) $session->token();
        }

        $config = [
            'api' => $base.'/api/werden',
            'csrf' => $csrf,
            'forumUrl' => $base.'/',
            'adminUrl' => $base.'/admin#/',
            'pageUrl' => $base.'/admin/werden',
        ];
        $configJson = json_encode($config, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT);

        $html = strtr($template, [
            '{{css}}' => $css,
            '{{adminCss}}' => $adminCss,
            '{{config}}' => (string) $configJson,
            '{{js}}' => $js,
            '{{forumUrl}}' => htmlspecialchars($base.'/', ENT_QUOTES, 'UTF-8'),
            '{{adminUrl}}' => htmlspecialchars($base.'/admin#/', ENT_QUOTES, 'UTF-8'),
        ]);

        return new HtmlResponse($html, 200, [
            'Content-Type' => 'text/html; charset=UTF-8',
            'Cache-Control' => 'no-store',
            'X-Robots-Tag' => 'noindex, nofollow',
        ]);
    }
}
