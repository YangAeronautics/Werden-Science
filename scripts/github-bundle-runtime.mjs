// Offline resolution only. The lock and the previously audited registry archives are independent inputs.
import { posix } from 'node:path'
import yaml from 'js-yaml'
import semver from 'semver'
export const internal = '@werden-science/dsh-'
export const entry = internal + 'science'
export const host = name => /^(?:@deepseek-ai\/)?(?:cordis|dsh)(?:-|$)/.test(name)
export const check = (condition, message) => { if (!condition) throw new Error(`github-bundle: ${message}`) }
export const satisfies = (version, range) => typeof range === 'string' && range.trim() !== '' && semver.satisfies(version, range)
export const supports = (version, range) => typeof range === 'string' && range.trim() !== '' && semver.satisfies(version, range, { includePrerelease: true })
const validName = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/
export function validateName(name) {
  check(typeof name === 'string' && validName.test(name) && name.length <= 214 &&
    !name.split('/').some(part => /^(?:node_modules|con|nul|prn|aux|lpt\d|com\d)(?:\.|$)|\.$/i.test(part)), 'invalid dependency name')
}

export const runtime = pkg => ({ ...pkg.dependencies, ...pkg.optionalDependencies })
export const sorted = map => Object.fromEntries([...map].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
const id = (name, version) => `${name}@${version}`
const platform = (list, actual) => !list || (Array.isArray(list) && !list.includes('!' + actual) &&
  (list.every(value => value.startsWith('!')) || list.includes(actual) || list.includes('any')))
const libc = process.platform === 'linux' ? (process.report.getReport().header.glibcVersionRuntime ? 'glibc' : 'musl') : undefined
export const target = { os: process.platform, cpu: process.arch, ...(libc && { libc }) }
const compatible = meta => Object.entries({ ...target, libc }).every(([key, value]) => platform(meta[key], value))

/** Resolve the concrete v9 snapshots, not a union of requested SemVer ranges. */
export function planRuntime(lockText, records) {
  const lock = yaml.load(lockText, { schema: yaml.JSON_SCHEMA })
  check(lock?.lockfileVersion === '9.0' && lock.importers && lock.snapshots && lock.packages, 'expected pnpm lock v9')
  const nodes = new Map(), artifacts = new Map(), skipped = []
  const names = new Map(records.map(r => [r.name, r.directory]))
  function add(parent, name, spec, optional) {
    validateName(name)
    check(!host(name) && !name.startsWith('@werden-science/'), `forbidden runtime dependency: ${name}`)
    check(typeof spec === 'string', `missing locked version: ${name}`)
    const version = spec.split('(')[0]
    check(semver.valid(version) === version, `unlocked dependency: ${name}`)
    const key = id(name, spec), artifact = id(name, version)
    const meta = lock.packages[artifact], snapshot = lock.snapshots[key]
    const sri = meta?.resolution?.integrity
    check(snapshot && /^sha512-[A-Za-z0-9+/]{86}==$/.test(sri) && !meta.resolution.tarball && !meta.resolution.type,
      `missing snapshot or SHA-512 integrity: ${artifact}`)
    if (!compatible(meta)) {
      check(optional, `unsupported platform: ${artifact}`)
      skipped.push({ from: parent.key, package: artifact })
      return
    }
    parent.edges.set(name, key)
    if (nodes.has(key)) return
    check(!artifacts.has(artifact), `multiple peer contexts for ${artifact}; manual review required`)
    const file = Buffer.from(sri.slice(7), 'base64').toString('hex') + '.tgz'
    artifacts.set(artifact, { name, version, integrity: sri, file })
    const node = { key, name, version, artifact, edges: new Map() }
    nodes.set(key, node)
    check(nodes.size <= 512, 'too many runtime snapshots')
    for (const [dep, value] of Object.entries(runtime(snapshot))) {
      add(node, dep, value, Object.hasOwn(snapshot.optionalDependencies ?? {}, dep))
    }
  }
  for (const record of records) {
    const importer = lock.importers[record.directory]
    check(importer && !Object.keys(importer.optionalDependencies ?? {}).length, `missing or unsupported importer: ${record.name}`)
    const node = { key: record.name, name: record.name, version: record.version, edges: new Map(), internal: true }
    nodes.set(node.key, node)
    const locked = importer.dependencies ?? {}
    check(Object.keys(locked).length === Object.keys(record.dependencies).length, `lock dependency count mismatch: ${record.name}`)
    for (const [dep, range] of Object.entries(record.dependencies)) {
      validateName(dep)
      const ref = locked[dep]
      check(ref && !host(dep), `missing lock edge or host dependency: ${dep}`)
      if (dep.startsWith('@werden-science/')) {
        check(names.has(dep) && dep !== node.name && range === node.version && ref.specifier === 'workspace:*' &&
          ref.version === 'link:' + posix.relative(record.directory, names.get(dep)), `invalid internal dependency: ${node.name} -> ${dep}`)
        node.edges.set(dep, dep)
      } else {
        check(range === ref.specifier && satisfies(ref.version?.split('(')[0], range), `wrong locked range: ${dep}`)
        add(node, dep, ref.version, false)
      }
    }
  }
  return { nodes, artifacts, skipped }
}

/** Check actual archive metadata against each locked edge, including required peers. */
export function checkRuntime(plan, node, pkg) {
  check(pkg.name === node.name && pkg.version === node.version && compatible(pkg), `package identity/platform mismatch: ${node.name}`)
  // Published third-party packages may keep an inert upstream `workspaces` field; pnpm only
  // reads it from the install root. Internal packages must not carry one.
  check(!pkg.bundledDependencies && !pkg.bundleDependencies && !(node.internal && pkg.workspaces) && !pkg.gypfile && !pkg.engines?.runtime,
    `nested bundle, native build or runtime installer: ${node.name}`)
  const hooks = ['preinstall', 'install', 'postinstall', 'pnpm:devPreinstall', ...(node.internal ? ['prepare','prepack','prepublish','prepublishOnly'] : [])]
  check(!hooks.some(k => pkg.scripts?.[k]), `build hook: ${node.name}`)
  if (pkg.engines?.node) check(satisfies(process.versions.node, pkg.engines.node), `Node ${process.versions.node} incompatible with ${node.name}`)
  const regular = runtime(pkg), peers = pkg.peerDependencies ?? {}
  for (const [dep, range] of Object.entries(regular)) {
    validateName(dep)
    check(!host(dep), `forbidden host dependency: ${dep}`)
    const child = plan.nodes.get(node.edges.get(dep))
    const skipped = plan.skipped.some(r => r.from === node.key && r.package.startsWith(dep + '@') && satisfies(r.package.slice(dep.length + 1), range))
    check(child ? satisfies(child.version, range) : skipped && Object.hasOwn(pkg.optionalDependencies ?? {}, dep),
      `runtime dependency mismatch: ${node.name} -> ${dep}`)
  }
  for (const [dep, range] of Object.entries(peers)) {
    validateName(dep)
    if (host(dep)) continue
    const peer = plan.nodes.get(node.edges.get(dep)) ?? (node.internal ? plan.nodes.get(plan.nodes.get(entry).edges.get(dep)) : undefined)
    check(peer ? satisfies(peer.version, range) : pkg.peerDependenciesMeta?.[dep]?.optional === true,
      `unresolved peer: ${node.name} -> ${dep}`)
  }
  for (const dep of node.edges.keys()) {
    check(Object.hasOwn(regular, dep) || Object.hasOwn(peers, dep), `undeclared lock edge: ${node.name} -> ${dep}`)
  }
}

/** Hoist only one locked identity per name. Other versions live below the consuming package. */
export function layout(plan) {
  const root = plan.nodes.get(entry), hoisted = new Map(root.edges)
  for (const node of plan.nodes.values()) if (node !== root && !hoisted.has(node.name)) hoisted.set(node.name, node.key)
  const placements = new Map([['', root]])
  function place(parent, node, visible, depth) {
    check(depth <= 12 && placements.size < 1024, 'unsupported dependency layout')
    const path = posix.join(parent, 'node_modules', node.name)
    check(!placements.has(path), `collision: ${path}`)
    placements.set(path, node)
    const next = new Map(visible)
    const local = [...node.edges].filter(([name, key]) => visible.get(name) !== key)
    for (const [name, key] of local) next.set(name, key)
    for (const [, key] of local) place(path, plan.nodes.get(key), next, depth + 1)
  }
  for (const key of hoisted.values()) place('', plan.nodes.get(key), hoisted, 0)
  return { placements, dependencies: sorted([...hoisted].map(([n, key]) => [n, plan.nodes.get(key).version])) }
}
