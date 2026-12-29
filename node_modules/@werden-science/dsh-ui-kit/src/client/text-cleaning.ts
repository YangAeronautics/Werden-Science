/**
 * 展示层文本清洗工具：剥离原始路径/Markdown 转义噪音，让科研新手先读懂内容。
 * 纯函数，不修改数据源。
 */

/** 去掉常见 Markdown 转义反斜杠（如 `\\_` → `_`、`\\(` → `(`），但保留换行与代码结构。 */
export function unescapeMarkdownText(value: string): string {
  return value.replace(/\\([_*[\]()#+\-.!~|>%])/g, '$1')
}

/**
 * 清洗会话标题：剥离首句中的 `@"..."` / `@路径` 附件引用与 Windows/Unix 长路径，
 * 取第一句有语义的文字；若整句都是路径，则退化为文件名或「未命名会话」。
 */
export function cleanSessionTitle(raw: string): string {
  const unescaped = unescapeMarkdownText(String(raw ?? '')).trim()
  const withoutRefs = unescaped
    .replace(/@"[^"]*"/g, ' ')
    .replace(/@"[^"\n]+$/g, ' ')
    .replace(/@[^\s@]+\.(?:md|txt|pdf|py|json|csv|tex|docx?)\b/gi, ' ')
    .replace(/[A-Za-z]:\\[^\s，。；：、]+/g, ' ')
    .replace(/\\[A-Za-z0-9_\u4e00-\u9fa5.-]+(?:\\[A-Za-z0-9_\u4e00-\u9fa5.-]+)+/g, ' ')
  const cleanedConj = withoutRefs.replace(/(?:^|\s+)(?:和|与|及|、)(?=\s|$)/g, ' ')
  const normalized = cleanedConj.replace(/\s+/g, ' ').trim()
  if (normalized) {
    const firstSentence = normalized.split(/[。\n!?！？]/).map(part => part.trim()).find(Boolean) ?? normalized
    return firstSentence.length > 80 ? `${firstSentence.slice(0, 80).trimEnd()}…` : firstSentence
  }
  const lastSegment = unescaped.split(/[\\/]/).filter(Boolean).at(-1)?.replace(/\.[a-z0-9]{1,5}$/i, '')
  return lastSegment && !lastSegment.startsWith('@"') ? lastSegment.slice(0, 60) : '未命名会话'
}

/** 原句清洗：去 Markdown 转义并收敛多余空行，保留完整原句文本。 */
export function cleanQuoteText(raw: string): string {
  return unescapeMarkdownText(String(raw ?? ''))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
