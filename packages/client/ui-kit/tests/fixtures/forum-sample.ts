import type {
  ForumBootstrapDto,
  ForumDiscussionDetailDto,
  ForumDiscussionDto,
  ForumFixture,
  ForumPostDto,
  ForumTagDto,
  ForumUserDto,
} from '../../src/client/forum/forum-types.ts'

export const FIXED_NOW = Date.parse('2026-12-27T04:00:00Z')

const member: ForumUserDto = {
  id: 7,
  username: 'linxi',
  displayName: '林溪',
  avatarUrl: 'https://community.werdenai.com/assets/extensions/werden-science-theme/avatars/v1/256/student.png',
  slug: 'linxi',
  joinTime: '2026-12-01T00:00:00Z',
  commentCount: 2,
  discussionCount: 1,
  usesDefaultAvatar: true,
}

const admin: ForumUserDto = {
  id: 15,
  username: 'werden-admin',
  displayName: 'Werden 团队',
  avatarUrl: 'https://community.werdenai.com/assets/extensions/werden-science-theme/avatars/v1/256/coordinator.png',
  joinTime: '2026-12-20T00:00:00Z',
  commentCount: 8,
  discussionCount: 8,
  usesDefaultAvatar: true,
}

/** Default fixture tags are fully writable for the actor; tag-permission tests override the flags. */
export const forumTags: ForumTagDto[] = [
  { id: 1, name: '官方公告', slug: 'announcements', color: '#1e3657', icon: 'fas fa-bullhorn', isPrimary: true, isHidden: false, discussionCount: 1, description: null, position: 1, canStartDiscussion: true, canAddToDiscussion: true },
  { id: 8, name: '学习文档', slug: 'docs', color: '#1e3657', icon: 'fas fa-book', isPrimary: true, isHidden: false, discussionCount: 7, description: '从安装到第一次检索，按主题整理的使用文档。', position: 8, canStartDiscussion: true, canAddToDiscussion: true },
  { id: 7, name: '已解决', slug: 'solved', color: '#6b7a3a', icon: 'fas fa-check', isPrimary: false, isHidden: false, discussionCount: 0, description: null, position: 7, canStartDiscussion: true, canAddToDiscussion: true },
]

/** Tags in the post-W644 restricted shape: 官方公告 (1) and 学习文档 (8) are Admin/Moderator only. */
export const restrictedForumTags: ForumTagDto[] = [
  { ...forumTags[0]!, canStartDiscussion: false, canAddToDiscussion: false },
  { ...forumTags[1]!, canStartDiscussion: false, canAddToDiscussion: false },
  forumTags[2]!,
]

function baseDiscussion(overrides: Partial<ForumDiscussionDto> & { id: number; title: string }): ForumDiscussionDto {
  return {
    slug: `d-${overrides.id}`,
    commentCount: 0,
    participantCount: 1,
    createdAt: '2026-12-25T05:00:00Z',
    lastPostedAt: '2026-12-26T05:00:00Z',
    lastPostNumber: 1,
    author: admin,
    tags: [forumTags[0]!],
    canReply: false,
    canRename: false,
    canDelete: false,
    canHide: false,
    isSticky: false,
    isLocked: false,
    isApproved: true,
    canTag: false,
    excerpt: '这是摘要。',
    subscription: null,
    lastReadPostNumber: null,
    lastReadAt: null,
    ...overrides,
  }
}

export const forumDiscussions: ForumDiscussionDto[] = [
  baseDiscussion({
    id: 24,
    title: 'Werden Science v0.2.0 已发布',
    tags: [forumTags[0]!, forumTags[1]!],
    commentCount: 2,
    lastPostNumber: 3,
    lastReadPostNumber: 1,
    isSticky: true,
    excerpt: 'Werden Science v0.2.0 已发布。这是项目首个稳定语义化版本。',
    author: admin,
  }),
  baseDiscussion({
    id: 23,
    title: '安装后第一次检索：为什么没有返回结果？',
    tags: [forumTags[1]!],
    commentCount: 3,
    lastPostNumber: 4,
    lastReadPostNumber: null,
    excerpt: '安装完成后输入关键词检索，等待了很久也没有结果。',
    author: member,
    createdAt: '2026-12-26T01:00:00Z',
    lastPostedAt: '2026-12-26T08:00:00Z',
  }),
  baseDiscussion({
    id: 21,
    title: '学习文档分区说明（已锁定）',
    tags: [forumTags[1]!],
    commentCount: 0,
    lastPostNumber: 1,
    lastReadPostNumber: 1,
    isLocked: true,
    subscription: 'follow',
    excerpt: '本分区用于维护学习文档。',
    createdAt: '2026-12-24T01:00:00Z',
    lastPostedAt: '2026-12-24T01:00:00Z',
  }),
]

function post(overrides: Partial<ForumPostDto> & { id: number; number: number; contentHtml: string }): ForumPostDto {
  return {
    contentType: 'comment',
    rawContent: null,
    createdAt: '2026-12-25T05:00:00Z',
    editedAt: null,
    canEdit: false,
    canDelete: false,
    canHide: false,
    author: admin,
    isHidden: false,
    isApproved: true,
    canLike: false,
    canFlag: true,
    canApprove: false,
    mentionedByCount: 0,
    renderFailed: false,
    likesCount: 0,
    liked: false,
    likers: [],
    flagged: false,
    ...overrides,
  }
}

const announcementHtml = [
  '<h2>v0.2.0 已发布</h2>',
  '<p>详细说明见 <a href="https://community.werdenai.com/d/23">安装后第一次检索</a> 与 <a href="https://github.com/YangAeronautics/Werden-Science/releases">GitHub Release</a>。</p>',
  '<p>支持的表情 <img class="emoji" alt="😀" src="https://cdn.jsdelivr.net/gh/jdecked/twemoji@16.0.1/assets/svg/1f600.svg"> 以及外链图片 <img src="https://evil.example/tracker.png" alt="x"></p>',
  '<pre><code class="language-bash">echo "hello forum"</code></pre>',
  '<script async src="https://cdn.jsdelivr.net/gh/s9e/hljs-loader@1.0.36/loader.min.js"></script>',
  '<script>window.hljsLoader.highlightBlocks([43],[1],["bash"],"github")</script>',
].join('\n')

const details: Record<number, ForumDiscussionDetailDto> = {
  24: {
    discussion: forumDiscussions[0]!,
    posts: [
      post({ id: 43, number: 1, contentHtml: announcementHtml, author: admin }),
      post({
        id: 44,
        number: 2,
        contentHtml: '<p>感谢 <a class="post-mention" href="https://community.werdenai.com/u/linxi">@linxi</a> 的反馈，<strong>发布说明</strong> 已更新。</p>',
        author: admin,
        createdAt: '2026-12-25T06:00:00Z',
        editedAt: '2026-12-25T07:00:00Z',
      }),
      post({
        id: 45,
        number: 3,
        contentHtml: '<p>已安装，一切正常。</p>',
        author: member,
        createdAt: '2026-12-26T05:00:00Z',
      }),
    ],
    postsPage: { next: null },
  },
  23: {
    discussion: forumDiscussions[1]!,
    posts: [
      post({ id: 40, number: 1, contentHtml: '<p>安装完成后输入关键词检索，等待了很久也没有结果。</p>', author: member }),
      post({ id: 41, number: 2, contentHtml: '<p>请检查是否配置了检索服务。</p>', author: admin }),
    ],
    postsPage: { next: null },
  },
  21: {
    discussion: forumDiscussions[2]!,
    posts: [post({ id: 35, number: 1, contentHtml: '<p>本分区用于维护学习文档。</p>', author: admin, createdAt: '2026-12-24T01:00:00Z' })],
    postsPage: { next: null },
  },
}

export function makeForumBootstrap(authenticated: boolean): ForumBootstrapDto {
  return {
    enabled: true,
    apiBase: '/werden/api/forum',
    authenticated,
    user: authenticated ? member : null,
    welcome: { title: '欢迎来到 Werden Science 社区', message: '共建科研人真正需要的智能体：你提需求、交 PR，我们快速迭代上线。' },
    rules: {
      minPrimaryTags: 1,
      maxPrimaryTags: 1,
      minSecondaryTags: 0,
      maxSecondaryTags: 3,
      searchMinLength: 3,
      displayNameDriver: 'nickname',
      allowUsernameMentionFormat: true,
      canSearchUsers: false,
      canStartDiscussion: authenticated,
    },
    guestNotice: '登录科研账号即可参与。',
    logoUrl: 'https://community.werdenai.com/assets/theme-logo-image-76c926cc.webp',
    logoDarkModeUrl: 'https://community.werdenai.com/assets/theme-logo-dark-mode-image-93d85f1b.webp',
  }
}

export function makeForumFixture(overrides: Partial<ForumFixture> = {}): ForumFixture {
  return {
    id: 'fixture-20261227',
    bootstrap: makeForumBootstrap(true),
    tags: forumTags,
    discussions: forumDiscussions,
    details,
    ...overrides,
  }
}

export function makeGuestFixture(): ForumFixture {
  return makeForumFixture({ id: 'fixture-guest-20261227', bootstrap: makeForumBootstrap(false) })
}
