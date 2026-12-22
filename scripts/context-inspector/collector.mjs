import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import yaml from 'js-yaml'
import ts from 'typescript'

const DEFAULT_REPO_ROOT = resolve(import.meta.dirname, '../..')

const JS_TAG = new yaml.Type('tag:yaml.org,2002:js', {
  kind: 'scalar',
  construct: data => `!!js ${String(data ?? '')}`,
})
const PATCH_YAML_SCHEMA = yaml.DEFAULT_SCHEMA.extend([JS_TAG])

const TEXT_PREVIEW_RE = /(?:\.(?:md|txt|py|r|js|mjs|ts|tsx|json|ya?ml|toml|css|html|xml|svg|tex|bib|sty|cls|bst|sh|ps1|csv|tsv|mplstyle|ini|cfg)|^(?:LICENSE|NOTICE)(?:-[\w.-]+)?|^Makefile)$/i

export function estimateTokens(text) {
  if (!text) return 0
  let cjk = 0
  let other = 0
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3000 && code <= 0x303f) || (code >= 0xff00 && code <= 0xffef)) {
      cjk++
    } else {
      other++
    }
  }
  return Math.ceil(cjk * 1.45 + other / 3.8)
}

function toRel(repoRoot, absPath) {
  return relative(repoRoot, absPath).replaceAll('\\', '/')
}

function lineSpan(sf, node) {
  const start = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
  const end = sf.getLineAndCharacterOfPosition(node.getEnd()).line + 1
  return { startLine: start, endLine: end }
}

function createReadCache() {
  const texts = new Map()
  const sources = new Map()
  const constTables = new Map()
  const text = absPath => {
    let value = texts.get(absPath)
    if (value === undefined) {
      value = readFileSync(absPath, 'utf8')
      texts.set(absPath, value)
    }
    return value
  }
  const source = absPath => {
    let value = sources.get(absPath)
    if (!value) {
      const fileText = text(absPath)
      value = { text: fileText, sf: ts.createSourceFile(absPath, fileText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS) }
      sources.set(absPath, value)
    }
    return value
  }
  const constTable = absPath => {
    let value = constTables.get(absPath)
    if (!value) {
      value = buildConstTable(source(absPath).sf)
      constTables.set(absPath, value)
    }
    return value
  }
  return { text, source, constTable }
}

function readSourceFile(absPath, cache) {
  if (cache) return cache.source(absPath)
  const text = readFileSync(absPath, 'utf8')
  const sf = ts.createSourceFile(absPath, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  return { text, sf }
}

function buildConstTable(sf, externalValues = new Map()) {
  const table = new Map(externalValues)
  const decls = new Map()
  for (const stmt of sf.statements) {
    if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.initializer) {
          decls.set(decl.name.text, decl.initializer)
        }
      }
    }
  }
  const resolving = new Set()

  function unwrap(node) {
    let cur = node
    while (cur) {
      if (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) || ts.isSatisfiesExpression(cur) || ts.isNonNullExpression(cur)) {
        cur = cur.expression
      } else if (
        ts.isCallExpression(cur) &&
        ts.isPropertyAccessExpression(cur.expression) &&
        ts.isIdentifier(cur.expression.expression) &&
        cur.expression.expression.text === 'Object' &&
        cur.expression.name.text === 'freeze' &&
        cur.arguments.length === 1
      ) {
        cur = cur.arguments[0]
      } else {
        break
      }
    }
    return cur
  }

  function evalExpr(rawNode) {
    const node = unwrap(rawNode)
    if (!node) return undefined
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
    if (ts.isNumericLiteral(node)) return Number(node.text)
    if (node.kind === ts.SyntaxKind.TrueKeyword) return true
    if (node.kind === ts.SyntaxKind.FalseKeyword) return false
    if (node.kind === ts.SyntaxKind.NullKeyword) return null

    if (ts.isIdentifier(node)) {
      if (table.has(node.text)) return table.get(node.text)
      if (decls.has(node.text) && !resolving.has(node.text)) {
        resolving.add(node.text)
        const val = evalExpr(decls.get(node.text))
        resolving.delete(node.text)
        if (val !== undefined) table.set(node.text, val)
        return val
      }
      return undefined
    }

    if (ts.isTemplateExpression(node)) {
      let out = node.head.text
      for (const span of node.templateSpans) {
        const val = evalExpr(span.expression)
        if (val === undefined) return undefined
        out += String(val) + span.literal.text
      }
      return out
    }

    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const l = evalExpr(node.left)
      const r = evalExpr(node.right)
      if (l !== undefined && r !== undefined) return String(l) + String(r)
      return undefined
    }

    if (ts.isArrayLiteralExpression(node)) {
      const arr = []
      for (const el of node.elements) {
        if (ts.isSpreadElement(el)) {
          const spreadVal = evalExpr(el.expression)
          if (Array.isArray(spreadVal)) arr.push(...spreadVal)
          else return undefined
        } else {
          const v = evalExpr(el)
          if (v === undefined) return undefined
          arr.push(v)
        }
      }
      return arr
    }

    if (ts.isObjectLiteralExpression(node)) {
      const obj = {}
      for (const prop of node.properties) {
        if (ts.isPropertyAssignment(prop)) {
          const key = getPropKey(prop.name)
          if (key === undefined) continue
          const val = evalExpr(prop.initializer)
          if (val !== undefined) obj[key] = val
        } else if (ts.isShorthandPropertyAssignment(prop)) {
          const key = prop.name.text
          const val = evalExpr(prop.name)
          if (val !== undefined) obj[key] = val
        } else if (ts.isSpreadAssignment(prop)) {
          const spreadVal = evalExpr(prop.expression)
          if (spreadVal && typeof spreadVal === 'object') Object.assign(obj, spreadVal)
        }
      }
      return obj
    }

    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)) {
      if (node.expression.text === 'Set' && node.arguments?.length === 1) {
        const v = evalExpr(node.arguments[0])
        if (Array.isArray(v)) return v
      }
      if (node.expression.text === 'Map' && node.arguments?.length === 1) {
        const v = evalExpr(node.arguments[0])
        if (Array.isArray(v)) return Object.fromEntries(v)
      }
    }

    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text
      if (method === 'join') {
        const arr = evalExpr(node.expression.expression)
        const sepArg = node.arguments.length ? evalExpr(node.arguments[0]) : ','
        if (Array.isArray(arr) && typeof sepArg === 'string') return arr.map(String).join(sepArg)
      }
    }

    return undefined
  }

  function getPropKey(nameNode) {
    if (ts.isIdentifier(nameNode) || ts.isStringLiteral(nameNode) || ts.isNumericLiteral(nameNode)) {
      return nameNode.text
    }
    if (ts.isComputedPropertyName(nameNode)) {
      const v = evalExpr(nameNode.expression)
      return v !== undefined ? String(v) : undefined
    }
    return undefined
  }

  // Eagerly resolve simple exported/top-level consts
  for (const [k, init] of decls) {
    if (!table.has(k)) {
      const v = evalExpr(init)
      if (v !== undefined) table.set(k, v)
    }
  }

  return { evalExpr, getPropKey, decls, table }
}

function findExportedConst(sf, name) {
  for (const stmt of sf.statements) {
    if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.name.text === name && decl.initializer) {
          return decl
        }
      }
    }
  }
  return undefined
}

function parseContractsMeta(repoRoot, cache) {
  const intakePath = join(repoRoot, 'packages/core/contracts/src/topic-intake.ts')
  const indexPath = join(repoRoot, 'packages/core/contracts/src/index.ts')
  const external = new Map()

  let intakePreset = 'werden-topic-intake'
  if (existsSync(intakePath)) {
    const { sf } = readSourceFile(intakePath, cache)
    const { table } = buildConstTable(sf)
    if (typeof table.get('INTAKE_PRESET') === 'string') intakePreset = table.get('INTAKE_PRESET')
  }
  external.set('INTAKE_PRESET', intakePreset)

  let subagentParents = {}
  let roleSummaries = {}
  let defaultApprovalTools = []
  let builtinPresetIds = []
  let nativePresetIds = []

  if (existsSync(indexPath)) {
    const { sf } = readSourceFile(indexPath, cache)
    const { table } = buildConstTable(sf, external)
    subagentParents = table.get('BUILTIN_SUBAGENT_PARENTS') ?? {}
    roleSummaries = table.get('BUILTIN_ROLE_SUMMARIES') ?? {}
    defaultApprovalTools = table.get('DEFAULT_APPROVAL_TOOLS') ?? []
    builtinPresetIds = table.get('BUILTIN_PRESET_IDS') ?? []
    nativePresetIds = table.get('NATIVE_PRESET_IDS') ?? []
  }

  return {
    intakePreset,
    subagentParents,
    roleSummaries,
    defaultApprovalTools,
    builtinPresetIds,
    nativePresetIds,
  }
}

function parsePersonas(repoRoot, contractsMeta, cache) {
  const filePath = join(repoRoot, 'packages/core/contracts/src/personas.ts')
  if (!existsSync(filePath)) {
    return { file: toRel(repoRoot, filePath), teamEthos: null, objectMilestones: null, roles: {} }
  }
  const { sf } = readSourceFile(filePath, cache)
  const external = new Map([['INTAKE_PRESET', contractsMeta.intakePreset]])
  const { evalExpr, getPropKey } = buildConstTable(sf, external)

  const ethosDecl = findExportedConst(sf, 'WERDEN_TEAM_ETHOS')
  const milestonesDecl = findExportedConst(sf, 'OBJECT_MILESTONES')
  const rolesDecl = findExportedConst(sf, 'roles')

  const teamEthos = ethosDecl
    ? {
        text: String(evalExpr(ethosDecl.initializer) ?? ''),
        file: toRel(repoRoot, filePath),
        ...lineSpan(sf, ethosDecl),
      }
    : null

  const objectMilestones = milestonesDecl
    ? {
        text: String(evalExpr(milestonesDecl.initializer) ?? ''),
        file: toRel(repoRoot, filePath),
        ...lineSpan(sf, milestonesDecl),
      }
    : null

  const roles = {}
  if (rolesDecl && ts.isObjectLiteralExpression(rolesDecl.initializer)) {
    for (const prop of rolesDecl.initializer.properties) {
      if (!ts.isPropertyAssignment(prop)) continue
      const key = getPropKey(prop.name)
      const value = evalExpr(prop.initializer)
      if (key && typeof value === 'string') {
        roles[key] = {
          text: value,
          file: toRel(repoRoot, filePath),
          ...lineSpan(sf, prop),
        }
      }
    }
  }

  const assembleCanonical = id => {
    const roleText = roles[id]?.text ?? ''
    if (id === contractsMeta.intakePreset) return roleText
    const parts = [teamEthos?.text ?? '', roleText]
    if (id !== 'werden-supervisor' && objectMilestones?.text) parts.push(objectMilestones.text)
    return parts.filter(Boolean).join('\n\n')
  }

  return {
    file: toRel(repoRoot, filePath),
    teamEthos,
    objectMilestones,
    roles,
    assembleCanonical,
  }
}

function parseRoleTools(repoRoot, cache) {
  const filePath = join(repoRoot, 'packages/core/agents/src/role-tools.ts')
  if (!existsSync(filePath)) return { file: toRel(repoRoot, filePath) }
  const { sf } = readSourceFile(filePath, cache)
  const { table } = buildConstTable(sf)
  return {
    file: toRel(repoRoot, filePath),
    sharedReadNames: table.get('sharedReadNames') ?? [],
    reviewReads: table.get('reviewReads') ?? [],
    docWrites: table.get('docWrites') ?? [],
    mathRefereeReads: table.get('mathRefereeReads') ?? [],
    manuscriptAuthoringTools: table.get('manuscriptAuthoringTools') ?? [],
    experimentAuthoringTools: table.get('experimentAuthoringTools') ?? [],
    reviewSubmitters: table.get('reviewSubmitters') ?? {},
    reviewerIds: table.get('reviewerIds') ?? [],
  }
}

function parseAgentSpecDefaults(repoRoot, cache) {
  const filePath = join(repoRoot, 'packages/core/workspace/src/agent-spec.ts')
  if (!existsSync(filePath)) return { templates: {}, domainPluginPresets: [] }
  const { sf } = readSourceFile(filePath, cache)
  const { table } = buildConstTable(sf)
  return {
    file: toRel(repoRoot, filePath),
    templates: table.get('templates') ?? {},
    domainPluginPresets: table.get('DOMAIN_PLUGIN_PRESETS') ?? [],
  }
}

function parsePatchYaml(repoRoot) {
  const filePath = join(repoRoot, 'packages/bundle/science/cordis.patch.yml')
  if (!existsSync(filePath)) return { file: toRel(repoRoot, filePath), presets: [], components: [] }
  const raw = readFileSync(filePath, 'utf8')
  const lines = raw.split(/\r?\n/)
  const doc = yaml.load(raw, { schema: PATCH_YAML_SCHEMA })
  const inserts = Array.isArray(doc) ? doc.flatMap(entry => (Array.isArray(entry?.insert) ? entry.insert : [])) : []

  // Locate start/end lines for each preset entry in cordis.patch.yml
  const presetLineRanges = new Map()
  for (let i = 0; i < lines.length; i++) {
    const m = /^    - id: ([a-z0-9-]+-preset)\s*$/.exec(lines[i])
    if (m) presetLineRanges.set(m[1], { startLine: i + 1, endLine: lines.length })
  }
  const orderedIds = [...presetLineRanges.keys()]
  for (let idx = 0; idx < orderedIds.length; idx++) {
    const curId = orderedIds[idx]
    const cur = presetLineRanges.get(curId)
    let end = lines.length
    for (let j = cur.startLine; j < lines.length; j++) {
      if (/^    - id: /.test(lines[j])) {
        end = j
        break
      }
    }
    cur.endLine = end
  }

  const presets = []
  const components = []
  for (const item of inserts) {
    if (item?.name === '@deepseek-ai/dsh-agent-preset' && item?.config?.id) {
      const cfg = item.config
      const plugins = Array.isArray(cfg.plugins) ? cfg.plugins : []
      const personaPlugin = plugins.find(p => p?.name === '@deepseek-ai/dsh-persona')
      const fsPlugin = plugins.find(p => p?.name === '@deepseek-ai/dsh-tool-fs')
      const skillsPlugin = plugins.find(p => p?.name === '@werden-science/dsh-skills')
      const skillToolPlugin = plugins.find(p => p?.name === '@deepseek-ai/dsh-tool-skill')
      const officePlugin = plugins.find(p => p?.name === '@deepseek-ai/dsh-skill-office')
      const shellPlugin = plugins.find(p => p?.id === 'shell')
      const span = presetLineRanges.get(item.id) ?? { startLine: 1, endLine: 1 }

      presets.push({
        patchId: item.id,
        id: cfg.id,
        name: cfg.name ?? cfg.id,
        order: cfg.order ?? 999,
        patchPersona: typeof personaPlugin?.config?.prefix === 'string' ? personaPlugin.config.prefix : '',
        fsConfig: fsPlugin?.config ?? null,
        hasShell: Boolean(shellPlugin),
        shellConfig: shellPlugin ?? null,
        hasOfficeSkill: Boolean(officePlugin),
        skillsConfig: skillsPlugin?.config
          ? {
              providerName: skillsPlugin.config.providerName ?? '',
              groups: Array.isArray(skillsPlugin.config.groups) ? skillsPlugin.config.groups : [],
              skills: Array.isArray(skillsPlugin.config.skills) ? skillsPlugin.config.skills : null,
            }
          : null,
        catalogDescriptionMaxLength: skillToolPlugin?.config?.catalogDescriptionMaxLength ?? null,
        hostPlugins: plugins
          .filter(p => p?.name !== '@deepseek-ai/dsh-persona' && p?.name !== '@werden-science/dsh-skills')
          .map(p => ({ id: p.id, name: p.name, config: p.config ?? null })),
        rawYaml: lines.slice(span.startLine - 1, span.endLine).join('\n'),
        patchLocation: { file: toRel(repoRoot, filePath), ...span },
      })
    } else if (item?.id && item?.name) {
      components.push({ id: item.id, name: item.name })
    }
  }

  return { file: toRel(repoRoot, filePath), presets, components }
}

function listSkillSupportFiles(skillDir) {
  const files = []
  const walk = cur => {
    for (const entry of readdirSync(cur, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      if (entry.isSymbolicLink()) continue
      const full = join(cur, entry.name)
      if (entry.isDirectory()) {
        walk(full)
      } else if (entry.isFile() && TEXT_PREVIEW_RE.test(entry.name)) {
        const rel = relative(skillDir, full).replaceAll('\\', '/')
        if (rel === 'SKILL.md') continue
        const stat = lstatSync(full)
        files.push({ relPath: rel, size: stat.size })
      }
    }
  }
  walk(skillDir)
  return files
}

function scanBundledSkills(repoRoot) {
  const skillsRoot = join(repoRoot, 'packages/core/skills/skills')
  if (!existsSync(skillsRoot)) return { groups: [], skills: [] }

  const groupDirs = readdirSync(skillsRoot, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .map(d => d.name)
    .sort((a, b) => a.localeCompare(b, 'en'))

  const skills = []
  for (const group of groupDirs) {
    const groupPath = join(skillsRoot, group)
    const entries = readdirSync(groupPath, { withFileTypes: true })
      .filter(d => d.isDirectory())
      .sort((a, b) => a.name.localeCompare(b.name, 'en'))

    for (const entry of entries) {
      const skillDir = join(groupPath, entry.name)
      const skillFile = join(skillDir, 'SKILL.md')
      if (!existsSync(skillFile)) continue

      const raw = readFileSync(skillFile, 'utf8')
      const headerMatch = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw)
      let frontmatter = {}
      let body = raw.trim()
      if (headerMatch?.[1]) {
        try {
          frontmatter = yaml.load(headerMatch[1], { schema: yaml.JSON_SCHEMA }) ?? {}
        } catch {
          frontmatter = { _parseError: true }
        }
        body = raw.slice(headerMatch[0].length).trim()
      }

      const bytes = Buffer.byteLength(raw, 'utf8')
      const lines = raw.split(/\r?\n/).length
      const supportFiles = listSkillSupportFiles(skillDir).map(f => ({
        ...f,
        repoPath: toRel(repoRoot, join(skillDir, f.relPath)),
      }))

      // Language / structure heuristics
      const bodyCjk = (body.match(/[\u4e00-\u9fff]/g) ?? []).length
      const bodyLatinWords = (body.match(/[A-Za-z]{3,}/g) ?? []).length
      const isBilingual = bodyCjk >= 40 && bodyLatinWords >= 80
      const hasLegacyAuditSection = /##\s*可再分发方法章节/.test(body)
      const hasUpstreamCitingSection = /##\s*Citing Scientific Agent Skills/i.test(body)

      skills.push({
        id: `${group}/${entry.name}`,
        name: typeof frontmatter.name === 'string' ? frontmatter.name : entry.name,
        dirName: entry.name,
        group,
        sourceKind: 'bundled',
        description: typeof frontmatter.description === 'string' ? frontmatter.description : '',
        frontmatter,
        raw,
        body,
        file: toRel(repoRoot, skillFile),
        dir: toRel(repoRoot, skillDir),
        bytes,
        lines,
        tokens: estimateTokens(raw),
        supportFiles,
        signals: {
          isBilingual,
          hasLegacyAuditSection,
          hasUpstreamCitingSection,
          allowedTools: Array.isArray(frontmatter['allowed-tools'])
            ? frontmatter['allowed-tools']
            : typeof frontmatter['allowed-tools'] === 'string'
              ? frontmatter['allowed-tools'].split(/\s+/).filter(Boolean)
              : [],
        },
        mountedBy: [],
      })
    }
  }

  return { groups: groupDirs, skills }
}

function collectPackageSrcTsFiles(repoRoot) {
  const packagesDir = join(repoRoot, 'packages')
  const files = []
  if (!existsSync(packagesDir)) return files

  for (const groupEntry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!groupEntry.isDirectory()) continue
    const groupPath = join(packagesDir, groupEntry.name)
    for (const pkgEntry of readdirSync(groupPath, { withFileTypes: true })) {
      if (!pkgEntry.isDirectory()) continue
      const srcDir = join(groupPath, pkgEntry.name, 'src')
      if (!existsSync(srcDir)) continue
      const walk = dir => {
        for (const e of readdirSync(dir, { withFileTypes: true })) {
          const full = join(dir, e.name)
          if (e.isDirectory()) walk(full)
          else if (e.isFile() && /\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts')) files.push(full)
        }
      }
      walk(srcDir)
    }
  }
  return files.sort()
}

function resolveImportedConst(fromFile, spec, exportName, cache) {
  if (!spec.startsWith('.')) return undefined
  const target = resolve(dirname(fromFile), spec)
  if (!existsSync(target)) return undefined
  const { sf } = cache.source(target)
  const { table } = cache.constTable(target)
  const val = table.get(exportName)
  if (val === undefined) return undefined
  const decl = findExportedConst(sf, exportName)
  return {
    value: val,
    file: target,
    span: decl ? lineSpan(sf, decl) : { startLine: 1, endLine: 1 },
  }
}

function scanSpecialistDomains(repoRoot, srcFiles, cache) {
  const domains = []
  const runtimeSkillsMap = new Map()

  for (const filePath of srcFiles) {
    const raw = cache.text(filePath)
    if (!raw.includes('registerSpecialistDomain')) continue

    const { sf } = cache.source(filePath)
    // Gather relative imports for resolving imported constants (e.g., MATH_DOMAIN_SKILLS)
    const importMap = new Map()
    for (const stmt of sf.statements) {
      if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier) && stmt.importClause?.namedBindings) {
        if (ts.isNamedImports(stmt.importClause.namedBindings)) {
          for (const el of stmt.importClause.namedBindings.elements) {
            const localName = el.name.text
            const importedName = el.propertyName?.text ?? localName
            importMap.set(localName, { spec: stmt.moduleSpecifier.text, importedName })
          }
        }
      }
    }

    const external = new Map()
    const importedMeta = new Map()
    for (const [localName, info] of importMap) {
      const resolved = resolveImportedConst(filePath, info.spec, info.importedName, cache)
      if (resolved) {
        external.set(localName, resolved.value)
        importedMeta.set(localName, resolved)
      }
    }

    const { evalExpr } = buildConstTable(sf, external)

    const visit = node => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'registerSpecialistDomain' &&
        node.arguments.length >= 1 &&
        ts.isObjectLiteralExpression(node.arguments[0])
      ) {
        const arg = node.arguments[0]
        const obj = {}
        let promptSpan = lineSpan(sf, arg)
        let skillsSourceFile = toRel(repoRoot, filePath)
        let skillsSourceSpan = lineSpan(sf, arg)

        for (const prop of arg.properties) {
          if (!ts.isPropertyAssignment(prop)) continue
          const key = ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) ? prop.name.text : undefined
          if (!key) continue
          if (key === 'promptSection') {
            promptSpan = lineSpan(sf, prop)
            obj.promptSection = evalExpr(prop.initializer)
          } else if (key === 'presetId' || key === 'extendsPreset' || key === 'nodeKind') {
            obj[key] = evalExpr(prop.initializer)
          } else if (key === 'delegatablePresets') {
            obj[key] = evalExpr(prop.initializer)
          } else if (key === 'skills') {
            obj.skills = evalExpr(prop.initializer)
            if (ts.isIdentifier(prop.initializer) && importedMeta.has(prop.initializer.text)) {
              const meta = importedMeta.get(prop.initializer.text)
              skillsSourceFile = toRel(repoRoot, meta.file)
              skillsSourceSpan = meta.span
            }
          }
        }

        if (typeof obj.presetId === 'string') {
          const promptText = typeof obj.promptSection === 'string' ? obj.promptSection : ''
          const domainSkills = Array.isArray(obj.skills)
            ? obj.skills.filter(s => s && typeof s === 'object' && typeof s.name === 'string' && typeof s.content === 'string')
            : []

          for (const sk of domainSkills) {
            const id = `runtime:${sk.name}`
            if (!runtimeSkillsMap.has(id)) {
              const rawContent = `---\nname: ${sk.name}\ndescription: ${sk.description ?? ''}\nsource: runtime (${skillsSourceFile})\n---\n\n${sk.content}`
              runtimeSkillsMap.set(id, {
                id,
                name: sk.name,
                dirName: sk.name,
                group: 'runtime:math',
                sourceKind: 'runtime',
                description: sk.description ?? '',
                frontmatter: { name: sk.name, description: sk.description ?? '', virtualPath: sk.path ?? '' },
                raw: rawContent,
                body: sk.content,
                file: skillsSourceFile,
                startLine: skillsSourceSpan.startLine,
                endLine: skillsSourceSpan.endLine,
                dir: dirname(skillsSourceFile),
                bytes: Buffer.byteLength(sk.content, 'utf8'),
                lines: sk.content.split(/\r?\n/).length,
                tokens: estimateTokens(sk.content),
                supportFiles: [],
                signals: { isBilingual: false, hasLegacyAuditSection: false, hasUpstreamCitingSection: false, allowedTools: [] },
                mountedBy: [],
              })
            }
          }

          domains.push({
            presetId: obj.presetId,
            targetPresetId: typeof obj.extendsPreset === 'string' ? obj.extendsPreset : obj.presetId,
            extendsPreset: typeof obj.extendsPreset === 'string' ? obj.extendsPreset : null,
            nodeKind: typeof obj.nodeKind === 'string' ? obj.nodeKind : null,
            delegatablePresets: Array.isArray(obj.delegatablePresets) ? obj.delegatablePresets : [],
            promptSection: promptText,
            promptTokens: estimateTokens(promptText),
            runtimeSkillNames: domainSkills.map(s => s.name),
            file: toRel(repoRoot, filePath),
            ...promptSpan,
          })
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
  }

  return { domains, runtimeSkills: [...runtimeSkillsMap.values()] }
}

function scanContextPipeline(repoRoot, srcFiles, cache) {
  const layers = []
  let tones = []
  let presetCapabilities = {}

  // 1. Parse decorate.ts for built-in systemPrompt sections/contexts + tones + PRESET_CAPABILITIES
  const decoratePath = join(repoRoot, 'packages/core/agents/src/decorate.ts')
  if (existsSync(decoratePath)) {
    const { text, sf } = cache.source(decoratePath)
    const { evalExpr, table } = buildConstTable(sf)
    tones = table.get('tones') ?? []
    presetCapabilities = table.get('PRESET_CAPABILITIES') ?? {}

    const visit = node => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        (node.expression.name.text === 'section' || node.expression.name.text === 'context') &&
        node.expression.expression.getText(sf).endsWith('systemPrompt') &&
        node.arguments.length >= 1 &&
        ts.isObjectLiteralExpression(node.arguments[0])
      ) {
        const arg = node.arguments[0]
        let name = ''
        let order = 0
        for (const prop of arg.properties) {
          if (!ts.isPropertyAssignment(prop)) continue
          const key = ts.isIdentifier(prop.name) ? prop.name.text : undefined
          if (key === 'name') name = evalExpr(prop.initializer) ?? prop.initializer.getText(sf)
          if (key === 'order') order = Number(evalExpr(prop.initializer) ?? 0)
        }
        // Skip dynamic contributor wrapper loop and error fallback
        if (name && !String(name).includes('contributor.id') && name !== 'werden:unavailable') {
          const span = lineSpan(sf, node)
          layers.push({
            id: String(name),
            label: String(name),
            order,
            kind: node.expression.name.text === 'context' ? 'dynamic-context' : 'system-section',
            sourceType: 'decorate',
            budget: null,
            file: toRel(repoRoot, decoratePath),
            ...span,
            codeSnippet: text.split(/\r?\n/).slice(span.startLine - 1, span.endLine).join('\n'),
          })
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
  }

  // 2. Scan all files that define a ContextContributor object ({ id, order, label, isEnabled, render, tools })
  const seenContributors = new Set()
  for (const filePath of srcFiles) {
    const raw = cache.text(filePath)
    if (!raw.includes('ContextContributor') && !raw.includes('registerContextContributor')) continue
    const { sf } = cache.source(filePath)
    const allLines = raw.split(/\r?\n/)
    const { evalExpr, table } = buildConstTable(sf)

    const budgetConst = [...table.entries()].find(([k, v]) => /BUDGET/i.test(k) && typeof v === 'number')

    const visit = node => {
      if (ts.isObjectLiteralExpression(node)) {
        const propNames = new Set()
        let id, order, label
        for (const prop of node.properties) {
          const key = ts.isPropertyAssignment(prop) || ts.isMethodDeclaration(prop) || ts.isShorthandPropertyAssignment(prop)
            ? (ts.isIdentifier(prop.name) ? prop.name.text : undefined)
            : undefined
          if (!key) continue
          propNames.add(key)
          if (ts.isPropertyAssignment(prop)) {
            if (key === 'id') id = evalExpr(prop.initializer)
            if (key === 'order') order = evalExpr(prop.initializer)
            if (key === 'label') label = evalExpr(prop.initializer)
          }
        }
        if (
          typeof id === 'string' &&
          typeof order === 'number' &&
          typeof label === 'string' &&
          propNames.has('isEnabled') &&
          propNames.has('render') &&
          propNames.has('tools') &&
          !seenContributors.has(id)
        ) {
          seenContributors.add(id)
          const span = lineSpan(sf, node)
          // Grab the enclosing function or nearby render function snippet for inspection
          let snippetStart = Math.max(1, span.startLine - 2)
          let snippetEnd = Math.min(allLines.length, span.endLine + 2)
          // Include preceding render helper if short enough
          layers.push({
            id: `werden:contrib:${id}`,
            contributorId: id,
            label,
            order,
            kind: 'context-contributor',
            sourceType: 'contributor',
            budget: budgetConst ? `${budgetConst[1]} tokens (${budgetConst[0]})` : id === 'continuity' ? '1200 chars' : null,
            file: toRel(repoRoot, filePath),
            ...span,
            codeSnippet: allLines.slice(snippetStart - 1, snippetEnd).join('\n'),
          })
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
  }

  layers.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
  return { layers, tones, presetCapabilities }
}

function computeDiagnostics({ presets, skills, domains, personas }) {
  const diagnostics = []

  // 1. Check drift between cordis.patch.yml and personas.ts
  for (const p of presets) {
    const canonical = personas.assembleCanonical(p.id)
    if (canonical && p.patchPersona && canonical.trim() !== p.patchPersona.trim()) {
      diagnostics.push({
        id: `drift-${p.id}`,
        severity: 'error',
        category: 'sync-drift',
        title: `cordis.patch.yml 与 personas.ts 存在漂移：${p.id}`,
        detail: `需要重新运行 node packages/bundle/science/generate-patch.ts 以同步静态 persona。`,
        targetType: 'agent',
        targetId: p.id,
      })
    }
  }

  // 2. Check referee fs write inconsistency
  for (const p of presets) {
    if (p.id.endsWith('-referee') && p.fsConfig && (p.fsConfig.write === true || p.fsConfig.edit === true)) {
      diagnostics.push({
        id: `referee-fs-write-${p.id}`,
        severity: 'warn',
        category: 'permission-mismatch',
        title: `只读评委 ${p.id} 在 cordis.patch.yml 中开启了 tool-fs 写权限`,
        detail: `fsConfig 为 write=${p.fsConfig.write}, edit=${p.fsConfig.edit}（建议在 generate-patch.ts 将其纳入 reviewer 只读集合，与 ideation-referee / audit-referee 对齐）。`,
        targetType: 'agent',
        targetId: p.id,
      })
    }
  }

  // 3. Check shared-group oversized skill blast radius
  for (const sk of skills) {
    if (sk.group === 'shared' && sk.bytes > 8000 && sk.mountedBy.length >= 6) {
      diagnostics.push({
        id: `shared-bloat-${sk.name}`,
        severity: 'warn',
        category: 'skill-scoping',
        title: `大体积技能 ${sk.name} (${(sk.bytes / 1024).toFixed(1)} KB) 位于 shared 组`,
        detail: `当前暴露给了 ${sk.mountedBy.length} 个分身（含无关角色）：${sk.mountedBy.join('、')}。建议移回专属领域组。`,
        targetType: 'skill',
        targetId: sk.id,
      })
    }
  }

  // 4. Check skill bloat, bilingual, legacy sections, ghost allowed-tools
  const KNOWN_HOST_TOOLS = new Set(['Read', 'Write', 'Edit', 'Bash', 'glob', 'grep', 'webfetch'])
  for (const sk of skills) {
    if (sk.bytes > 5000) {
      diagnostics.push({
        id: `large-skill-${sk.name}`,
        severity: 'info',
        category: 'skill-size',
        title: `高体量 Skill：${sk.id} (${(sk.bytes / 1024).toFixed(1)} KB / ~${sk.tokens} tokens)`,
        detail: sk.signals.isBilingual
          ? `检测到中英双头正文，可考虑精简英文上游冗余章节。`
          : `体积显著高于平均水平，建议检查是否应将细节下沉至 references/。`,
        targetType: 'skill',
        targetId: sk.id,
      })
    }
    if (sk.signals.hasLegacyAuditSection) {
      diagnostics.push({
        id: `legacy-section-${sk.name}`,
        severity: 'warn',
        category: 'skill-hygiene',
        title: `${sk.id} 末尾残留内部合规段「可再分发方法章节」`,
        detail: `该段落面向仓库合规审计而非模型执行，并复述了前文要点，建议移出 SKILL.md 正文。`,
        targetType: 'skill',
        targetId: sk.id,
      })
    }
    if (sk.signals.hasUpstreamCitingSection) {
      diagnostics.push({
        id: `upstream-citing-${sk.name}`,
        severity: 'warn',
        category: 'skill-hygiene',
        title: `${sk.id} 残留上游「Citing Scientific Agent Skills」引文要求`,
        detail: `正文末尾要求每次生成论文时引用 K-Dense arXiv:2609.00065，属于上游残留指令。`,
        targetType: 'skill',
        targetId: sk.id,
      })
    }
    const ghostTools = sk.signals.allowedTools.filter(t => !KNOWN_HOST_TOOLS.has(t) && !t.startsWith('werden_'))
    if (ghostTools.length > 0) {
      diagnostics.push({
        id: `ghost-tools-${sk.name}`,
        severity: 'warn',
        category: 'skill-hygiene',
        title: `${sk.id} 的 frontmatter 残留未知/上游 allowed-tools`,
        detail: `包含非 Werden 工具名：${ghostTools.join(', ')}。`,
        targetType: 'skill',
        targetId: sk.id,
      })
    }
  }

  // 5. Check cross-skill or script references in Persona / Skill that aren't mounted on the Preset
  const skillNameSet = new Set(skills.map(s => s.name))
  for (const p of presets) {
    const mountedNames = new Set(p.mountedSkillIds.map(id => skills.find(s => s.id === id)?.name).filter(Boolean))
    // Check if persona mentions validate_bib.py without citations skill
    if (p.patchPersona.includes('validate_bib.py') && !mountedNames.has('citations')) {
      diagnostics.push({
        id: `missing-citations-${p.id}`,
        severity: 'error',
        category: 'missing-mount',
        title: `${p.id} 的提示词引用了 validate_bib.py，但未挂载 citations 技能`,
        detail: `validate_bib.py 归属 literature/citations，而 ${p.id} 当前仅挂载组 [${p.skillsConfig?.groups.join(', ') ?? ''}]。`,
        targetType: 'agent',
        targetId: p.id,
      })
    }
    // Check if any mounted skill explicitly mentions another bundled skill name that this preset doesn't have
    for (const skId of p.mountedSkillIds) {
      const sk = skills.find(s => s.id === skId)
      if (!sk) continue
      const missingRefs = []
      for (const otherName of skillNameSet) {
        if (otherName === sk.name || mountedNames.has(otherName)) continue
        const re = new RegExp(`(?:\`|\\*\\*)${otherName}(?:\`|\\*\\*)`, 'g')
        if (re.test(sk.body)) missingRefs.push(otherName)
      }
      if (missingRefs.length > 0) {
        diagnostics.push({
          id: `cross-ref-${p.id}-${sk.name}`,
          severity: 'info',
          category: 'cross-reference',
          title: `${p.id} 挂载的 ${sk.name} 引用了本分身不可见的技能`,
          detail: `正文中反引号/加粗提及了 ${missingRefs.join('、')}，但这些技能不在 ${p.id} 的可见集合中。`,
          targetType: 'skill',
          targetId: sk.id,
        })
      }
    }
  }

  // 6. Check presets without SpecialistDomain
  const domainTargets = new Set(domains.map(d => d.targetPresetId))
  for (const p of presets) {
    if (p.id !== 'werden-supervisor' && p.id !== 'werden-topic-intake' && !domainTargets.has(p.id)) {
      diagnostics.push({
        id: `no-domain-${p.id}`,
        severity: 'info',
        category: 'architecture',
        title: `${p.id}（${p.name}）尚未注册专属 SpecialistDomain`,
        detail: `当前无 werden:domain-tools (order 3200) 注入，仅依赖通用工具、Office Skill 与 Bundled Skills 运行。`,
        targetType: 'agent',
        targetId: p.id,
      })
    }
  }

  return diagnostics
}

export function collectWorkspaceContext(repoRoot = DEFAULT_REPO_ROOT) {
  const root = resolve(repoRoot)
  const startedAt = Date.now()

  const cache = createReadCache()
  const contractsMeta = parseContractsMeta(root, cache)
  const personas = parsePersonas(root, contractsMeta, cache)
  const roleTools = parseRoleTools(root, cache)
  const agentSpecDefaults = parseAgentSpecDefaults(root, cache)
  const patchData = parsePatchYaml(root)
  const bundled = scanBundledSkills(root)
  const srcFiles = collectPackageSrcTsFiles(root)
  const { domains, runtimeSkills } = scanSpecialistDomains(root, srcFiles, cache)
  const pipeline = scanContextPipeline(root, srcFiles, cache)

  const allSkills = [...bundled.skills, ...runtimeSkills]
  const allGroups = [...bundled.groups, ...(runtimeSkills.length ? ['runtime:math'] : [])]

  // Build rich preset records by joining patch + personas + contracts + domains + skills
  const presets = patchData.presets.map(p => {
    const summary = contractsMeta.roleSummaries[p.id] ?? { produces: [], standalone: true, coordinates: false }
    const parents = contractsMeta.subagentParents[p.id] ?? null
    const roleMeta = agentSpecDefaults.templates[p.id] ?? null
    const boundDomains = domains.filter(d => d.targetPresetId === p.id)

    // Determine mounted bundled skills
    const mountedSkillIds = []
    if (p.skillsConfig) {
      const groupSet = new Set(p.skillsConfig.groups)
      const allowSet = p.skillsConfig.skills ? new Set(p.skillsConfig.skills) : null
      for (const sk of bundled.skills) {
        if (!groupSet.has(sk.group)) continue
        if (allowSet && !allowSet.has(sk.name)) continue
        mountedSkillIds.push(sk.id)
        if (!sk.mountedBy.includes(p.id)) sk.mountedBy.push(p.id)
      }
    }
    // Add runtime domain skills
    for (const d of boundDomains) {
      for (const rName of d.runtimeSkillNames) {
        const rSkill = runtimeSkills.find(s => s.name === rName)
        if (rSkill && !mountedSkillIds.includes(rSkill.id)) {
          mountedSkillIds.push(rSkill.id)
          if (!rSkill.mountedBy.includes(p.id)) rSkill.mountedBy.push(p.id)
        }
      }
    }

    const tier =
      p.id === contractsMeta.intakePreset
        ? 'internal'
        : p.id === 'werden-supervisor'
          ? 'L0'
          : parents
            ? 'L2'
            : 'L1'

    const roleSegment = personas.roles[p.id] ?? null
    const canonicalPersona = personas.assembleCanonical(p.id)
    const domainPromptCombined = boundDomains.map(d => d.promptSection).filter(Boolean).join('\n\n')
    const catalogDescriptionText = mountedSkillIds
      .map(id => {
        const s = allSkills.find(item => item.id === id)
        return s ? `${s.name}: ${s.description}` : ''
      })
      .join('\n')

    return {
      ...p,
      tier,
      parents,
      roleDescription: Array.isArray(roleMeta) ? roleMeta[1] : '',
      capabilities: pipeline.presetCapabilities[p.id] ?? '',
      summary,
      canonicalPersona,
      roleSegment,
      hasTeamEthos: p.id !== contractsMeta.intakePreset,
      hasObjectMilestones: p.id !== contractsMeta.intakePreset && p.id !== 'werden-supervisor',
      domains: boundDomains,
      mountedSkillIds,
      stats: {
        personaChars: p.patchPersona.length,
        personaTokens: estimateTokens(p.patchPersona),
        domainPromptChars: domainPromptCombined.length,
        domainPromptTokens: estimateTokens(domainPromptCombined),
        skillCatalogTokens: estimateTokens(catalogDescriptionText),
        mountedSkillsTotalTokens: mountedSkillIds.reduce((acc, id) => acc + (allSkills.find(s => s.id === id)?.tokens ?? 0), 0),
        staticBaselineTokens: estimateTokens(p.patchPersona) + estimateTokens(domainPromptCombined) + estimateTokens(catalogDescriptionText),
      },
    }
  })

  const diagnostics = computeDiagnostics({ presets, skills: allSkills, domains, personas })

  return {
    generatedAt: new Date().toISOString(),
    collectMs: Date.now() - startedAt,
    repoRoot: root.replaceAll('\\', '/'),
    counts: {
      presets: presets.length,
      bundledSkills: bundled.skills.length,
      runtimeSkills: runtimeSkills.length,
      totalSkills: allSkills.length,
      domains: domains.length,
      pipelineLayers: pipeline.layers.length,
      diagnostics: diagnostics.length,
      diagnosticsErrors: diagnostics.filter(d => d.severity === 'error').length,
      diagnosticsWarns: diagnostics.filter(d => d.severity === 'warn').length,
    },
    sharedPrompts: {
      teamEthos: personas.teamEthos,
      objectMilestones: personas.objectMilestones,
      tones: pipeline.tones,
    },
    contractsMeta,
    roleTools,
    presets,
    skillGroups: allGroups,
    skills: allSkills,
    domains,
    pipelineLayers: pipeline.layers,
    diagnostics,
  }
}

/** Safe read of any text file strictly inside repoRoot for the source-drawer API. */
export function readRepoTextFile(repoRoot, relPath) {
  const root = realpathSync(resolve(repoRoot))
  const clean = String(relPath ?? '').replaceAll('\\', '/').replace(/^\/+/, '')
  if (!clean || clean.split('/').some(seg => seg === '..' || seg === '.')) {
    throw new Error('Invalid relative path')
  }
  const target = realpathSync(resolve(root, clean))
  if (target !== root && !target.startsWith(root + sep)) {
    throw new Error('Path escapes repository root')
  }
  const stat = lstatSync(target)
  if (!stat.isFile() || stat.size > 512 * 1024) {
    throw new Error('File too large or not a regular file')
  }
  return {
    path: toRel(root, target),
    size: stat.size,
    content: readFileSync(target, 'utf8'),
  }
}
