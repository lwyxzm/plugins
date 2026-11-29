#!/usr/bin/env node

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import {
  AGY_OUT,
  analyzePstack,
  antigravityQuotaProblems,
  buildAntigravityFiles,
  OUT,
  PSTACK,
  ROOT,
  walk,
} from "./generate-pstack-agy.mjs";

const ADAPTER = "docs/harness/antigravity.md";

function build(pstack = PSTACK) {
  const analysis = analyzePstack(pstack);
  assert.equal(analysis.problems.length, 0, `Unexpected analysis problems: ${analysis.problems.join("; ")}`);
  return buildAntigravityFiles({
    pstack,
    skills: analysis.skills,
    classes: analysis.classes,
    users: analysis.users,
  });
}

function withFile(files, path, edit) {
  const next = new Map(files);
  const current = files.get(path)?.bytes.toString("utf8") ?? "";
  next.set(path, { bytes: Buffer.from(edit(current), "utf8"), executable: false });
  return next;
}

function expectProblem(files, pattern, label) {
  const problems = antigravityQuotaProblems(files);
  assert.ok(
    problems.some((p) => pattern.test(p)),
    `${label}: expected problem matching ${pattern}, got ${JSON.stringify(problems)}`,
  );
}

const files = build();
assert.deepEqual(antigravityQuotaProblems(files), [], "Real Antigravity build must pass quota guard");

// 1. Negative mutations against antigravityQuotaProblems
expectProblem(withFile(files, "agents/poteto-agent.md", () => "# Poteto\n"), /agents\/ directory/, "top-level agents/");
expectProblem(withFile(files, "docs/harness/agents/poteto-agent.md", () => "# Poteto\n"), /agents\/ directory/, "nested agents/");
expectProblem(
  withFile(files, "docs/harness/briefs/extra.md", () => '---\nname: extra\n"commandExecutionPolicy": auto\n---\n# Extra\n'),
  /custom-agent frontmatter/,
  "quoted custom-agent frontmatter key",
);
expectProblem(
  withFile(files, "docs/harness/briefs/poteto-agent.md", (t) => `---\nname: poteto-agent\n---\n${t}`),
  /must not contain YAML frontmatter/,
  "plain frontmatter on brief",
);
expectProblem(
  withFile(files, ADAPTER, (t) => `${t}\nUse \`TypeName: 'poteto-agent'\`.\n`),
  /non-built-in Antigravity subagent type "poteto-agent"/,
  "single-quoted custom TypeName",
);
expectProblem(
  withFile(files, ADAPTER, (t) => `${t}\nUse \`type_name="custom.worker"\`.\n`),
  /non-built-in Antigravity subagent type "custom\.worker"/,
  "arbitrary custom workflow type_name",
);
expectProblem(
  withFile(files, ADAPTER, (t) => t.replace("Never call `define_subagent`.", "Always use `define_subagent` when unregistered.")),
  /mentions define_subagent outside an explicit prohibition/,
  "affirmative define_subagent inside quota section",
);
expectProblem(
  withFile(files, "docs/harness/orca.md", (t) => `${t}\nNever use custom agents; always use \`define_subagent\`.\n`),
  /mentions define_subagent outside an explicit prohibition/,
  "semicolon-separated affirmative define_subagent",
);
expectProblem(
  withFile(files, "docs/harness/orca.md", (t) => `${t}\nRegister it with \`define_subagent\`.\n`),
  /mentions define_subagent outside an explicit prohibition/,
  "affirmative define_subagent in second doc",
);
{
  const withoutOrca = new Map(files);
  withoutOrca.delete("docs/harness/orca.md");
  expectProblem(withoutOrca, /missing Orca overlay/, "missing orca.md");
}

// Harmless fenced YAML example in a Markdown body must not false-positive as frontmatter
assert.deepEqual(
  antigravityQuotaProblems(
    withFile(files, "docs/harness/orca.md", (t) => `${t}\n\`\`\`yaml\nsubagent: true\n\`\`\`\n`),
  ),
  [],
  "Fenced YAML body example must not trigger frontmatter error",
);
// Plainly worded prohibition in another doc is allowed
assert.deepEqual(
  antigravityQuotaProblems(
    withFile(files, "docs/harness/orca.md", (t) => `${t}\nNever call \`define_subagent\` in Antigravity.\n`),
  ),
  [],
  "Explicit prohibition of define_subagent in a second doc must be accepted",
);

// 2. Positive checks on generated trees on disk
assert.equal(existsSync(join(AGY_OUT, "agents")), false, "harness/pstack/antigravity/agents must not exist");
for (const absPath of walk(AGY_OUT)) {
  const rel = relative(AGY_OUT, absPath);
  assert.equal(rel.split("/").includes("agents"), false, `Forbidden agents segment in Antigravity tree: ${rel}`);
}
for (const brief of ["docs/harness/briefs/poteto-agent.md", "docs/harness/briefs/comment-sicko.md"]) {
  const full = join(AGY_OUT, brief);
  assert.ok(existsSync(full), `Missing generated brief ${brief}`);
  assert.equal(/^---\r?\n/.test(readFileSync(full, "utf8")), false, `Brief must not have frontmatter: ${brief}`);
}

const sourceOrca = readFileSync(join(PSTACK, "docs/harness/orca.md"), "utf8");
for (const [host, adapterRel] of [
  ["antigravity", "docs/harness/antigravity.md"],
  ["claude-code", "docs/harness/claude-code.md"],
  ["codex", "docs/harness/codex.md"],
]) {
  const hostDir = join(OUT, host);
  const shippedOrca = readFileSync(join(hostDir, "docs/harness/orca.md"), "utf8");
  assert.equal(shippedOrca, sourceOrca, `${host}: docs/harness/orca.md must match source byte-for-byte`);
  const adapterText = readFileSync(join(hostDir, adapterRel), "utf8");
  assert.ok(adapterText.includes("./orca.md"), `${host}: ${adapterRel} must link ./orca.md`);
  assert.equal(existsSync(join(hostDir, "docs/harness/t3-code.md")), false, `${host}: t3-code.md must be removed`);
  assert.equal(existsSync(join(hostDir, "docs/harness/t3-skill-map.md")), false, `${host}: t3-skill-map.md must be removed`);
  assert.equal(existsSync(join(hostDir, "docs/harness/sync-t3-skills.py")), false, `${host}: sync-t3-skills.py must be removed`);
}

for (const dir of [join(PSTACK, "agents"), join(OUT, "claude-code", "agents"), join(OUT, "codex", "agents")]) {
  assert.ok(existsSync(join(dir, "poteto-agent.md")), `Missing poteto-agent.md in ${dir}`);
  assert.ok(existsSync(join(dir, "comment-sicko.md")), `Missing comment-sicko.md in ${dir}`);
}

// 3. End-to-end generator + Python parity mutation tests in temp dir
const stage = mkdtempSync(join(tmpdir(), "pstack-agy-quota-"));
try {
  // Generator refuses quoted custom-agent frontmatter in source skill before transformation
  const badPstack = join(stage, "pstack");
  cpSync(PSTACK, badPstack, { recursive: true });
  const broSkill = join(badPstack, "skills", "bro", "SKILL.md");
  writeFileSync(broSkill, readFileSync(broSkill, "utf8").replace("---\n", '---\n"commandExecutionPolicy": auto\n'));
  assert.throws(() => build(badPstack), /custom-agent frontmatter/, "Generator must reject quoted custom-agent frontmatter in skills");

  // Python parity catches an empty agents/ directory and custom frontmatter on disk
  const fakeRoot = join(stage, "repo");
  cpSync(PSTACK, join(fakeRoot, "pstack"), { recursive: true });
  cpSync(OUT, join(fakeRoot, "harness", "pstack"), { recursive: true });
  const runPyGuard = () =>
    spawnSync(
      "python3",
      [
        "-I",
        "-c",
        "import importlib.util, json, sys\n" +
          "from pathlib import Path\n" +
          "spec = importlib.util.spec_from_file_location('parity', sys.argv[1])\n" +
          "mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)\n" +
          "print(json.dumps(mod.check_antigravity_and_orca(Path(sys.argv[2]))))",
        join(ROOT, "scripts", "check-pstack-parity.py"),
        fakeRoot,
      ],
      { encoding: "utf8" },
    );

  const clean = runPyGuard();
  assert.equal(clean.status, 0, clean.stderr);
  assert.deepEqual(JSON.parse(clean.stdout), [], "Python guard must accept clean trees");

  mkdirSync(join(fakeRoot, "harness", "pstack", "antigravity", "agents"), { recursive: true });
  const withEmptyAgents = runPyGuard();
  assert.equal(withEmptyAgents.status, 0, withEmptyAgents.stderr);
  assert.ok(
    JSON.parse(withEmptyAgents.stdout).some((e) => e.includes("forbidden agents path agents")),
    `Python guard must reject empty agents/ dir: ${withEmptyAgents.stdout}`,
  );
} finally {
  rmSync(stage, { recursive: true, force: true });
}

console.log("test-pstack-agy-quota-and-orca: ALL ASSERTIONS PASSED");
