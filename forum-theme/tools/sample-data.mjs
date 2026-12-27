// 本地预览用的示例论坛数据（JSON:API 资源）。只用于主题预览，不代表线上真实内容。
// 时间按请求时刻倒推，保证「2 小时前」这类相对时间稳定。

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export const TAGS = [
  { id: "1", slug: "announcements", name: "官方公告", icon: "fas fa-bullhorn", position: 0,
    description: "版本发布、维护通知与社区规则。", discussionCount: 2 },
  { id: "2", slug: "help", name: "问题求助", icon: "fas fa-life-ring", position: 1,
    description: "先搜一搜；提问时附上版本、系统和报错原文。", discussionCount: 2 },
  { id: "3", slug: "experience", name: "使用经验", icon: "fas fa-lightbulb", position: 2,
    description: "安装、配置与工作流技巧，写清版本和步骤。", discussionCount: 2 },
  { id: "4", slug: "research", name: "科研经验", icon: "fas fa-book-open", position: 3,
    description: "文献调研、实验设计与写作方法，和工具无关也欢迎。", discussionCount: 2 },
  { id: "5", slug: "showcase", name: "成果展示", icon: "fas fa-flask", position: 4,
    description: "用 Werden Science 完成的论文、图表与复盘。", discussionCount: 1 },
  { id: "6", slug: "ideas", name: "产品建议", icon: "fas fa-comment-dots", position: 5,
    description: "想要的功能、不顺手的地方，说说你的使用场景。", discussionCount: 1 },
  { id: "7", slug: "solved", name: "已解决", icon: "fas fa-check", position: null,
    description: "版主确认问题已有可用答案。", discussionCount: 1 },
];

// 默认标签色（主题可在 site.json 里覆盖，对应后台「标签」设置）
export const DEFAULT_TAG_COLORS = {
  announcements: "#1e3657", help: "#d0703c", experience: "#40b5bf",
  research: "#be9bd5", showcase: "#259675", ideas: "#cba87b", solved: "#6b7a3a",
};

export const USERS = [
  { id: "1", username: "werden-team", displayName: "Werden 团队", groups: ["1"] },
  { id: "2", username: "chenyuan", displayName: "陈予安", groups: [] },
  { id: "3", username: "linzhiyuan", displayName: "林知远", groups: ["4"] },
  { id: "4", username: "chengmo", displayName: "程末", groups: [] },
  { id: "5", username: "xuyan", displayName: "许砚", groups: [] },
  { id: "6", username: "shenhe", displayName: "沈禾", groups: [] },
  { id: "7", username: "zhouyining", displayName: "周以宁", groups: [] },
];

export const ACTOR_ID = "2";

// 预览用默认头像（与主题扩展 DefaultAvatarMap 的 FNV-1a 映射一致；线上走 /assets/extensions/werden-science-theme/avatars/v1/128/）
const AVATAR_FILE = {
  "1": "code-development", "2": "knowledge-curation", "3": "math-reasoning", "4": "presentation",
  "5": "ideation", "6": "paper-reading", "7": "chart-visualization", "8": "academic-translation",
  "9": "project-planning", "10": "project-planning",
};

// [id, 标题, 主标签, 副标签, 作者, 最后回复人, 回复数, 最后回复距今, 发帖距今, 当前用户已读到第几楼, 置顶, 锁定, 置顶摘要]
const D = [
  ["1", "欢迎来到 Werden Science 社区：发帖前请先读这三件事", "announcements", null, "1", "3", 12, 2 * HOUR, 6 * DAY, null, true, false,
    "欢迎来到 Werden Science 社区。这里用来提问、分享使用经验与科研方法，也接收对产品的建议和官方公告。发帖前，请先读下面三件事：把上下文写清楚、不要公开贴敏感信息、用同一个科研账号登录。"],
  ["2", "Windows 安装后 Desktop 插件页一直转圈，最后发现是代理设置", "help", "solved", "2", "3", 9, 35 * MIN, 1 * DAY, 7, false, false, null],
  ["3", "从零搭一套可复查的文献调研流程：我的 6 个检索式", "research", null, "3", "6", 18, 3 * HOUR, 3 * DAY, 10, false, false, null],
  ["4", "用 Werden Science 跑了 14 组对照实验，这张图终于能放进论文了", "showcase", null, "4", "4", 21, 9 * HOUR, 2 * DAY, 22, false, false, null],
  ["5", "希望素材库支持按实验批次导出 LaTeX 表格", "ideas", null, "5", "1", 6, 1 * DAY + 2 * HOUR, 2 * DAY, 7, false, false, null],
  ["6", "证据锚点怎么用：把每条结论绑回原文段落", "experience", null, "6", "7", 15, 1 * DAY + 6 * HOUR, 4 * DAY, 16, false, false, null],
  ["7", "导入 Zotero 文献库时提示「解析版本不一致」怎么办？", "help", null, "7", "7", 0, 2 * DAY, 2 * DAY, 1, false, false, null],
  ["8", "读不懂的论文先别硬啃：我用来建立领域地图的三个问题", "research", null, "6", "5", 27, 2 * DAY + 5 * HOUR, 5 * DAY, 28, false, false, null],
  ["9", "给课题配一个「质疑者」分身，投稿前先被它挑一遍", "experience", null, "4", "2", 11, 3 * DAY, 6 * DAY, 12, false, false, null],
  ["10", "12 月 24 日维护通知：检索服务降级约 20 分钟，已恢复", "announcements", null, "1", "1", 0, 4 * DAY, 4 * DAY, 1, false, true, null],
];

const iso = (t) => new Date(t).toISOString().replace(/\.\d{3}Z$/, "+00:00");

function userResource(u, now) {
  return {
    type: "users", id: u.id,
    attributes: {
      username: u.username, displayName: u.displayName,
      avatarUrl: `/theme-assets/avatars/${AVATAR_FILE[u.id] ?? "coordinator"}.png`, avatarSrcset: null,
      slug: u.username, joinTime: iso(now - 20 * DAY), discussionCount: 2, commentCount: 9,
      lastSeenAt: iso(now - 10 * MIN), canEdit: false, canEditCredentials: false, canEditGroups: false, canDelete: false,
    },
    relationships: { groups: { data: u.groups.map((id) => ({ type: "groups", id })) } },
  };
}

export function tagResource(t, colors, now, lastDiscussionId) {
  return {
    type: "tags", id: t.id,
    attributes: {
      name: t.name, description: t.description, slug: t.slug, color: colors[t.slug] ?? DEFAULT_TAG_COLORS[t.slug],
      icon: t.icon, iconImageUrl: null, iconImageSrcset: null, isHidden: false, isPrimary: t.position !== null,
      discussionCount: t.discussionCount, position: t.position, defaultSort: null, isChild: false,
      lastPostedAt: iso(now - 2 * HOUR), canStartDiscussion: t.slug !== "announcements" && t.slug !== "solved",
      canAddToDiscussion: true,
    },
    relationships: {
      lastPostedDiscussion: { data: lastDiscussionId ? { type: "discussions", id: lastDiscussionId } : null },
      parent: { data: null },
    },
  };
}

function discussionResource(row, now, guest) {
  const [id, title, tag, tag2, author, lastUser, replies, lastAgo, createdAgo, readTo, sticky, locked, excerpt] = row;
  const tagIds = [TAGS.find((t) => t.slug === tag).id];
  if (tag2) tagIds.push(TAGS.find((t) => t.slug === tag2).id);
  return {
    type: "discussions", id,
    attributes: {
      title, slug: `${id}`, commentCount: replies + 1, participantCount: Math.min(replies + 1, 6),
      createdAt: iso(now - createdAgo), lastPostedAt: iso(now - lastAgo), lastPostNumber: replies + 1,
      canReply: !locked, canRename: false, canDelete: false, canHide: false, isHidden: false,
      lastReadAt: guest || readTo == null ? null : iso(now - lastAgo - HOUR), lastReadPostNumber: guest || readTo == null ? null : Math.min(readTo, replies + 1),
      isSticky: sticky, canSticky: false, isApproved: true, isLocked: locked, canLock: false,
      subscription: null, canTag: false, firstPostExcerpt: excerpt ?? undefined,
    },
    relationships: {
      user: { data: { type: "users", id: author } },
      lastPostedUser: { data: { type: "users", id: lastUser } },
      tags: { data: tagIds.map((tid) => ({ type: "tags", id: tid })) },
    },
  };
}

export const GROUPS = [
  { type: "groups", id: "1", attributes: { nameSingular: "管理员", namePlural: "管理组", color: "#B72A2A", icon: "fas fa-wrench", iconImageUrl: null, iconImageSrcset: null, isHidden: false, position: 0 } },
  { type: "groups", id: "2", attributes: { nameSingular: "游客", namePlural: "游客", color: null, icon: null, iconImageUrl: null, iconImageSrcset: null, isHidden: false, position: 1 } },
  { type: "groups", id: "3", attributes: { nameSingular: "注册用户", namePlural: "注册用户", color: null, icon: null, iconImageUrl: null, iconImageSrcset: null, isHidden: false, position: 2 } },
  { type: "groups", id: "4", attributes: { nameSingular: "版主", namePlural: "版主组", color: "#80349E", icon: "fas fa-bolt", iconImageUrl: null, iconImageSrcset: null, isHidden: false, position: 3 } },
];

export function buildData({ now = Date.now(), guest = false, empty = false, tagColors = {}, filterTag = null } = {}) {
  let rows = empty ? [] : D;
  if (filterTag) {
    const t = TAGS.find((x) => x.slug === filterTag);
    rows = rows.filter((r) => r[2] === filterTag || r[3] === filterTag);
    if (!t) rows = [];
  }
  // 置顶在前，其余按最后回复时间
  rows = [...rows].sort((a, b) => (b[10] - a[10]) || (a[7] - b[7]));
  const discussions = rows.map((r) => discussionResource(r, now, guest));
  const lastByTag = {};
  for (const r of [...D].sort((a, b) => a[7] - b[7])) {
    for (const s of [r[2], r[3]]) if (s && !lastByTag[s] && !empty) lastByTag[s] = r[0];
  }
  const tags = TAGS.map((t) => tagResource(t, tagColors, now, lastByTag[t.slug]));
  const users = USERS.map((u) => userResource(u, now));
  const allDiscussions = empty ? [] : D.map((r) => discussionResource(r, now, guest));
  return { discussions, allDiscussions, tags, users, groups: GROUPS };
}
