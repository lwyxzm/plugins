#!/usr/bin/env node

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ORCA_DIR = join(ROOT, "harness", "pstack", "orca");
const HARNESS_OUT = join(ROOT, "harness", "pstack");
const ORCA_OMIT = ["docs/guide/images/", "skills/statechart/scripts/test/"];

const {
  antigravityPluginDir,
  doctor,
  harnessHome,
  install,
  orcaModelsPath,
  refreshInstalled,
  status,
  uninstall,
} = await import(new URL("../harness/pstack/orca/installer.mjs", import.meta.url));

function walkRel(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name === ".DS_Store") continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      for (const child of walkRel(full)) out.push(`${name}/${child}`);
    } else {
      out.push(name);
    }
  }
  return out.sort();
}

const root = mkdtempSync(join(tmpdir(), "pstack-orca-plugin-test-"));
try {
  // === Scenario A: Fresh install, exact host inventory parity, doctor completeness, untouched default rules upgrade & clean uninstall ===
  {
    const home = join(root, "home-default-rules");
    mkdirSync(join(home, ".gemini"), { recursive: true });
    mkdirSync(join(home, ".claude"), { recursive: true });
    mkdirSync(join(home, ".codex"), { recursive: true });

    // Uninstalled home must fail doctor()
    const preDoctor = doctor({ home });
    assert.equal(preDoctor.ok, false, "uninstalled home must not pass doctor()");
    assert.ok(preDoctor.issues.some((i) => i.includes("not installed")));

    const res = install({ home });
    assert.equal(res.incomplete, false);
    assert.equal(doctor({ home }).ok, true);

    // Exact inventory check against harness/pstack/{antigravity,claude-code,codex} minus omitted large assets
    const claudeBundle = join(harnessHome(home), "claude-code");
    const codexBundle = join(harnessHome(home), "codex");
    const agyPlugin = antigravityPluginDir(home);

    assert.equal(existsSync(join(claudeBundle, "docs", "harness", "run-external-agent.mjs")), false, "run-external-agent.mjs must not leak into Claude Code bundle");
    assert.equal(existsSync(join(codexBundle, "docs", "harness", "run-external-agent.mjs")), true);
    assert.equal(existsSync(join(agyPlugin, "docs", "harness", "run-external-agent.mjs")), true);
    assert.equal(existsSync(join(agyPlugin, "agents")), false, "Antigravity install must never have agents/");
    assert.ok(
      readFileSync(join(claudeBundle, "docs", "harness", "claude-code.md"), "utf8").includes("general-purpose"),
      "Claude Code adapter must document stub-installed general-purpose fallback",
    );

    const expectedInventory = (hostDir) =>
      walkRel(hostDir).filter((p) => !ORCA_OMIT.some((prefix) => p.startsWith(prefix)));
    const actualInventory = (installedDir) =>
      walkRel(installedDir).filter((p) => p !== "VERSION" && p !== ".pstack-harness.json");

    assert.deepEqual(actualInventory(claudeBundle), expectedInventory(join(HARNESS_OUT, "claude-code")));
    assert.deepEqual(actualInventory(codexBundle), expectedInventory(join(HARNESS_OUT, "codex")));
    assert.deepEqual(actualInventory(agyPlugin), expectedInventory(join(HARNESS_OUT, "antigravity")));

    // Doctor must catch missing Antigravity skill link, missing Claude stub, missing Codex openai.yaml
    unlinkSync(join(home, ".gemini", "config", "skills", "arena"));
    rmSync(join(home, ".claude", "skills", "deslop"), { recursive: true, force: true });
    unlinkSync(join(home, ".agents", "skills", "poteto-mode", "agents", "openai.yaml"));
    const brokenDoc = doctor({ home });
    assert.equal(brokenDoc.ok, false);
    assert.ok(brokenDoc.issues.some((i) => i.includes("antigravity: missing expected skill arena")));
    assert.ok(brokenDoc.issues.some((i) => i.includes("claude: missing expected skill deslop")));
    assert.ok(brokenDoc.issues.some((i) => i.includes("codex: missing or invalid manual-invocation policy for poteto-mode")));
    install({ home });
    assert.equal(doctor({ home }).ok, true);

    // Upgrade with changed default rules/AGENTS.md must replace UNEDITED previous default (not freeze it!)
    const nextPayload = join(root, "payload-updated-rules");
    cpSync(join(ORCA_DIR, "payload"), nextPayload, { recursive: true });
    const nextRulesPath = join(nextPayload, "hosts", "antigravity", "rules", "AGENTS.md");
    writeFileSync(nextRulesPath, `${readFileSync(nextRulesPath, "utf8")}\n# shipped-upgrade-line\n`, "utf8");
    writeFileSync(join(nextPayload, "VERSION"), "pstack 99.0.1\nbundle-sha256 deadbeef00000001\n", "utf8");

    const refreshed = refreshInstalled({ home, payload: nextPayload });
    assert.ok(refreshed);
    const agyRes = refreshed.agents.find((a) => a.agent === "antigravity");
    assert.equal(agyRes.preservedRules, false, "untouched default rules/AGENTS.md must upgrade to new shipped default");
    assert.ok(readFileSync(join(agyPlugin, "rules", "AGENTS.md"), "utf8").includes("# shipped-upgrade-line"));

    // Uninstalling untouched default rules leaves no orphan plugin dir or rules/
    const removed = uninstall({ home, payload: nextPayload });
    assert.equal(removed.keptAgyRules, false);
    assert.equal(existsSync(agyPlugin), false, "uninstall of untouched defaults must remove pluginDir cleanly");
  }

  // === Scenario B: User customization preservation, retired skill pruning, symlink safety, ownership guards, and rollback ===
  {
    const home = join(root, "home-custom");
    const payload = join(root, "payload-custom");
    cpSync(join(ORCA_DIR, "payload"), payload, { recursive: true });

    mkdirSync(join(home, ".gemini", "config", "skills", "my-custom-skill"), { recursive: true });
    mkdirSync(join(home, ".claude", "skills", "tdd"), { recursive: true });
    mkdirSync(join(home, ".codex"), { recursive: true });
    mkdirSync(join(home, ".agents", "skills", "my-codex-skill"), { recursive: true });
    mkdirSync(join(home, ".config", "pstack"), { recursive: true });

    writeFileSync(join(home, ".gemini", "config", "skills", "my-custom-skill", "SKILL.md"), "user agy skill\n", "utf8");
    writeFileSync(join(home, ".claude", "skills", "tdd", "SKILL.md"), "user claude tdd\n", "utf8");
    writeFileSync(join(home, ".agents", "skills", "my-codex-skill", "SKILL.md"), "user codex skill\n", "utf8");
    writeFileSync(join(home, ".config", "pstack", "orca-models.md"), "# defaults: 3\nbug-fix: claude-opus-5-5-high-fast\n", "utf8");

    // Seed retired temp skill in payload
    const manifest = JSON.parse(readFileSync(join(payload, "manifest.json"), "utf8"));
    manifest.skills.push("retired-temp-skill");
    manifest.antigravitySkills.push("retired-temp-skill");
    writeFileSync(join(payload, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    mkdirSync(join(payload, "common", "skills", "retired-temp-skill"), { recursive: true });
    writeFileSync(
      join(payload, "common", "skills", "retired-temp-skill", "SKILL.md"),
      "---\nname: retired-temp-skill\ndescription: temp\n---\n\n# Temp\n",
      "utf8",
    );

    assert.equal(refreshInstalled({ home, payload }), null);
    install({ home, payload });
    assert.equal(refreshInstalled({ home, payload }), null);

    // Edit Antigravity rules/AGENTS.md (even without # user-configured: true) -> must be preserved via recorded digest
    const agyDir = antigravityPluginDir(home);
    const customAgyRules = "# my custom override\nfeature, refactoring: pro\n";
    writeFileSync(join(agyDir, "rules", "AGENTS.md"), customAgyRules, "utf8");

    // Corrupt payload (missing mandatory skill) must throw BEFORE destroying live bundles
    const brokenPayload = join(root, "payload-broken");
    cpSync(payload, brokenPayload, { recursive: true });
    rmSync(join(brokenPayload, "common", "skills", "deslop"), { recursive: true, force: true });
    rmSync(join(brokenPayload, "hosts", "claude-code", "skills", "deslop"), { recursive: true, force: true });
    writeFileSync(join(brokenPayload, "VERSION"), "pstack 99.9.9\nbundle-sha256 badbadbadbad0000\n", "utf8");
    assert.throws(() => refreshInstalled({ home, payload: brokenPayload }), /missing.*deslop/i);
    assert.equal(doctor({ home, payload }).ok, true, "failed upgrade must leave live install intact and healthy");

    // Symlink safety inside a stub directory: symlinked SKILL.md or agents/ must NEVER overwrite or delete target outside stub
    const outsideSecret = join(root, "outside-secret.txt");
    const outsideAgentsDir = join(root, "outside-agents");
    mkdirSync(outsideAgentsDir, { recursive: true });
    writeFileSync(outsideSecret, "DO_NOT_TOUCH\n", "utf8");
    writeFileSync(join(outsideAgentsDir, "openai.yaml"), "KEEP_ME\n", "utf8");

    const claudeBro = join(home, ".claude", "skills", "bro");
    unlinkSync(join(claudeBro, "SKILL.md"));
    symlinkSync(outsideSecret, join(claudeBro, "SKILL.md"));

    const codexPoteto = join(home, ".agents", "skills", "poteto-mode");
    rmSync(join(codexPoteto, "agents"), { recursive: true, force: true });
    symlinkSync(outsideAgentsDir, join(codexPoteto, "agents"), "dir");

    // Upgrade to clean next payload (without retired-temp-skill)
    const nextPayload = join(root, "payload-next");
    cpSync(join(ORCA_DIR, "payload"), nextPayload, { recursive: true });
    const nextVersion = readFileSync(join(nextPayload, "VERSION"), "utf8").replace(/^pstack .+/, "pstack 99.0.0");
    writeFileSync(join(nextPayload, "VERSION"), nextVersion, "utf8");

    const refreshed = refreshInstalled({ home, payload: nextPayload });
    assert.ok(refreshed);
    assert.equal(readFileSync(outsideSecret, "utf8"), "DO_NOT_TOUCH\n", "upgrade must never write through symlinked SKILL.md");
    assert.equal(readFileSync(join(outsideAgentsDir, "openai.yaml"), "utf8"), "KEEP_ME\n", "upgrade must never write through symlinked agents/");
    assert.equal(status({ home }).version, nextVersion.trim());
    assert.equal(existsSync(join(home, ".claude", "skills", "retired-temp-skill")), false);
    assert.equal(existsSync(join(home, ".agents", "skills", "retired-temp-skill")), false);
    assert.equal(existsSync(join(home, ".gemini", "config", "skills", "retired-temp-skill")), false);
    assert.equal(readFileSync(join(agyDir, "rules", "AGENTS.md"), "utf8"), customAgyRules);
    assert.equal(readFileSync(join(home, ".claude", "skills", "tdd", "SKILL.md"), "utf8"), "user claude tdd\n");

    // Uninstall must NOT follow symlinked SKILL.md or agents/ either
    const removed = uninstall({ home, payload: nextPayload });
    assert.equal(removed.keptModels, true);
    assert.equal(removed.keptAgyRules, true);
    assert.equal(readFileSync(outsideSecret, "utf8"), "DO_NOT_TOUCH\n");
    assert.equal(readFileSync(join(outsideAgentsDir, "openai.yaml"), "utf8"), "KEEP_ME\n");
    assert.equal(readFileSync(join(agyDir, "rules", "AGENTS.md"), "utf8"), customAgyRules);
    assert.equal(readFileSync(orcaModelsPath(home), "utf8").includes("claude-opus-5-5-high-fast"), true);
    assert.equal(readFileSync(join(home, ".claude", "skills", "tdd", "SKILL.md"), "utf8"), "user claude tdd\n");
    assert.equal(readFileSync(join(home, ".agents", "skills", "my-codex-skill", "SKILL.md"), "utf8"), "user codex skill\n");

    // Reinstall after uninstall kept custom Antigravity rules/AGENTS.md must succeed and keep custom rules!
    rmSync(claudeBro, { recursive: true, force: true });
    rmSync(codexPoteto, { recursive: true, force: true });
    const reinstalled = install({ home, payload: nextPayload });
    assert.equal(reinstalled.incomplete, false, "reinstall after rules-only uninstall must not be blocked");
    assert.equal(reinstalled.agents.find((a) => a.agent === "antigravity").status, "ok");
    assert.equal(readFileSync(join(agyDir, "rules", "AGENTS.md"), "utf8"), customAgyRules);
    assert.equal(doctor({ home, payload: nextPayload }).ok, true);
  }

  // === Scenario C: Ownership protection & blocked-host VERSION withholding ===
  {
    const home = join(root, "home-ownership");
    mkdirSync(join(home, ".gemini", "config", "plugins", "pstack", "skills", "user-only-skill"), { recursive: true });
    mkdirSync(join(home, ".gemini", "config", "skills"), { recursive: true });
    mkdirSync(join(home, ".claude"), { recursive: true });
    mkdirSync(join(home, ".codex"), { recursive: true });
    mkdirSync(join(harnessHome(home), "codex"), { recursive: true });

    const agyUserSkill = join(home, ".gemini", "config", "plugins", "pstack", "skills", "user-only-skill", "SKILL.md");
    writeFileSync(agyUserSkill, "precious\n", "utf8");
    const agyLink = join(home, ".gemini", "config", "skills", "user-only-skill");
    symlinkSync(dirname(agyUserSkill), agyLink, "dir");
    const unmarkedCodexFile = join(harnessHome(home), "codex", "user-note.txt");
    writeFileSync(unmarkedCodexFile, "keep-me\n", "utf8");

    // Block Claude skills dir with a file
    writeFileSync(join(home, ".claude", "skills"), "not-a-dir\n", "utf8");

    const blockedRes = install({ home });
    assert.equal(blockedRes.incomplete, true, "blocked hosts must mark install incomplete");
    assert.equal(existsSync(join(harnessHome(home), "VERSION")), false, "incomplete install must withhold global VERSION");
    assert.equal(blockedRes.agents.find((a) => a.agent === "antigravity").status, "blocked");
    assert.equal(blockedRes.agents.find((a) => a.agent === "codex").status, "blocked");
    assert.equal(blockedRes.agents.find((a) => a.agent === "claude").status, "blocked");
    assert.equal(readFileSync(agyUserSkill, "utf8"), "precious\n");
    assert.equal(readFileSync(unmarkedCodexFile, "utf8"), "keep-me\n");

    // Uninstall must NOT touch unmarked Antigravity links or unmarked Codex bundle!
    uninstall({ home });
    assert.equal(lstatSync(agyLink).isSymbolicLink(), true, "uninstall must not unlink Antigravity links when pluginDir is unmarked");
    assert.equal(readFileSync(agyUserSkill, "utf8"), "precious\n");
    assert.equal(readFileSync(unmarkedCodexFile, "utf8"), "keep-me\n");

    // Clear blockers -> install now succeeds and finalizes VERSION
    rmSync(join(home, ".gemini", "config", "plugins", "pstack"), { recursive: true, force: true });
    unlinkSync(agyLink);
    rmSync(join(harnessHome(home), "codex"), { recursive: true, force: true });
    unlinkSync(join(home, ".claude", "skills"));

    const okRes = install({ home });
    assert.equal(okRes.incomplete, false);
    assert.equal(existsSync(join(harnessHome(home), "VERSION")), true);

    const cli = spawnSync("node", [join(ORCA_DIR, "cli.mjs"), "doctor", "--home", home, "--json"], { encoding: "utf8" });
    assert.equal(cli.status, 0, cli.stderr);
    assert.equal(JSON.parse(cli.stdout).ok, true);
  }

  // === Scenario D: Partially blocked first install retries automatically via refreshInstalled() once unblocked ===
  {
    const home = join(root, "home-partial-retry");
    mkdirSync(join(home, ".gemini"), { recursive: true });
    mkdirSync(join(home, ".claude"), { recursive: true });
    mkdirSync(join(home, ".codex"), { recursive: true });
    // Block only Claude on first install; Antigravity & Codex succeed
    writeFileSync(join(home, ".claude", "skills"), "blocker\n", "utf8");

    const first = install({ home });
    assert.equal(first.incomplete, true);
    assert.equal(first.agents.find((a) => a.agent === "antigravity").status, "ok");
    assert.equal(first.agents.find((a) => a.agent === "codex").status, "ok");
    assert.equal(first.agents.find((a) => a.agent === "claude").status, "blocked");
    assert.equal(existsSync(join(harnessHome(home), "VERSION")), false);
    assert.equal(existsSync(join(harnessHome(home), ".incomplete")), true);

    // Clear blocker -> refreshInstalled() automatically retries and completes installation
    unlinkSync(join(home, ".claude", "skills"));
    const retried = refreshInstalled({ home });
    assert.ok(retried, "refreshInstalled must retry a partially completed install");
    assert.equal(retried.incomplete, false);
    assert.equal(existsSync(join(harnessHome(home), "VERSION")), true);
    assert.equal(existsSync(join(harnessHome(home), ".incomplete")), false);
    assert.equal(doctor({ home }).ok, true);
    assert.equal(refreshInstalled({ home }), null, "subsequent refreshInstalled must be a no-op once completed");
  }

  console.log("test-orca-plugin: ALL ASSERTIONS PASSED");
} finally {
  rmSync(root, { recursive: true, force: true });
}
