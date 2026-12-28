/** Display labels for the design preview only. Never pass these to a filesystem API. */
export type AddressStyle = "windows" | "posix" | "configured"

export function previewLocations(style: AddressStyle) {
  const sep = style === "windows" ? "\\" : "/"
  const home = style === "windows" ? "%USERPROFILE%\\.dsh" : style === "posix" ? "~/.dsh" : "$DSH_HOME"
  const workspace = [home, "data", "werden-science", "workspace"].join(sep)
  return {
    home,
    workspace,
    history: [home, "sessions"].join(sep),
    user: [workspace, ".werden"].join(sep),
  }
}

export const previewStyles: ReadonlyArray<{key: AddressStyle; title: string}> = [
  {key: "windows", title: "Windows"},
  {key: "posix", title: "macOS / Linux"},
  {key: "configured", title: "自定义主目录"},
]
