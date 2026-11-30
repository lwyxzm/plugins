// Distributes the custom pstack harness across Antigravity (native plugin + symlinks),
// Claude Code (host bundle + marker stubs), and Codex (host bundle + marker stubs + openai.yaml policy).
import { createHash, randomBytes } from 'node:crypto'
import {
  cpSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const PAYLOAD = join(dirname(fileURLToPath(import.meta.url)), 'payload')
const MARKER = '.pstack-harness.json'
const INCOMPLETE_MARKER = '.incomplete'
const CODEX_POLICY = join('agents', 'openai.yaml')
const CODEX_POLICY_TEXT = 'policy:\n  allow_implicit_invocation: false\n'

export function harnessHome(home = homedir()) {
  return join(resolve(home), '.pstack-harness')
}

export function antigravityPluginDir(home = homedir()) {
  return join(resolve(home), '.gemini', 'config', 'plugins', 'pstack')
}

export function orcaModelsPath(home = homedir()) {
  const xdg = process.env.XDG_CONFIG_HOME
  if (xdg && resolve(home) === resolve(homedir())) {
    return join(xdg, 'pstack', 'orca-models.md')
  }
  return join(resolve(home), '.config', 'pstack', 'orca-models.md')
}

export function agentTargets(home = homedir()) {
  const resolved = resolve(home)
  const store = harnessHome(resolved)
  return [
    {
      agent: 'antigravity',
      mode: 'native-plugin',
      agentHome: join(resolved, '.gemini'),
      pluginDir: antigravityPluginDir(resolved),
      skillsDir: join(resolved, '.gemini', 'config', 'skills'),
    },
    {
      agent: 'claude',
      mode: 'stub',
      hostKey: 'claude-code',
      adapterRel: 'docs/harness/claude-code.md',
      agentHome: join(resolved, '.claude'),
      bundleDir: join(store, 'claude-code'),
      skillsDir: join(resolved, '.claude', 'skills'),
      codexPolicy: false,
    },
    {
      agent: 'codex',
      mode: 'stub',
      hostKey: 'codex',
      adapterRel: 'docs/harness/codex.md',
      agentHome: join(resolved, '.codex'),
      bundleDir: join(store, 'codex'),
      skillsDir: join(resolved, '.agents', 'skills'),
      codexPolicy: true,
    },
  ]
}

const forward = (p) => p.split('\\').join('/')
const cleanVersion = (v) => (typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim() : '')
const sha256Text = (text) => createHash('sha256').update(text, 'utf8').digest('hex')
const uniqueSuffix = () => `${process.pid}-${randomBytes(4).toString('hex')}`

function entryKind(path) {
  try {
    const st = lstatSync(path)
    return st.isSymbolicLink() ? 'link' : st.isDirectory() ? 'dir' : 'file'
  } catch {
    return 'none'
  }
}

function isFolder(path) {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function isFile(path) {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

function isOwnedDir(dir) {
  return entryKind(dir) === 'dir' && entryKind(join(dir, MARKER)) === 'file'
}

function readMarker(dir) {
  if (!isOwnedDir(dir)) return null
  try {
    return JSON.parse(readFileSync(join(dir, MARKER), 'utf8'))
  } catch {
    return null
  }
}

function atomicWriteFile(filePath, content) {
  const tmp = join(dirname(filePath), `.tmp-${uniqueSuffix()}`)
  writeFileSync(tmp, content, 'utf8')
  try {
    renameSync(tmp, filePath)
  } catch (error) {
    rmSync(tmp, { force: true })
    throw error
  }
}

function removeIfEmpty(dir) {
  try {
    if (entryKind(dir) === 'dir' && readdirSync(dir).length === 0) rmdirSync(dir)
  } catch {
    // Directory is in use or not empty; leave it intact.
  }
}

function pointsInside(baseDir, linkPath) {
  const target = resolve(dirname(linkPath), readlinkSync(linkPath))
  return target === baseDir || target.startsWith(`${baseDir}${sep}`)
}

function findAgentsPath(dir) {
  if (entryKind(dir) !== 'dir') return null
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (name === 'agents') return full
    if (entryKind(full) === 'dir') {
      const nested = findAgentsPath(full)
      if (nested) return nested
    }
  }
  return null
}

function isAdoptableRulesOnlyAgyDir(pluginDir) {
  if (entryKind(pluginDir) !== 'dir') return false
  const top = readdirSync(pluginDir)
  if (top.length !== 1 || top[0] !== 'rules') return false
  const rulesDir = join(pluginDir, 'rules')
  if (entryKind(rulesDir) !== 'dir') return false
  const ruleEntries = readdirSync(rulesDir)
  return ruleEntries.length === 1 && ruleEntries[0] === 'AGENTS.md' && entryKind(join(rulesDir, 'AGENTS.md')) === 'file'
}

function isAdoptableLegacyAgyPlugin(pluginDir, manifest) {
  if (isAdoptableRulesOnlyAgyDir(pluginDir)) return true
  if (entryKind(pluginDir) !== 'dir') return false
  if (entryKind(join(pluginDir, 'plugin.json')) !== 'file') return false
  if (entryKind(join(pluginDir, 'docs', 'harness', 'antigravity.md')) !== 'file') return false
  try {
    const meta = JSON.parse(readFileSync(join(pluginDir, 'plugin.json'), 'utf8'))
    if (meta?.name !== 'pstack') return false
  } catch {
    return false
  }
  const skillsDir = join(pluginDir, 'skills')
  if (entryKind(skillsDir) === 'dir') {
    const known = new Set(manifest.antigravitySkills)
    for (const name of readdirSync(skillsDir)) {
      if (!known.has(name)) return false
    }
  }
  return true
}

function readPreservedAgyRules(pluginDir, incomingDefaultRules) {
  const rulesPath = join(pluginDir, 'rules', 'AGENTS.md')
  if (entryKind(rulesPath) !== 'file') return null
  let current
  try {
    current = readFileSync(rulesPath, 'utf8')
  } catch {
    return null
  }
  if (current.includes('# user-configured: true')) return current
  const marker = readMarker(pluginDir)
  if (marker?.defaultRulesSha256) {
    return sha256Text(current) !== marker.defaultRulesSha256 ? current : null
  }
  // Legacy unmarked adoption fallback: preserve if it differs from incoming default.
  return incomingDefaultRules && current !== incomingDefaultRules ? current : null
}

function copyTreeContents(srcDir, dstDir, { excludeTop = new Set(), renameSkills = null } = {}) {
  if (!isFolder(srcDir)) return
  mkdirSync(dstDir, { recursive: true })
  for (const name of readdirSync(srcDir)) {
    if (excludeTop.has(name)) continue
    const src = join(srcDir, name)
    if (name === 'skills' && renameSkills && isFolder(src)) {
      const dstSkills = join(dstDir, 'skills')
      mkdirSync(dstSkills, { recursive: true })
      for (const skillName of readdirSync(src)) {
        const mapped = renameSkills.get(skillName) ?? skillName
        cpSync(join(src, skillName), join(dstSkills, mapped), { recursive: true, force: true })
      }
      continue
    }
    cpSync(src, join(dstDir, name), { recursive: true, force: true })
  }
}

function swapStagedDir(stageDir, targetDir) {
  const parent = dirname(targetDir)
  mkdirSync(parent, { recursive: true })
  const existed = entryKind(targetDir) !== 'none'
  const backupDir = join(parent, `.backup-${uniqueSuffix()}`)
  if (existed) {
    renameSync(targetDir, backupDir)
  }
  try {
    renameSync(stageDir, targetDir)
  } catch (error) {
    if (existed && entryKind(backupDir) !== 'none' && entryKind(targetDir) === 'none') {
      try {
        renameSync(backupDir, targetDir)
      } catch {
        // Best-effort rollback.
      }
    }
    throw error
  }
  if (existed) {
    rmSync(backupDir, { recursive: true, force: true })
  }
}

function loadValidatedPayload(payload) {
  const versionPath = join(payload, 'VERSION')
  const manifestPath = join(payload, 'manifest.json')
  const agyRulesPath = join(payload, 'hosts', 'antigravity', 'rules', 'AGENTS.md')
  if (!isFile(versionPath)) throw new Error(`Missing payload VERSION: ${versionPath}`)
  if (!isFile(manifestPath)) throw new Error(`Missing payload manifest: ${manifestPath}`)
  if (!isFile(agyRulesPath)) throw new Error(`Missing Antigravity default rules: ${agyRulesPath}`)

  const version = cleanVersion(readFileSync(versionPath, 'utf8'))
  if (!version) throw new Error('Payload VERSION is empty')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  if (!Array.isArray(manifest?.skills) || !Array.isArray(manifest?.antigravitySkills)) {
    throw new Error('Payload manifest.json is missing skills arrays')
  }
  const defaultAgyRules = readFileSync(agyRulesPath, 'utf8')
  const defaultRulesSha256 = sha256Text(defaultAgyRules)

  const hasSkillIn = (hostKey, skill, mappedName = skill) =>
    isFile(join(payload, 'hosts', hostKey, 'skills', mappedName, 'SKILL.md')) ||
    isFile(join(payload, 'common', 'skills', skill, 'SKILL.md'))

  for (const skill of manifest.skills) {
    if (!hasSkillIn('claude-code', skill)) throw new Error(`Payload missing Claude Code SKILL.md for ${skill}`)
    if (!hasSkillIn('codex', skill)) throw new Error(`Payload missing Codex SKILL.md for ${skill}`)
  }
  for (const skill of manifest.antigravitySkills) {
    const commonName = skill === 'pstack-swarm' ? 'swarm' : skill
    if (!hasSkillIn('antigravity', commonName, skill)) {
      throw new Error(`Payload missing Antigravity SKILL.md for ${skill}`)
    }
  }
  return { version, manifest, defaultAgyRules, defaultRulesSha256 }
}

function renderStub({ skill, sourceText, bundleDir, adapterRel }) {
  const frontmatter = sourceText.match(/^---\r?\n[\s\S]*?\r?\n---/)?.[0]
  if (!frontmatter) throw new Error(`skills/${skill}/SKILL.md has no frontmatter`)
  const root = forward(bundleDir)
  return `${frontmatter.replace(/\r\n/g, '\n')}

# ${skill}

This is a stub managed by \`pstack-harness\`. Full files are installed at \`${root}\`.

1. Read \`${root}/${adapterRel}\` once per session. In an Orca-managed session, also read \`${root}/docs/harness/orca.md\`.
2. Read \`${root}/skills/${skill}/SKILL.md\` in full and follow it. Relative links in that file resolve from its own folder.
`
}

function hasSymlinkedStubTarget(dir) {
  const dirKind = entryKind(dir)
  if (dirKind === 'link' || (dirKind !== 'none' && dirKind !== 'dir')) return true
  if (dirKind === 'none') return false
  for (const rel of ['SKILL.md', MARKER]) {
    const kind = entryKind(join(dir, rel))
    if (kind !== 'none' && kind !== 'file') return true
  }
  const agentsDir = join(dir, 'agents')
  const agentsKind = entryKind(agentsDir)
  if (agentsKind === 'link' || (agentsKind !== 'none' && agentsKind !== 'dir')) return true
  if (agentsKind === 'dir') {
    const policyKind = entryKind(join(dir, CODEX_POLICY))
    if (policyKind !== 'none' && policyKind !== 'file') return true
  }
  return false
}

function removeStub(dir) {
  if (entryKind(dir) !== 'dir') return
  for (const rel of ['SKILL.md', MARKER]) {
    const p = join(dir, rel)
    if (entryKind(p) === 'file') unlinkSync(p)
  }
  const agentsDir = join(dir, 'agents')
  if (entryKind(agentsDir) === 'dir') {
    const policyPath = join(dir, CODEX_POLICY)
    if (entryKind(policyPath) === 'file') unlinkSync(policyPath)
    removeIfEmpty(agentsDir)
  }
  removeIfEmpty(dir)
}

function installAntigravity({ target, payload, info, dryRun }) {
  const { agentHome, pluginDir, skillsDir } = target
  const { version, manifest, defaultAgyRules, defaultRulesSha256 } = info
  if (!isFolder(agentHome)) {
    return { agent: 'antigravity', root: pluginDir, skillsDir, status: 'not-installed', placed: 0, skipped: [] }
  }
  if (entryKind(skillsDir) !== 'none' && !isFolder(skillsDir)) {
    return { agent: 'antigravity', root: pluginDir, skillsDir, status: 'blocked', reason: `${skillsDir} is not a folder`, placed: 0, skipped: [] }
  }

  const pluginKind = entryKind(pluginDir)
  if (pluginKind !== 'none' && !isOwnedDir(pluginDir) && !isAdoptableLegacyAgyPlugin(pluginDir, manifest)) {
    return {
      agent: 'antigravity',
      root: pluginDir,
      skillsDir,
      status: 'blocked',
      reason: `${pluginDir} is not managed by pstack-harness`,
      placed: 0,
      skipped: [],
    }
  }

  const hostDir = join(payload, 'hosts', 'antigravity')
  const commonDir = join(payload, 'common')
  const preservedRules = readPreservedAgyRules(pluginDir, defaultAgyRules)
  const desiredSkills = manifest.antigravitySkills

  if (!dryRun) {
    mkdirSync(dirname(pluginDir), { recursive: true })
    const stageDir = join(dirname(pluginDir), `.pstack-stage-${uniqueSuffix()}`)
    try {
      mkdirSync(stageDir, { recursive: true })
      // Never copy payload/common/agents into Antigravity (4x custom-agent quota invariant).
      copyTreeContents(commonDir, stageDir, {
        excludeTop: new Set(['agents']),
        renameSkills: new Map([['swarm', 'pstack-swarm']]),
      })
      copyTreeContents(hostDir, stageDir)
      const forbidden = findAgentsPath(stageDir)
      if (forbidden) throw new Error(`Refusing Antigravity install with forbidden agents/ path: ${forbidden}`)
      for (const skill of desiredSkills) {
        if (!isFile(join(stageDir, 'skills', skill, 'SKILL.md'))) {
          throw new Error(`Staged Antigravity plugin missing skills/${skill}/SKILL.md`)
        }
      }
      writeFileSync(join(stageDir, 'VERSION'), `${version}\n`, 'utf8')
      writeFileSync(
        join(stageDir, MARKER),
        `${JSON.stringify({ version, host: 'antigravity', defaultRulesSha256 })}\n`,
        'utf8',
      )
      if (preservedRules !== null) {
        mkdirSync(join(stageDir, 'rules'), { recursive: true })
        writeFileSync(join(stageDir, 'rules', 'AGENTS.md'), preservedRules, 'utf8')
      }
      swapStagedDir(stageDir, pluginDir)
    } catch (error) {
      rmSync(stageDir, { recursive: true, force: true })
      throw error
    }
  }

  const installedSkillsDir = resolve(join(pluginDir, 'skills'))
  const desired = new Set(desiredSkills)
  const skipped = []
  let placed = 0

  if (!dryRun) {
    mkdirSync(skillsDir, { recursive: true })
    for (const name of readdirSync(skillsDir)) {
      const entry = join(skillsDir, name)
      if (entryKind(entry) !== 'link') continue
      if (pointsInside(installedSkillsDir, entry) && !desired.has(name)) {
        unlinkSync(entry)
      }
    }
  }

  for (const skill of [...desired].sort()) {
    const dest = join(skillsDir, skill)
    const want = join(installedSkillsDir, skill)
    const kind = entryKind(dest)
    if (kind === 'none') {
      placed += 1
      if (!dryRun) symlinkSync(want, dest, 'dir')
    } else if (kind === 'link' && pointsInside(installedSkillsDir, dest)) {
      placed += 1
      if (!dryRun && readlinkSync(dest) !== want) {
        unlinkSync(dest)
        symlinkSync(want, dest, 'dir')
      }
    } else {
      skipped.push(skill)
    }
  }

  return {
    agent: 'antigravity',
    root: pluginDir,
    skillsDir,
    status: 'ok',
    placed,
    skipped,
    preservedRules: preservedRules !== null,
  }
}

function installStubHost({ target, payload, info, dryRun }) {
  const { agent, hostKey, adapterRel, agentHome, bundleDir, skillsDir, codexPolicy } = target
  const { version, manifest } = info
  if (!isFolder(agentHome)) {
    return { agent, root: skillsDir, status: 'not-installed', placed: 0, skipped: [] }
  }
  if (entryKind(skillsDir) !== 'none' && !isFolder(skillsDir)) {
    return { agent, root: skillsDir, status: 'blocked', reason: `${skillsDir} is not a folder`, placed: 0, skipped: [] }
  }
  if (entryKind(bundleDir) !== 'none' && !isOwnedDir(bundleDir)) {
    return {
      agent,
      root: bundleDir,
      status: 'blocked',
      reason: `${bundleDir} is not managed by pstack-harness`,
      placed: 0,
      skipped: [],
    }
  }

  const commonDir = join(payload, 'common')
  const hostDir = join(payload, 'hosts', hostKey)
  const skills = manifest.skills
  const manualSkills = new Set(manifest.disableModelInvocationSkills ?? [])

  if (!dryRun) {
    mkdirSync(dirname(bundleDir), { recursive: true })
    const stageDir = join(dirname(bundleDir), `.${hostKey}-stage-${uniqueSuffix()}`)
    try {
      mkdirSync(stageDir, { recursive: true })
      copyTreeContents(commonDir, stageDir, { excludeTop: new Set(['assets']) })
      copyTreeContents(hostDir, stageDir)
      for (const skill of skills) {
        if (!isFile(join(stageDir, 'skills', skill, 'SKILL.md'))) {
          throw new Error(`Staged ${hostKey} bundle missing skills/${skill}/SKILL.md`)
        }
      }
      writeFileSync(join(stageDir, 'VERSION'), `${version}\n`, 'utf8')
      writeFileSync(join(stageDir, MARKER), `${JSON.stringify({ version, host: hostKey })}\n`, 'utf8')
      swapStagedDir(stageDir, bundleDir)
    } catch (error) {
      rmSync(stageDir, { recursive: true, force: true })
      throw error
    }
  }

  if (!dryRun && isFolder(skillsDir)) {
    for (const name of readdirSync(skillsDir)) {
      const dir = join(skillsDir, name)
      if (!skills.includes(name) && isOwnedDir(dir)) removeStub(dir)
    }
  }

  const skipped = []
  let placed = 0
  for (const skill of skills) {
    const dir = join(skillsDir, skill)
    const kind = entryKind(dir)
    if ((kind !== 'none' && !isOwnedDir(dir)) || hasSymlinkedStubTarget(dir)) {
      skipped.push(skill)
      continue
    }
    placed += 1
    if (dryRun) continue
    mkdirSync(dir, { recursive: true })
    const sourcePath = join(bundleDir, 'skills', skill, 'SKILL.md')
    const sourceText = readFileSync(sourcePath, 'utf8')
    atomicWriteFile(join(dir, 'SKILL.md'), renderStub({ skill, sourceText, bundleDir, adapterRel }))
    atomicWriteFile(join(dir, MARKER), `${JSON.stringify({ version, host: hostKey })}\n`)
    if (codexPolicy && manualSkills.has(skill)) {
      const agentsDir = join(dir, 'agents')
      if (entryKind(agentsDir) === 'none') mkdirSync(agentsDir, { recursive: true })
      if (entryKind(agentsDir) === 'dir') {
        atomicWriteFile(join(dir, CODEX_POLICY), CODEX_POLICY_TEXT)
      }
    } else {
      const agentsDir = join(dir, 'agents')
      if (entryKind(agentsDir) === 'dir') {
        const policyPath = join(dir, CODEX_POLICY)
        if (entryKind(policyPath) === 'file') unlinkSync(policyPath)
        removeIfEmpty(agentsDir)
      }
    }
  }

  return { agent, root: skillsDir, bundleDir, status: 'ok', placed, skipped }
}

export function install({ home = homedir(), payload = PAYLOAD, dryRun = false } = {}) {
  home = resolve(home)
  const store = harnessHome(home)
  const info = loadValidatedPayload(payload)
  if (!dryRun) mkdirSync(store, { recursive: true })

  const agents = []
  for (const target of agentTargets(home)) {
    if (target.mode === 'native-plugin') {
      agents.push(installAntigravity({ target, payload, info, dryRun }))
    } else {
      agents.push(installStubHost({ target, payload, info, dryRun }))
    }
  }

  const incomplete = agents.some((a) => a.status === 'blocked')
  const anyInstalled = agents.some((a) => a.status === 'ok')
  if (!dryRun) {
    const incompletePath = join(store, INCOMPLETE_MARKER)
    if (!incomplete) {
      const pending = join(store, `VERSION.next-${uniqueSuffix()}`)
      writeFileSync(pending, `${info.version}\n`, 'utf8')
      renameSync(pending, join(store, 'VERSION'))
      rmSync(incompletePath, { force: true })
    } else if (anyInstalled) {
      atomicWriteFile(incompletePath, `${info.version}\n`)
    }
  }

  return { home: store, version: info.version, dryRun, incomplete, agents }
}

export function refreshInstalled({ home = homedir(), payload = PAYLOAD } = {}) {
  const store = harnessHome(home)
  const installed = join(store, 'VERSION')
  const incompletePath = join(store, INCOMPLETE_MARKER)
  if (entryKind(incompletePath) === 'file') {
    return install({ home, payload })
  }
  if (entryKind(installed) !== 'file') return null
  const current = cleanVersion(readFileSync(installed, 'utf8'))
  const next = cleanVersion(readFileSync(join(payload, 'VERSION'), 'utf8'))
  if (current === next) return null
  return install({ home, payload })
}

export function uninstall({ home = homedir(), payload = PAYLOAD, dryRun = false } = {}) {
  home = resolve(home)
  const store = harnessHome(home)
  const agents = []
  let keptAgyRules = false

  for (const target of agentTargets(home)) {
    if (target.mode === 'native-plugin') {
      const { pluginDir, skillsDir } = target
      const installedSkillsDir = resolve(join(pluginDir, 'skills'))
      let removed = 0
      if (isOwnedDir(pluginDir)) {
        if (isFolder(skillsDir)) {
          for (const name of readdirSync(skillsDir)) {
            const entry = join(skillsDir, name)
            if (entryKind(entry) === 'link' && pointsInside(installedSkillsDir, entry)) {
              removed += 1
              if (!dryRun) unlinkSync(entry)
            }
          }
          if (!dryRun) removeIfEmpty(skillsDir)
        }
        const defaultRulesPath = join(payload, 'hosts', 'antigravity', 'rules', 'AGENTS.md')
        const defaultRules = isFile(defaultRulesPath) ? readFileSync(defaultRulesPath, 'utf8') : ''
        const preservedRules = readPreservedAgyRules(pluginDir, defaultRules)
        if (preservedRules !== null) keptAgyRules = true
        if (!dryRun) {
          for (const name of readdirSync(pluginDir)) {
            if (name === 'rules' && preservedRules !== null) continue
            rmSync(join(pluginDir, name), { recursive: true, force: true })
          }
          removeIfEmpty(pluginDir)
        }
      }
      agents.push({ agent: 'antigravity', root: pluginDir, removed })
      continue
    }

    const { agent, agentHome, bundleDir, skillsDir } = target
    let removed = 0
    for (const name of isFolder(skillsDir) ? readdirSync(skillsDir) : []) {
      const dir = join(skillsDir, name)
      if (!isOwnedDir(dir)) continue
      removed += 1
      if (!dryRun) removeStub(dir)
    }
    if (!dryRun) {
      removeIfEmpty(skillsDir)
      if (dirname(skillsDir) !== agentHome) removeIfEmpty(dirname(skillsDir))
      if (isOwnedDir(bundleDir)) {
        rmSync(bundleDir, { recursive: true, force: true })
      }
    }
    agents.push({ agent, root: skillsDir, removed })
  }

  if (!dryRun && entryKind(store) === 'dir') {
    rmSync(join(store, 'VERSION'), { force: true })
    rmSync(join(store, INCOMPLETE_MARKER), { force: true })
    removeIfEmpty(store)
  }

  const keptModels = entryKind(orcaModelsPath(home)) !== 'none'
  return { home: store, dryRun, keptModels, keptAgyRules, agents }
}

export function status({ home = homedir() } = {}) {
  home = resolve(home)
  const store = harnessHome(home)
  const versionFile = join(store, 'VERSION')
  const version = entryKind(versionFile) === 'file' ? cleanVersion(readFileSync(versionFile, 'utf8')) : null
  const agents = agentTargets(home).map((target) => {
    if (target.mode === 'native-plugin') {
      const installedSkillsDir = resolve(join(target.pluginDir, 'skills'))
      const placed = isOwnedDir(target.pluginDir) && isFolder(target.skillsDir)
        ? readdirSync(target.skillsDir).filter((name) => {
            const p = join(target.skillsDir, name)
            return entryKind(p) === 'link' && pointsInside(installedSkillsDir, p)
          }).length
        : 0
      return { agent: 'antigravity', root: target.pluginDir, placed }
    }
    const placed = isFolder(target.skillsDir)
      ? readdirSync(target.skillsDir).filter((name) => isOwnedDir(join(target.skillsDir, name))).length
      : 0
    return { agent: target.agent, root: target.skillsDir, placed }
  })
  return { home: store, version, agents }
}

export function doctor({ home = homedir(), payload = PAYLOAD } = {}) {
  home = resolve(home)
  const store = harnessHome(home)
  const installed = entryKind(join(store, 'VERSION')) === 'file'
    ? cleanVersion(readFileSync(join(store, 'VERSION'), 'utf8'))
    : ''
  const manifest = isFile(join(payload, 'manifest.json'))
    ? JSON.parse(readFileSync(join(payload, 'manifest.json'), 'utf8'))
    : null
  const issues = []
  const agents = []

  if (!installed) {
    issues.push(`pstack-harness is not installed (missing ${join(store, 'VERSION')})`)
  }

  const manualSkills = new Set(manifest?.disableModelInvocationSkills ?? [])

  for (const target of agentTargets(home)) {
    if (!isFolder(target.agentHome)) {
      agents.push({ agent: target.agent, status: 'not-installed', count: 0, broken: 0, stale: 0, missing: 0 })
      continue
    }

    if (target.mode === 'native-plugin') {
      const { pluginDir, skillsDir } = target
      const installedSkillsDir = resolve(join(pluginDir, 'skills'))
      let count = 0
      let broken = 0
      let stale = 0
      let missing = 0
      if (!isOwnedDir(pluginDir)) {
        missing += 1
        issues.push(`antigravity: plugin not managed/installed at ${pluginDir}`)
      } else {
        const forbidden = findAgentsPath(pluginDir)
        if (forbidden) {
          broken += 1
          issues.push(`antigravity: forbidden agents/ path found (4x quota risk): ${forbidden}`)
        }
        const recorded = cleanVersion(readMarker(pluginDir)?.version)
        if (!installed || recorded !== installed) {
          stale += 1
          issues.push(`antigravity: plugin version mismatch (recorded="${recorded}", installed="${installed}")`)
        }
      }
      const linked = new Set()
      if (isFolder(skillsDir)) {
        for (const name of readdirSync(skillsDir)) {
          const link = join(skillsDir, name)
          if (entryKind(link) !== 'link' || !pointsInside(installedSkillsDir, link)) continue
          count += 1
          linked.add(name)
          if (!isFile(join(link, 'SKILL.md'))) {
            broken += 1
            issues.push(`antigravity: broken skill symlink ${name}`)
          }
        }
      }
      if (manifest) {
        for (const skill of manifest.antigravitySkills) {
          if (linked.has(skill)) continue
          const dest = join(skillsDir, skill)
          if (entryKind(dest) !== 'none') continue // user-owned collision preserved
          missing += 1
          issues.push(`antigravity: missing expected skill ${skill}`)
        }
      }
      agents.push({ agent: 'antigravity', count, broken, stale, missing })
      continue
    }

    const { agent, bundleDir, skillsDir, codexPolicy } = target
    let broken = 0
    let stale = 0
    let missing = 0
    if (!isOwnedDir(bundleDir)) {
      missing += 1
      issues.push(`${agent}: bundle not managed/installed at ${bundleDir}`)
    } else {
      const bundleVersion = cleanVersion(readMarker(bundleDir)?.version)
      if (!installed || bundleVersion !== installed) {
        stale += 1
        issues.push(`${agent}: stale bundle at ${bundleDir}`)
      }
    }
    const names = isFolder(skillsDir)
      ? readdirSync(skillsDir).filter((name) => isOwnedDir(join(skillsDir, name)))
      : []
    const managedSet = new Set(names)
    for (const skill of names) {
      const dir = join(skillsDir, skill)
      if (hasSymlinkedStubTarget(dir)) {
        broken += 1
        issues.push(`${agent}: symlinked managed path inside stub ${skill}`)
        continue
      }
      const text = isFile(join(dir, 'SKILL.md')) ? readFileSync(join(dir, 'SKILL.md'), 'utf8') : ''
      const pointed = text.match(/^This is a stub managed by `pstack-harness`\. Full files are installed at `([^`\r\n]+)`\./m)?.[1]
      if (!pointed || !isFile(join(pointed, 'skills', skill, 'SKILL.md'))) {
        broken += 1
        issues.push(`${agent}: broken stub ${skill}`)
      }
      const recorded = cleanVersion(readMarker(dir)?.version)
      if (!installed || recorded !== installed) {
        stale += 1
        issues.push(`${agent}: stale stub ${skill}`)
      }
      if (codexPolicy && manualSkills.has(skill)) {
        const policyPath = join(dir, CODEX_POLICY)
        const ok =
          entryKind(join(dir, 'agents')) === 'dir' &&
          entryKind(policyPath) === 'file' &&
          readFileSync(policyPath, 'utf8').includes('allow_implicit_invocation: false')
        if (!ok) {
          broken += 1
          issues.push(`${agent}: missing or invalid manual-invocation policy for ${skill}`)
        }
      }
    }
    if (manifest) {
      for (const skill of manifest.skills) {
        if (managedSet.has(skill)) continue
        const dest = join(skillsDir, skill)
        if (entryKind(dest) !== 'none') continue // user-owned collision preserved
        missing += 1
        issues.push(`${agent}: missing expected skill ${skill}`)
      }
    }
    agents.push({ agent, count: names.length, broken, stale, missing })
  }

  return { ok: issues.length === 0, home: store, version: installed || null, agents, issues }
}

export function summarize(result) {
  const lines = [`pstack harness home: ${result.home}${result.version ? ` (${result.version.split('\n')[0]})` : ''}`]
  if (result.dryRun) lines.unshift('Dry run: nothing was written.')
  if (result.incomplete) lines.push('Incomplete install: one or more agents were blocked; VERSION was not finalized.')
  for (const entry of result.agents) {
    if (entry.status === 'not-installed') lines.push(`${entry.agent}: agent not found, nothing placed`)
    else if (entry.status === 'blocked') lines.push(`${entry.agent}: blocked (${entry.reason ?? entry.root})`)
    else if ('removed' in entry) lines.push(`${entry.agent}: ${entry.removed} skills ${result.dryRun ? 'would be removed' : 'removed'}`)
    else if (entry.skipped?.length) lines.push(`${entry.agent}: ${entry.placed} skills, kept your own ${entry.skipped.join(', ')}`)
    else lines.push(`${entry.agent}: ${entry.placed} skills`)
  }
  if (result.keptModels) lines.push(`kept shared Orca models: ${orcaModelsPath()}`)
  if (result.keptAgyRules) lines.push('kept custom Antigravity rules/AGENTS.md')
  return lines.join('\n')
}
