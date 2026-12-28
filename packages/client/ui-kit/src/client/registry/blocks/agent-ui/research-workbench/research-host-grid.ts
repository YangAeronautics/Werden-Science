const COLLAPSED_HOST_GRID_COLUMNS = '0px minmax(0px, 1fr) minmax(0px, 0px)'

/**
 * Pin host grid's first column track to 0px while collapsed.
 * Restores `expandedInline` (captured while expanded) or the previous inline value on cleanup.
 * Pure inline override with no MutationObserver, so it never races host React style commits.
 */
export function pinCollapsedHostGrid(gridEl: HTMLElement, expandedInline?: string): () => void {
  const prevInline = gridEl.style.gridTemplateColumns
  gridEl.style.gridTemplateColumns = COLLAPSED_HOST_GRID_COLUMNS
  return () => {
    gridEl.style.gridTemplateColumns = expandedInline || prevInline
  }
}

/** Walk up from the workbench sidebar portal target to its host grid ancestor (inline style or CSS grid). */
export function findHostSidebarGrid(sidebarHost: HTMLElement): HTMLElement | null {
  let node = sidebarHost.parentElement
  while (node && node !== document.body) {
    if (node.style.gridTemplateColumns || getComputedStyle(node).display === 'grid') return node
    node = node.parentElement
  }
  return null
}
