#!/usr/bin/env node

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ORCA_DIR = join(ROOT, "harness", "pstack", "orca");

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

const root = mkdtempSync(join(tmpdir(), "pstack-orca-plugin-test-"));
try {
  const home = join(root, "home");
  const payload = join(root, "payload");
  cpSync(join(ORCA_DIR, "payload"), payload, { recursive: true });

  mkdirSync(join(home, ".gemini", "config", "plugins", "pstack", "rules"), { recursive: true });
  mkdirSync(join(home, ".gemini", "config", "skills", "my-custom-skill"), { recursive: true });
  mkdirSync(join(home, ".claude", "skills", "tdd"), { recursive: true });
  mkdirSync(join(home, ".codex"), { recursive: true });
  mkdirSync(join(home, ".agents", "skills", "my-codex-skill"), { recursive: true });
  mkdirSync(join(home, ".config", "pstack"), { recursive: true });

  const customAgyRules = "# user-configured: true\nfeature, refactoring: pro\n";
  writeFileSync(join(home, ".gemini", "config", "plugins", "pstack", "rules", "AGENTS.md"), customAgyRules, "utf8");
  writeFileSync(join(home, ".gemini", "config", "skills", "my-custom-skill", "SKILL.md"), "user agy skill\n", "utf8");
  writeFileSync(join(home, ".claude", "skills", "tdd", "SKILL.md"), "user claude tdd\n", "utf8");
  writeFileSync(join(home, ".agents", "skills", "my-codex-skill", "SKILL.md"), "user codex skill\n", "utf8");
  writeFileSync(join(home, ".config", "pstack", "orca-models.md"), "# defaults: 3\nbug-fix: claude-opus-5-5-high-fast\n", "utf8");

  // 1. Before first install, refreshInstalled is a no-op
  assert.equal(refreshInstalled({ home, payload }), null);
  assert.equal(existsSync(harnessHome(home)), false);

  // 2. Seed a temporary synthetic skill to verify retired-skill cleanup on refresh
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

  const installed = install({ home, payload });
  assert.equal(installed.dryRun, false);
  assert.equal(refreshInstalled({ home, payload }), null, "identical VERSION must not reinstall");

  // 3. Antigravity assertions: 1x quota (zero agents/), pstack-swarm, deslop, sop, preserved rules, symlinks
  const agyDir = antigravityPluginDir(home);
  assert.equal(existsSync(join(agyDir, "agents")), false, "Antigravity install must not have agents/");
  assert.ok(existsSync(join(agyDir, "docs", "harness", "briefs", "poteto-agent.md")));
  assert.ok(existsSync(join(agyDir, "docs", "harness", "orca.md")));
  assert.ok(readFileSync(join(agyDir, "docs", "harness", "orca.md"), "utf8").includes("orca worktree rm") || readFileSync(join(agyDir, "docs", "harness", "orca.md"), "utf8").includes("ORCA worktree rm"));
  assert.ok(existsSync(join(agyDir, "skills", "pstack-swarm", "SKILL.md")));
  assert.equal(existsSync(join(agyDir, "skills", "swarm")), false, "Antigravity must rename swarm to pstack-swarm");
  assert.ok(existsSync(join(agyDir, "skills", "deslop", "SKILL.md")), "Antigravity must bundle deslop");
  assert.ok(existsSync(join(agyDir, "skills", "sop", "SKILL.md")), "Antigravity must keep custom /sop");
  assert.equal(readFileSync(join(agyDir, "rules", "AGENTS.md"), "utf8"), customAgyRules);
  assert.equal(
    readlinkSync(join(home, ".gemini", "config", "skills", "deslop")),
    join(agyDir, "skills", "deslop"),
  );
  assert.equal(
    readFileSync(join(home, ".gemini", "config", "skills", "my-custom-skill", "SKILL.md"), "utf8"),
    "user agy skill\n",
  );

  // 4. Claude Code & Codex assertions: user skill preserved, deslop & sop installed, Codex openai.yaml written
  assert.equal(readFileSync(join(home, ".claude", "skills", "tdd", "SKILL.md"), "utf8"), "user claude tdd\n");
  assert.ok(existsSync(join(home, ".claude", "skills", "deslop", "SKILL.md")));
  assert.ok(existsSync(join(home, ".claude", "skills", "sop", "SKILL.md")));
  assert.ok(existsSync(join(home, ".agents", "skills", "deslop", "SKILL.md")));
  assert.ok(existsSync(join(home, ".agents", "skills", "poteto-mode", "agents", "openai.yaml")));
  assert.equal(existsSync(join(home, ".agents", "skills", "deslop", "agents", "openai.yaml")), false);
  assert.ok(existsSync(join(home, ".claude", "skills", "retired-temp-skill", "SKILL.md")));
  assert.ok(existsSync(join(home, ".agents", "skills", "retired-temp-skill", "SKILL.md")));
  assert.equal(lstatSync(join(home, ".gemini", "config", "skills", "retired-temp-skill")).isSymbolicLink(), true);

  // 5. Doctor passes on clean install
  const healthy = doctor({ home });
  assert.equal(healthy.ok, true, `Expected doctor ok, got issues: ${healthy.issues.join("; ")}`);

  // 6. Doctor catches forbidden Antigravity agents/ dir
  mkdirSync(join(agyDir, "agents"), { recursive: true });
  const badQuota = doctor({ home });
  assert.equal(badQuota.ok, false);
  assert.ok(badQuota.issues.some((m) => m.includes("forbidden agents/")));
  rmSync(join(agyDir, "agents"), { recursive: true, force: true });

  // 7. Upgrade refreshes automatically and prunes retired skill across all three hosts
  const nextPayload = join(root, "payload-next");
  cpSync(join(ORCA_DIR, "payload"), nextPayload, { recursive: true });
  const nextVersion = readFileSync(join(nextPayload, "VERSION"), "utf8").replace(/^pstack .+/, "pstack 99.0.0");
  writeFileSync(join(nextPayload, "VERSION"), nextVersion, "utf8");

  const refreshed = refreshInstalled({ home, payload: nextPayload });
  assert.ok(refreshed, "newer VERSION must trigger refreshInstalled");
  assert.equal(status({ home }).version, nextVersion.trim());
  assert.equal(existsSync(join(home, ".claude", "skills", "retired-temp-skill")), false);
  assert.equal(existsSync(join(home, ".agents", "skills", "retired-temp-skill")), false);
  assert.equal(existsSync(join(home, ".gemini", "config", "skills", "retired-temp-skill")), false);
  assert.equal(readFileSync(join(agyDir, "rules", "AGENTS.md"), "utf8"), customAgyRules);
  assert.equal(readFileSync(join(home, ".claude", "skills", "tdd", "SKILL.md"), "utf8"), "user claude tdd\n");
  assert.equal(doctor({ home }).ok, true);

  // 8. CLI smoke test
  const cli = spawnSync("node", [join(ORCA_DIR, "cli.mjs"), "doctor", "--home", home, "--json"], { encoding: "utf8" });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(JSON.parse(cli.stdout).ok, true);

  // 9. Uninstall cleans managed entries while preserving user files, custom rules, and orca-models.md
  const removed = uninstall({ home, payload: nextPayload });
  assert.equal(removed.keptModels, true);
  assert.equal(removed.keptAgyRules, true);
  assert.equal(refreshInstalled({ home, payload: nextPayload }), null);
  assert.equal(readFileSync(join(agyDir, "rules", "AGENTS.md"), "utf8"), customAgyRules);
  assert.equal(readFileSync(orcaModelsPath(home), "utf8").includes("claude-opus-5-5-high-fast"), true);
  assert.equal(readFileSync(join(home, ".claude", "skills", "tdd", "SKILL.md"), "utf8"), "user claude tdd\n");
  assert.equal(readFileSync(join(home, ".agents", "skills", "my-codex-skill", "SKILL.md"), "utf8"), "user codex skill\n");
  assert.equal(existsSync(join(home, ".claude", "skills", "deslop")), false);
  assert.equal(existsSync(join(home, ".agents", "skills", "deslop")), false);

  console.log("test-orca-plugin: ALL ASSERTIONS PASSED");
} finally {
  rmSync(root, { recursive: true, force: true });
}
