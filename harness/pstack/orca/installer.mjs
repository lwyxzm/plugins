// Distributes the custom pstack harness across Antigravity (native plugin + symlinks),
// Claude Code (host bundle + marker stubs), and Codex (host bundle + marker stubs + openai.yaml policy).
import {
  cpSync,
  existsSync,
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
const CODEX_POLICY = join('agents', 'openai.yaml')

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

function readPreservedAgyRules(pluginDir, defaultRules) {
  const rulesPath = join(pluginDir, 'rules', 'AGENTS.md')
  try {
    const current = readFileSync(rulesPath, 'utf8')
    if (current.includes('# user-configured: true')) return current
    return defaultRules && current !== defaultRules ? current : null
  } catch {
    return null
  }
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

function removeStub(dir) {
  for (const rel of ['SKILL.md', MARKER, CODEX_POLICY]) {
    rmSync(join(dir, rel), { force: true })
  }
  removeIfEmpty(join(dir, 'agents'))
  removeIfEmpty(dir)
}

function installAntigravity({ target, payload, version, dryRun }) {
  const { agentHome, pluginDir, skillsDir } = target
  if (!isFolder(agentHome)) {
    return { agent: 'antigravity', root: pluginDir, skillsDir, status: 'not-installed', placed: 0, skipped: [] }
  }
  if (entryKind(skillsDir) !== 'none' && !isFolder(skillsDir)) {
    return { agent: 'antigravity', root: pluginDir, skillsDir, status: 'blocked', placed: 0, skipped: [] }
  }

  const hostDir = join(payload, 'hosts', 'antigravity')
  const commonDir = join(payload, 'common')
  const defaultRules = readFileSync(join(hostDir, 'rules', 'AGENTS.md'), 'utf8')
  const preservedRules = readPreservedAgyRules(pluginDir, defaultRules)
  const manifest = JSON.parse(readFileSync(join(payload, 'manifest.json'), 'utf8'))
  const desiredSkills = manifest.antigravitySkills

  if (!dryRun) {
    mkdirSync(dirname(pluginDir), { recursive: true })
    if (entryKind(pluginDir) !== 'none') {
      rmSync(pluginDir, { recursive: true, force: true })
    }
    mkdirSync(pluginDir, { recursive: true })
    // Never copy payload/common/agents into Antigravity (4x custom-agent quota invariant).
    copyTreeContents(commonDir, pluginDir, {
      excludeTop: new Set(['agents']),
      renameSkills: new Map([['swarm', 'pstack-swarm']]),
    })
    copyTreeContents(hostDir, pluginDir)
    writeFileSync(join(pluginDir, 'VERSION'), `${version}\n`, 'utf8')
    writeFileSync(join(pluginDir, MARKER), `${JSON.stringify({ version })}\n`, 'utf8')
    if (preservedRules !== null) {
      mkdirSync(join(pluginDir, 'rules'), { recursive: true })
      writeFileSync(join(pluginDir, 'rules', 'AGENTS.md'), preservedRules, 'utf8')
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

function installStubHost({ target, payload, version, dryRun }) {
  const { agent, hostKey, adapterRel, agentHome, bundleDir, skillsDir, codexPolicy } = target
  if (!isFolder(agentHome)) {
    return { agent, root: skillsDir, status: 'not-installed', placed: 0, skipped: [] }
  }
  if (entryKind(skillsDir) !== 'none' && !isFolder(skillsDir)) {
    return { agent, root: skillsDir, status: 'blocked', placed: 0, skipped: [] }
  }

  const commonDir = join(payload, 'common')
  const hostDir = join(payload, 'hosts', hostKey)
  const manifest = JSON.parse(readFileSync(join(payload, 'manifest.json'), 'utf8'))
  const skills = manifest.skills
  const manualSkills = new Set(manifest.disableModelInvocationSkills)

  if (!dryRun) {
    mkdirSync(dirname(bundleDir), { recursive: true })
    if (entryKind(bundleDir) !== 'none') {
      rmSync(bundleDir, { recursive: true, force: true })
    }
    mkdirSync(bundleDir, { recursive: true })
    copyTreeContents(commonDir, bundleDir, { excludeTop: new Set(['assets']) })
    copyTreeContents(hostDir, bundleDir)
    writeFileSync(join(bundleDir, 'VERSION'), `${version}\n`, 'utf8')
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
    if (entryKind(dir) !== 'none' && !isOwnedDir(dir)) {
      skipped.push(skill)
      continue
    }
    placed += 1
    if (dryRun) continue
    mkdirSync(dir, { recursive: true })
    const sourcePath = join(bundleDir, 'skills', skill, 'SKILL.md')
    const sourceText = readFileSync(sourcePath, 'utf8')
    writeFileSync(join(dir, 'SKILL.md'), renderStub({ skill, sourceText, bundleDir, adapterRel }), 'utf8')
    writeFileSync(join(dir, MARKER), `${JSON.stringify({ version })}\n`, 'utf8')
    if (codexPolicy && manualSkills.has(skill)) {
      mkdirSync(join(dir, 'agents'), { recursive: true })
      writeFileSync(join(dir, CODEX_POLICY), 'policy:\n  allow_implicit_invocation: false\n', 'utf8')
    } else {
      rmSync(join(dir, CODEX_POLICY), { force: true })
      removeIfEmpty(join(dir, 'agents'))
    }
  }

  return { agent, root: skillsDir, bundleDir, status: 'ok', placed, skipped }
}

export function install({ home = homedir(), payload = PAYLOAD, dryRun = false } = {}) {
  home = resolve(home)
  const store = harnessHome(home)
  const version = cleanVersion(readFileSync(join(payload, 'VERSION'), 'utf8'))
  if (!dryRun) mkdirSync(store, { recursive: true })

  const agents = []
  for (const target of agentTargets(home)) {
    if (target.mode === 'native-plugin') {
      agents.push(installAntigravity({ target, payload, version, dryRun }))
    } else {
      agents.push(installStubHost({ target, payload, version, dryRun }))
    }
  }

  if (!dryRun) {
    const pending = join(store, 'VERSION.next')
    writeFileSync(pending, `${version}\n`, 'utf8')
    renameSync(pending, join(store, 'VERSION'))
  }

  return { home: store, version, dryRun, agents }
}

export function refreshInstalled({ home = homedir(), payload = PAYLOAD } = {}) {
  const installed = join(harnessHome(home), 'VERSION')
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
      if (isOwnedDir(pluginDir)) {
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
      rmSync(bundleDir, { recursive: true, force: true })
    }
    agents.push({ agent, root: skillsDir, removed })
  }

  if (!dryRun && entryKind(store) === 'dir') {
    rmSync(join(store, 'VERSION'), { force: true })
    rmSync(join(store, 'VERSION.next'), { force: true })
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
      const placed = isFolder(target.skillsDir)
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

function findAgentsPath(dir) {
  if (!isFolder(dir)) return null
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

export function doctor({ home = homedir() } = {}) {
  home = resolve(home)
  const store = harnessHome(home)
  const installed = entryKind(join(store, 'VERSION')) === 'file'
    ? cleanVersion(readFileSync(join(store, 'VERSION'), 'utf8'))
    : ''
  const issues = []
  const agents = []

  for (const target of agentTargets(home)) {
    if (target.mode === 'native-plugin') {
      const { pluginDir, skillsDir } = target
      const installedSkillsDir = resolve(join(pluginDir, 'skills'))
      let count = 0
      let broken = 0
      let stale = 0
      if (isOwnedDir(pluginDir)) {
        const forbidden = findAgentsPath(pluginDir)
        if (forbidden) {
          broken += 1
          issues.push(`antigravity: forbidden agents/ path found (4x quota risk): ${forbidden}`)
        }
        let recorded = ''
        try {
          recorded = cleanVersion(JSON.parse(readFileSync(join(pluginDir, MARKER), 'utf8')).version)
        } catch {
          recorded = ''
        }
        if (!installed || recorded !== installed) {
          stale += 1
          issues.push(`antigravity: plugin version mismatch (recorded="${recorded}", installed="${installed}")`)
        }
      }
      if (isFolder(skillsDir)) {
        for (const name of readdirSync(skillsDir)) {
          const link = join(skillsDir, name)
          if (entryKind(link) !== 'link' || !pointsInside(installedSkillsDir, link)) continue
          count += 1
          if (!isFile(join(link, 'SKILL.md'))) {
            broken += 1
            issues.push(`antigravity: broken skill symlink ${name}`)
          }
        }
      }
      agents.push({ agent: 'antigravity', count, broken, stale })
      continue
    }

    const { agent, skillsDir } = target
    const names = isFolder(skillsDir)
      ? readdirSync(skillsDir).filter((name) => isOwnedDir(join(skillsDir, name)))
      : []
    let broken = 0
    let stale = 0
    for (const skill of names) {
      const dir = join(skillsDir, skill)
      const text = isFile(join(dir, 'SKILL.md')) ? readFileSync(join(dir, 'SKILL.md'), 'utf8') : ''
      const pointed = text.match(/^This is a stub managed by `pstack-harness`\. Full files are installed at `([^`\r\n]+)`\./m)?.[1]
      if (!pointed || !isFile(join(pointed, 'skills', skill, 'SKILL.md'))) {
        broken += 1
        issues.push(`${agent}: broken stub ${skill}`)
      }
      let recorded = ''
      try {
        recorded = cleanVersion(JSON.parse(readFileSync(join(dir, MARKER), 'utf8')).version)
      } catch {
        recorded = ''
      }
      if (!installed || recorded !== installed) {
        stale += 1
        issues.push(`${agent}: stale stub ${skill}`)
      }
    }
    agents.push({ agent, count: names.length, broken, stale })
  }

  return { ok: issues.length === 0, home: store, version: installed || null, agents, issues }
}

export function summarize(result) {
  const lines = [`pstack harness home: ${result.home}${result.version ? ` (${result.version.split('\n')[0]})` : ''}`]
  if (result.dryRun) lines.unshift('Dry run: nothing was written.')
  for (const entry of result.agents) {
    if (entry.status === 'not-installed') lines.push(`${entry.agent}: agent not found, nothing placed`)
    else if (entry.status === 'blocked') lines.push(`${entry.agent}: ${entry.root} is not a folder, nothing placed`)
    else if ('removed' in entry) lines.push(`${entry.agent}: ${entry.removed} skills ${result.dryRun ? 'would be removed' : 'removed'}`)
    else if (entry.skipped?.length) lines.push(`${entry.agent}: ${entry.placed} skills, kept your own ${entry.skipped.join(', ')}`)
    else lines.push(`${entry.agent}: ${entry.placed} skills`)
  }
  if (result.keptModels) lines.push(`kept shared Orca models: ${orcaModelsPath()}`)
  if (result.keptAgyRules) lines.push('kept custom Antigravity rules/AGENTS.md')
  return lines.join('\n')
}
