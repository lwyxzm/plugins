#!/usr/bin/env node

import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import {
  analyzePstack,
  BUNDLED_TEAM_KIT_SKILLS,
  buildAntigravityFiles,
  file,
  GITHUB,
  hasEntry,
  LINK_RE as LINK,
  ORCA_OVERLAY,
  OUT,
  PSTACK,
  resolvePstackPath,
  ROOT,
  SKILLS,
  TEAM_KIT,
  walk,
} from "./generate-pstack-agy.mjs";

// Outside pstack/ so Cursor, which copies the whole plugin folder, does not install this tree too.
const CLAUDE_ADAPTER = "docs/harness/claude-code.md";
const CODEX_ADAPTER = "docs/harness/codex.md";
const GUIDE = "docs/guide";
const ORCA_PLUGIN_SRC = join(ROOT, "scripts", "orca-plugin");
const ORCA_PLUGIN_RUNTIME_FILES = ["main.mjs", "installer.mjs", "cli.mjs"];
const ORCA_OMIT_PREFIXES = ["docs/guide/images/", "skills/statechart/scripts/test/"];
const COMMAND = "node scripts/generate-pstack-harness-trees.mjs";
const README = `# pstack harness tree

This folder is generated from \`pstack/skills\`, \`cursor-team-kit/skills/deslop\`, \`pstack/agents\`, \`pstack/${GUIDE}\`, \`pstack/docs/harness\`, \`pstack/README.md\`, \`pstack/LICENSE\`, \`pstack/plugin.json\`, and \`scripts/orca-plugin\`. Do not edit it by hand.

Cursor uses \`pstack/\` directly. Claude Code, Antigravity, and Codex install from \`claude-code/\`, \`antigravity/\`, and \`codex/\`. Orca can install and auto-refresh all three hosts via the self-contained Orca plugin in \`orca/\`. The generated trees omit files such as \`pstack/automations\`. Links to omitted pstack files point to GitHub.

After editing those sources, run \`${COMMAND}\` from the repository root and commit the result.
`;

const { skills, classes, problems, users } = analyzePstack(PSTACK);
const adapter = readFileSync(join(PSTACK, CLAUDE_ADAPTER), "utf8");
for (const [key, using] of users) {
  if (!adapter.includes(key)) problems.push(`Claude Code adapter has no row for ${key}, used by ${using.join(", ")}`);
}
for (const skill of BUNDLED_TEAM_KIT_SKILLS) {
  if (skills.includes(skill)) {
    problems.push(`Bundled cursor-team-kit skill "${skill}" collides with an existing pstack skill`);
  }
  const skillPath = join(TEAM_KIT, "skills", skill, "SKILL.md");
  if (!existsSync(skillPath)) {
    problems.push(`Missing bundled cursor-team-kit skill: ${skillPath}`);
  }
}
for (const problem of problems) console.log(`FAIL ${problem}`);
if (problems.length > 0) process.exit(1);

function has(files, path) {
  return hasEntry(files, path);
}

function isTeamKitSkillPath(path) {
  return BUNDLED_TEAM_KIT_SKILLS.some((skill) => path === `skills/${skill}` || path.startsWith(`skills/${skill}/`));
}

function packageFiles(adapterPath, extras = []) {
  const copies = [
    ...walk(SKILLS),
    ...walk(join(PSTACK, "agents")),
    ...walk(join(PSTACK, GUIDE)),
    join(PSTACK, adapterPath),
    join(PSTACK, "README.md"),
    join(PSTACK, "LICENSE"),
    ...extras.map((path) => join(PSTACK, path)),
  ];
  const files = new Map(copies.map((path) => [relative(PSTACK, path), file(path)]));
  for (const skill of BUNDLED_TEAM_KIT_SKILLS) {
    const dir = join(TEAM_KIT, "skills", skill);
    for (const absPath of walk(dir)) {
      files.set(`skills/${skill}/${relative(dir, absPath)}`, file(absPath));
    }
  }
  files.set("LICENSE.cursor-team-kit", file(join(TEAM_KIT, "LICENSE")));
  return files;
}

function renderClaude() {
  const files = packageFiles(CLAUDE_ADAPTER, [ORCA_OVERLAY]);
  const line =
    `In Claude Code, read [the Claude Code adapter](../../${CLAUDE_ADAPTER}) once per session before you follow this skill. ` +
    "It maps the Cursor names in pstack skills to Claude Code.";
  for (const [skill, { wrap }] of classes) {
    if (!wrap) continue;
    const entry = files.get(`skills/${skill}/SKILL.md`);
    entry.bytes = Buffer.from(entry.bytes.toString("utf8").replace(/^(# .*)\n+/m, `$1\n\n${line}\n\n`));
  }
  const adapterEntry = files.get(CLAUDE_ADAPTER);
  const extraSections = `
## Bundled \`cursor-team-kit\` Skills

\`/deslop\` from \`cursor-team-kit\` is bundled at \`<pstack>/skills/deslop/SKILL.md\`. Read and follow it locally whenever a playbook calls \`/deslop\`.

## Stub-Installed / Non-Plugin Fallback

When pstack is loaded via skill stubs (for example through \`pstack-harness\` in \`~/.claude/skills/\`) rather than as a registered Claude Code plugin, \`pstack:poteto-agent\` and \`pstack:comment-sicko\` are not exposed in the \`Agent\` tool's subagent list. In that case, call \`Agent\` with \`subagent_type: "general-purpose"\` (passing mapped \`model\` and \`effort\`) and start its prompt by reading \`<pstack>/agents/poteto-agent.md\` (plus \`<pstack>/skills/poteto-mode/worker.md\` and \`<pstack>/skills/poteto-mode/SKILL.md\`) or \`<pstack>/agents/comment-sicko.md\` in full.

## Orca

In an Orca-managed session (\`ORCA_CLI_COMMAND\`, \`ORCA_AGENT_SESSION_ID\`, \`ORCA_TERMINAL_HANDLE\`, or an Orca worker preamble), read [the Orca overlay](./orca.md) once per session: share \`\${XDG_CONFIG_HOME:-$HOME/.config}/pstack/orca-models.md\` across Antigravity, Claude Code, and Codex for \`/setup-pstack\` and pstack skills, keep \`Agent\` (\`pstack:poteto-agent\` / \`pstack:comment-sicko\`, or \`general-purpose\` with the bundled brief when stub-installed) for same-vendor local work without separate worktrees, and dispatch \`orca orchestration worker-start\` for cross-vendor seats, second opinions, and \`new-child\` worktree fan-outs.
When absent (standalone Claude Code), ignore \`orca.md\` and follow this file as written (treating any \`orca:*\` spec like a non-Claude slug).
`;
  adapterEntry.bytes = Buffer.from(`${adapterEntry.bytes.toString("utf8").trimEnd()}\n${extraSections}`);
  for (const manifest of ["plugin.json", ".claude-plugin/plugin.json"]) {
    files.set(manifest, file(join(PSTACK, "plugin.json")));
  }
  return files;
}

function renderCodex() {
  const files = packageFiles(CODEX_ADAPTER, ["docs/harness/run-external-agent.mjs", ORCA_OVERLAY]);
  const line =
    `For Codex, read [the Codex adapter](../../${CODEX_ADAPTER}) before following this skill. ` +
    "Its host mappings also apply to linked playbooks.";
  const allCodexSkills = [...skills, ...BUNDLED_TEAM_KIT_SKILLS];
  for (const skill of allCodexSkills) {
    const path = `skills/${skill}/SKILL.md`;
    const entry = files.get(path);
    const text = entry.bytes.toString("utf8");
    const frontmatter = text.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n/);
    if (!frontmatter) throw new Error(`${path}: missing skill frontmatter`);
    entry.bytes = Buffer.from(`${frontmatter[0]}\n${line}\n\n${text.slice(frontmatter[0].length).trimStart()}`);
  }
  const { name, version, description } = JSON.parse(readFileSync(join(PSTACK, "plugin.json"), "utf8"));
  if (!name || !version || !description) throw new Error("pstack/plugin.json requires name, version, and description");
  const manifest = {
    name,
    version,
    description,
    skills: "./skills/",
    interface: { displayName: "pstack (Poteto Stack)" },
  };
  files.set(".codex-plugin/plugin.json", {
    bytes: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`),
    executable: false,
  });
  return files;
}

function rewriteLinks(files) {
  for (const [path, entry] of files) {
    if (!path.endsWith(".md")) continue;
    const isTeamKit = isTeamKitSkillPath(path);
    const sourceRoot = isTeamKit ? TEAM_KIT : PSTACK;
    const sourceRepoDir = isTeamKit ? "cursor-team-kit" : "pstack";
    const text = entry.bytes.toString("utf8").replace(LINK, (link, href) => {
      const target = resolvePstackPath(path, href, sourceRoot);
      if (!target || target.split("/")[0] === "..") return link;
      if (isTeamKit) {
        if (isTeamKitSkillPath(target) && has(files, target)) return link;
      } else if (has(files, target)) {
        return link;
      }
      const srcTarget = isTeamKit ? target : target.replace(/^skills\/pstack-swarm(?=\/|$)/, "skills/swarm");
      const kind = statSync(join(sourceRoot, srcTarget)).isDirectory() ? "tree" : "blob";
      return `](${GITHUB}/${kind}/main/${sourceRepoDir}/${srcTarget}${href.slice(href.search(/[#?]|$/))})`;
    });
    entry.bytes = Buffer.from(text);
  }
}

function slimForOrca(hostFiles) {
  const slim = new Map();
  for (const [path, entry] of hostFiles) {
    if (ORCA_OMIT_PREFIXES.some((prefix) => path.startsWith(prefix))) continue;
    slim.set(path, { bytes: Buffer.from(entry.bytes), executable: entry.executable });
  }
  rewriteLinks(slim);
  return slim;
}

function renderOrcaPlugin({ claudeFiles, codexFiles, agyFiles }) {
  const pluginMeta = JSON.parse(readFileSync(join(PSTACK, "plugin.json"), "utf8"));
  const slimClaude = slimForOrca(claudeFiles);
  const slimCodex = slimForOrca(codexFiles);
  const slimAgy = slimForOrca(agyFiles);

  const HOST_ONLY_EXACT = new Set([
    "plugin.json",
    ".claude-plugin/plugin.json",
    ".codex-plugin/plugin.json",
    CLAUDE_ADAPTER,
    CODEX_ADAPTER,
    "docs/harness/antigravity.md",
    "docs/harness/run-external-agent.mjs",
    "rules/AGENTS.md",
  ]);
  const isHostOnly = (path) =>
    HOST_ONLY_EXACT.has(path) || path.startsWith("docs/harness/briefs/");

  const common = new Map();
  for (const [path, entry] of slimClaude) {
    if (isHostOnly(path)) continue;
    common.set(path, entry);
  }
  if (slimAgy.has("assets/logo.png")) {
    common.set("assets/logo.png", slimAgy.get("assets/logo.png"));
  }

  const diffOverlay = (hostFiles, { mapPathToCommon = (p) => p } = {}) => {
    const overlay = new Map();
    for (const [path, entry] of hostFiles) {
      const commonEntry = common.get(mapPathToCommon(path));
      if (!commonEntry || !commonEntry.bytes.equals(entry.bytes) || commonEntry.executable !== entry.executable) {
        overlay.set(path, entry);
      }
    }
    return overlay;
  };

  const claudeOverlay = diffOverlay(slimClaude);
  const codexOverlay = diffOverlay(slimCodex);
  const agyOverlay = diffOverlay(slimAgy, {
    mapPathToCommon: (p) => p.replace(/^skills\/pstack-swarm(?=\/|$)/, "skills/swarm"),
  });

  const allSkills = [...skills, ...BUNDLED_TEAM_KIT_SKILLS].sort();
  const agySkills = allSkills.map((s) => (s === "swarm" ? "pstack-swarm" : s)).sort();
  const disableModelInvocationSkills = allSkills.filter((skill) => {
    const srcPath = skills.includes(skill)
      ? join(SKILLS, skill, "SKILL.md")
      : join(TEAM_KIT, "skills", skill, "SKILL.md");
    return /^disable-model-invocation:\s*true\s*$/m.test(readFileSync(srcPath, "utf8"));
  });

  const payloadFiles = new Map();
  for (const [path, entry] of common) payloadFiles.set(`payload/common/${path}`, entry);
  for (const [path, entry] of claudeOverlay) payloadFiles.set(`payload/hosts/claude-code/${path}`, entry);
  for (const [path, entry] of codexOverlay) payloadFiles.set(`payload/hosts/codex/${path}`, entry);
  for (const [path, entry] of agyOverlay) payloadFiles.set(`payload/hosts/antigravity/${path}`, entry);

  const payloadManifest = {
    version: pluginMeta.version,
    skills: allSkills,
    antigravitySkills: agySkills,
    disableModelInvocationSkills,
  };
  payloadFiles.set("payload/manifest.json", {
    bytes: Buffer.from(`${JSON.stringify(payloadManifest, null, 2)}\n`, "utf8"),
    executable: false,
  });

  const runtimeFiles = new Map();
  for (const name of ORCA_PLUGIN_RUNTIME_FILES) {
    const src = join(ORCA_PLUGIN_SRC, name);
    runtimeFiles.set(name, { bytes: readFileSync(src), executable: name === "cli.mjs" });
  }

  // Hash both payload contents and plugin runtime code so installer/stub updates trigger auto-refresh.
  const hasher = createHash("sha256");
  for (const [sourceMap, prefix] of [
    [payloadFiles, ""],
    [runtimeFiles, "runtime/"],
  ]) {
    for (const path of [...sourceMap.keys()].sort()) {
      const entry = sourceMap.get(path);
      hasher.update(`${prefix}${path}\0${entry.executable ? "1" : "0"}\0`);
      hasher.update(entry.bytes);
      hasher.update("\n");
    }
  }
  const digest = hasher.digest("hex").slice(0, 16);
  const versionText = `pstack ${pluginMeta.version}\nbundle-sha256 ${digest}\n`;
  payloadFiles.set("payload/VERSION", {
    bytes: Buffer.from(versionText, "utf8"),
    executable: false,
  });

  const files = new Map(payloadFiles);
  for (const [name, entry] of runtimeFiles) files.set(name, entry);
  files.set("LICENSE", file(join(PSTACK, "LICENSE")));
  files.set("LICENSE.cursor-team-kit", file(join(TEAM_KIT, "LICENSE")));

  const orcaManifest = {
    manifestVersion: 2,
    execution: "trusted-worker",
    id: "pstack-harness",
    name: "pstack Harness (Antigravity + Orca)",
    version: pluginMeta.version,
    description:
      "Distributes the custom pstack harness (Antigravity 1x-quota native plugin, Claude Code, and Codex with Orca overlay, /deslop, and /sop) with automatic update refresh.",
    author: {
      name: "lwyxzm",
      url: "https://github.com/lwyxzm",
    },
    repository: "https://github.com/lwyxzm/plugins",
    license: "MIT",
    engines: {
      orca: ">=1.4.248",
    },
    pluginApi: 1,
    main: "main.mjs",
    contributes: {
      commands: [
        {
          id: "pstack-harness.install",
          title: "pstack Harness: Install or update skills for my agents",
        },
        {
          id: "pstack-harness.status",
          title: "pstack Harness: Show installed pstack status",
        },
        {
          id: "pstack-harness.uninstall",
          title: "pstack Harness: Remove managed pstack files",
        },
      ],
      statusBarItems: [
        {
          id: "pstack-harness-version",
          text: "pstack Harness",
          icon: "package",
          command: "pstack-harness.status",
        },
      ],
    },
  };
  files.set("orca-plugin.json", {
    bytes: Buffer.from(`${JSON.stringify(orcaManifest, null, 2)}\n`, "utf8"),
    executable: false,
  });

  const orcaReadme = `# pstack Harness (Orca Plugin)

Self-contained Orca plugin wrapper for this fork's custom \`pstack\` harness.

- **Antigravity (\`~/.gemini\`)**: installs the native 1x-quota plugin at \`~/.gemini/config/plugins/pstack/\` (zero \`agents/\` directory, \`pstack-swarm\` rename, explicit invocation guards, preserved custom \`rules/AGENTS.md\`) and syncs skill symlinks in \`~/.gemini/config/skills/\`.
- **Claude Code (\`~/.claude\`)**: installs the full bundle under \`~/.pstack-harness/claude-code/\` and marker-protected stubs under \`~/.claude/skills/\` (with automatic \`general-purpose\` brief fallback when the Claude plugin is not registered).
- **Codex (\`~/.codex\`)**: installs the full bundle under \`~/.pstack-harness/codex/\` and marker-protected stubs + \`agents/openai.yaml\` manual-invocation policies under \`~/.agents/skills/\`.
- **Shared Orca overlay**: all three hosts share \`docs/harness/orca.md\` and \`~/.config/pstack/orca-models.md\` inside Orca while keeping standalone adapters outside Orca.

## Install in Orca

\`\`\`sh
orca plugin install ./harness/pstack/orca
\`\`\`

Approve the trusted-worker access prompt, then run **pstack Harness: Install or update skills for my agents** from the Orca command palette. Future plugin updates refresh installed agents automatically on activation and display the installed version in the status bar.

## Standalone CLI & Doctor

\`\`\`sh
node harness/pstack/orca/cli.mjs install
node harness/pstack/orca/cli.mjs status
node harness/pstack/orca/cli.mjs doctor
node harness/pstack/orca/cli.mjs uninstall
\`\`\`
`;
  files.set("README.md", { bytes: Buffer.from(orcaReadme, "utf8"), executable: false });
  return files;
}

const rendered = new Map([["README.md", { bytes: Buffer.from(README), executable: false }]]);
const dangling = [];
const claudeFiles = renderClaude();
const codexFiles = renderCodex();
for (const [tree, files] of [["claude-code", claudeFiles], ["codex", codexFiles]]) {
  rewriteLinks(files);
  for (const [path, entry] of files) {
    rendered.set(`${tree}/${path}`, entry);
    if (!path.endsWith(".md")) continue;
    const isTeamKit = isTeamKitSkillPath(path);
    const sourceRoot = isTeamKit ? TEAM_KIT : PSTACK;
    for (const [, href] of entry.bytes.toString("utf8").matchAll(LINK)) {
      const target = resolvePstackPath(path, href, sourceRoot);
      if (target && !has(files, target)) dangling.push(`harness/pstack/${tree}/${path} links to ${href}, which is not in the tree`);
    }
  }
}
for (const link of dangling) console.log(`FAIL ${link}`);
if (dangling.length > 0) process.exit(1);

const agyFiles = buildAntigravityFiles({ pstack: PSTACK, teamKit: TEAM_KIT, skills, classes, users, github: GITHUB });
for (const [path, entry] of agyFiles) {
  rendered.set(`antigravity/${path}`, entry);
}

const orcaFiles = renderOrcaPlugin({ claudeFiles, codexFiles, agyFiles });
for (const [path, entry] of orcaFiles) {
  rendered.set(`orca/${path}`, entry);
}

if (process.argv.includes("--check")) {
  const onDisk = new Map(existsSync(OUT) ? walk(OUT).map((path) => [relative(OUT, path), file(path)]) : []);
  const drifted = [...new Set([...rendered.keys(), ...onDisk.keys()])].sort().filter((path) => {
    const [want, have] = [rendered.get(path), onDisk.get(path)];
    return !want || !have || !want.bytes.equals(have.bytes) || want.executable !== have.executable;
  });
  for (const path of drifted.slice(0, 20)) console.log(`harness/pstack/${path}`);
  if (drifted.length > 0) {
    console.log(`harness/pstack is out of date. Run \`${COMMAND}\` and commit the result.`);
    process.exit(1);
  }
  console.log("harness/pstack is up to date.");
} else {
  rmSync(OUT, { recursive: true, force: true });
  for (const [path, { bytes, executable }] of rendered) {
    mkdirSync(dirname(join(OUT, path)), { recursive: true });
    writeFileSync(join(OUT, path), bytes);
    chmodSync(join(OUT, path), executable ? 0o755 : 0o644);
  }
  const wrapped = [...classes.values()].filter(({ wrap }) => wrap).length;
  const totalSkills = skills.length + BUNDLED_TEAM_KIT_SKILLS.length;
  console.log(
    `Generated pstack for Claude Code, Antigravity, Codex, and Orca (${totalSkills} skills incl. ${BUNDLED_TEAM_KIT_SKILLS.join(", ")}). ` +
      `Adapter added to ${wrapped} Claude Code skills and ${totalSkills} Codex skills.`,
  );
}
