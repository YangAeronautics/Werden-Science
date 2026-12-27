import { ChevronLeft } from 'lucide-react'
import type { ForumTagDto } from './forum-types.ts'
import { tagStyle } from './forum-ui.tsx'

export interface ForumTagsPageProps {
  readonly tags: readonly ForumTagDto[]
  readonly onTagClick: (slug: string) => void
  readonly onBack: () => void
}

export function ForumTagsPage({ tags, onTagClick, onBack }: ForumTagsPageProps) {
  const visible = tags.filter(tag => !tag.isHidden)
  const primary = visible.filter(tag => tag.isPrimary)
  const secondary = visible.filter(tag => !tag.isPrimary)
  return (
    <div className="forum-tags-page-wrap">
      <section className="forum-tag-hero" data-slot="forum-tag-hero">
        <div className="forum-welcome-inner">
          <h1 className="forum-tag-hero-title">标签</h1>
          <p className="forum-tag-hero-desc">按主题浏览讨论：官方公告、问题求助、使用经验、科研经验、成果展示、产品建议与学习文档。</p>
        </div>
      </section>
      <div className="forum-container">
        <div className="forum-tags-page" data-slot="forum-tags-page">
          <ul className="forum-tag-tiles">
            {primary.map(tag => (
              <li key={tag.id} className="forum-tag-tile" data-slot="forum-tag-tile" data-tag-id={tag.id} style={tagStyle(tag)}>
                <button type="button" className="forum-tag-tile-head" onClick={() => onTagClick(tag.slug)}>
                  <span className="forum-tag-dot" aria-hidden="true" />
                  <span className="forum-tag-tile-name" data-slot="forum-tag-tile-name">{tag.name}</span>
                  <span className="forum-tag-tile-count" data-slot="forum-tag-tile-count">{tag.discussionCount} 篇讨论</span>
                </button>
                {tag.description !== null && (
                  <p className="forum-tag-tile-desc" data-slot="forum-tag-tile-desc">{tag.description}</p>
                )}
              </li>
            ))}
          </ul>
          {secondary.length > 0 && (
            <div className="forum-tag-cloud">
              <span>其他标签：</span>
              {secondary.map(tag => (
                <button key={tag.id} type="button" className="forum-text-button" style={tagStyle(tag)} onClick={() => onTagClick(tag.slug)}>
                  <span className="forum-tag-dot" aria-hidden="true" />{tag.name}
                </button>
              ))}
            </div>
          )}
          <button type="button" className="forum-text-button forum-tags-back" onClick={onBack}>
            <ChevronLeft size={14} aria-hidden="true" />返回全部讨论
          </button>
        </div>
      </div>
    </div>
  )
}
