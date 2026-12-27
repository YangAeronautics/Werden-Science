const fs = await import("node:fs/promises");
const path = await import("node:path");
const { fileURLToPath } = await import("node:url");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const live = path.join(root, "live/actual-20261225");
const preview = path.join(root, "preview");

function toStatic(html, titleSuffix = "") {
  let out = html;
  // 去掉所有脚本：保存的是 JS 已经渲染完的 DOM，静态预览不重跑 Flarum 应用
  out = out.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
  // 去掉脚本预加载提示，避免本地预览去拉远程 JS
  out = out.replace(/<link rel="preload"[^>]*as="script"[^>]*>/gi, "");
  // 本地 CSS
  out = out.replace(
    /<link rel="stylesheet" href="https:\/\/community\.werdenai\.com\/assets\/forum\.css\?v=[^"]+"[^>]*>/i,
    '<link rel="stylesheet" href="./assets/forum.css">'
  );
  // 根路径链接指向线上站点，避免静态预览里被解析成 file:///E:/
  out = out.replace(/(href|action)="\/(?!\/)/g, '$1="https://community.werdenai.com/');
  // 主题覆盖（放在真实 Flarum CSS 之后）
  out = out.replace(
    /<\/head>/i,
    '    <link rel="stylesheet" href="../theme/forum.css">\n    </head>'
  );
  // 示例用户（快照来自测试账号；静态预览里替换为中性示例名）
  out = out.replaceAll("example_user", "示例用户");
  return out;
}

await fs.mkdir(preview, { recursive: true });
for (const [src, dst] of [
  ["actual-home.html", "index.html"],
  ["actual-tags.html", "tags.html"],
  ["actual-composer.html", "composer.html"],
]) {
  const html = await fs.readFile(path.join(live, src), "utf8");
  let staticHtml = toStatic(html);
  // 给静态预览加一个不干扰页面布局的小提示：只在页面顶端滚动后可见？保持零侵入，改用 title 注释。
  staticHtml = staticHtml.replace(
    /<title>(.*?)<\/title>/i,
    "<title>$1 · 本地预览（真实 Flarum 页面快照）</title>"
  );
  await fs.writeFile(path.join(preview, dst), staticHtml, "utf8");
  console.log("built", dst, staticHtml.length);
}
