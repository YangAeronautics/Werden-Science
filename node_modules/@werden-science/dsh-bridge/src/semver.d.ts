/**
 * Minimal local typings for the `semver` runtime dependency (the package itself ships no d.ts and the repo does
 * not depend on `@types/semver`). Only the APIs used by dsh-compatibility.ts and the updater are declared; keep this
 * list in sync.
 */
declare module 'semver' {
  interface SemverOptions {
    includePrerelease?: boolean
  }
  const semver: {
    valid(version: string): string | null
    validRange(range: string, options?: SemverOptions): string | null
    satisfies(version: string, range: string, options?: SemverOptions): boolean
    minVersion(range: string, options?: SemverOptions): { version: string } | null
    lt(left: string, right: string, options?: SemverOptions): boolean
  }
  export default semver
}
