"use strict";
/**
 * check-design.test.js — one failing fixture per v2 check code.
 *
 * Run: node --test tests/verify/
 * Each test builds a throwaway repository (package.json + business/flows/...),
 * runs tools/verify/check-design.js against it, and asserts on the printed code.
 */

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("node:child_process");

const CHECKER = path.resolve(__dirname, "..", "..", "tools", "verify", "check-design.js");

function makeRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "check-design-"));
  fs.mkdirSync(path.join(root, "business", "flows"), { recursive: true });
  fs.mkdirSync(path.join(root, "business", "tests", "eval"), { recursive: true });
  fs.mkdirSync(path.join(root, "docs"), { recursive: true });
  fs.writeFileSync(path.join(root, "package.json"), "{}\n", "utf8");
  fs.writeFileSync(path.join(root, "docs", "engine-selection.md"), "# engine\n", "utf8");
  fs.writeFileSync(
    path.join(root, "business", "flows", "demo.json"),
    JSON.stringify(
      {
        trigger: { kind: "manual" },
        nodes: [{ id: "1", pad_hint: "System.CopyFile" }],
        acceptance: { checks: [{ name: "out-exists", type: "fileExists" }] },
      },
      null,
      2
    ),
    "utf8"
  );
  fs.writeFileSync(
    path.join(root, "business", "tests", "eval", "demo.cases.json"),
    JSON.stringify({ cases: [{ id: "copy-skipped" }] }, null, 2),
    "utf8"
  );
  return root;
}

function candidate(overrides) {
  return Object.assign(
    {
      id: "C-py",
      axis: "lane",
      axis_value: "py",
      option: "Python entry script",
      lane: "py",
      trigger: "manual",
      systems: ["filesystem"],
      sketch: ["read source", "write target"],
      evidence: [{ criterion: "R1", observation: "no UI step", source: "docs/engine-selection.md#3" }],
      scores: { R1: "pass", "C-runtime": 0 },
      verdict: "selected",
    },
    overrides
  );
}

function baseline() {
  return {
    schema_version: 2,
    flow: "business/flows/demo.json",
    requirements: [
      {
        id: "R1",
        text: "The target file exists after the run",
        criterion: {
          observable: "the target file exists with at least one byte",
          acceptance: "out-exists",
          falsifier: { given: "the source is readable", when: "the copy is skipped", then: "the target is absent", case: "copy-skipped" },
        },
        rule: "satisfy R1, then minimise C-runtime",
        candidates: [
          candidate({}),
          candidate({
            id: "C-ps1",
            axis_value: "ps1",
            option: "PowerShell entry script",
            lane: "ps1",
            sketch: ["Copy-Item source target"],
            evidence: [{ criterion: "R1", observation: "no window is involved", source: "docs/engine-selection.md#3" }],
            scores: { R1: "pass", "C-runtime": 1 },
            verdict: "rejected",
            rejected_by: "C-runtime",
            observation: "adds one runtime and removes none",
          }),
        ],
      },
    ],
    open_questions: [],
    assumptions: [],
    design_criteria: [{ id: "C-runtime", statement: "runtimes added", measure: "count", direction: "minimize" }],
    selected_design: { lane: "py" },
    mapping: [{ clause: "R1", nodes: ["1"], acceptance: ["out-exists"] }],
    failure_paths: [],
    state_markers: [],
  };
}

function write(root, doc) {
  const file = path.join(root, "business", "flows", "demo.design.json");
  fs.writeFileSync(file, JSON.stringify(doc, null, 2), "utf8");
  return file;
}

function run(root, args) {
  const result = spawnSync(process.execPath, [CHECKER, ...args], { cwd: root, encoding: "utf8" });
  return { status: result.status, out: (result.stdout || "") + (result.stderr || "") };
}

const DESIGN = ["business/flows/demo.design.json"];
const FLOW = ["--flow", "business/flows/demo.json"];

test("baseline v2 record passes", () => {
  const root = makeRepo();
  write(root, baseline());
  const r = run(root, [...DESIGN, ...FLOW]);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.out, /passed/);
});

test("v1 record still passes with a deprecation warning", () => {
  const root = makeRepo();
  const doc = baseline();
  delete doc.schema_version;
  doc.lane = { choice: "py", reason: "no UI step" };
  doc.rejected_alternatives = [{ option: "ps1", reason: "adds a runtime" }];
  write(root, doc);
  const r = run(root, [...DESIGN]);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.out, /DESIGN_V1_DEPRECATED/);
});

test("a requirement without a criterion is reported, not rejected", () => {
  const root = makeRepo();
  const doc = baseline();
  delete doc.requirements[0].criterion;
  write(root, doc);
  const r = run(root, [...DESIGN, ...FLOW]);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.out, /REQUIREMENT_UNVERIFIED/);
});

test("CRITERION_UNFALSIFIED when the case is not in the case set", () => {
  const root = makeRepo();
  const doc = baseline();
  doc.requirements[0].criterion.falsifier.case = "no-such-case";
  write(root, doc);
  const r = run(root, [...DESIGN, ...FLOW]);
  assert.match(r.out, /CRITERION_UNFALSIFIED/);
});

test("CRITERION_ACCEPTANCE_UNKNOWN when the check name is absent from the flow", () => {
  const root = makeRepo();
  const doc = baseline();
  doc.requirements[0].criterion.acceptance = "not-a-check";
  write(root, doc);
  const r = run(root, [...DESIGN, ...FLOW]);
  assert.match(r.out, /CRITERION_ACCEPTANCE_UNKNOWN/);
});

test("CANDIDATE_SET_TOO_SMALL when an axis has one candidate", () => {
  const root = makeRepo();
  const doc = baseline();
  doc.requirements[0].candidates.pop();
  write(root, doc);
  const r = run(root, [...DESIGN, ...FLOW]);
  assert.match(r.out, /CANDIDATE_SET_TOO_SMALL/);
});

test("CANDIDATES_NOT_DISTINCT when a candidate is renamed only", () => {
  const root = makeRepo();
  const doc = baseline();
  const clone = JSON.parse(JSON.stringify(doc.requirements[0].candidates[1]));
  clone.id = "C-ps1-b";
  doc.requirements[0].candidates.push(clone);
  write(root, doc);
  const r = run(root, [...DESIGN, ...FLOW]);
  assert.match(r.out, /CANDIDATES_NOT_DISTINCT/);
});

test("CANDIDATE_INCOMPLETE when a candidate has no sketch", () => {
  const root = makeRepo();
  const doc = baseline();
  delete doc.requirements[0].candidates[1].sketch;
  write(root, doc);
  const r = run(root, [...DESIGN, ...FLOW]);
  assert.match(r.out, /CANDIDATE_INCOMPLETE/);
});

test("CANDIDATE_AXIS_VALUE_INVALID for a value outside the closed vocabulary", () => {
  const root = makeRepo();
  const doc = baseline();
  doc.requirements[0].candidates[1].axis_value = "vbscript";
  write(root, doc);
  const r = run(root, [...DESIGN, ...FLOW]);
  assert.match(r.out, /CANDIDATE_AXIS_VALUE_INVALID/);
});

test("REJECTION_UNEVIDENCED when a rejected candidate carries no criterion", () => {
  const root = makeRepo();
  const doc = baseline();
  delete doc.requirements[0].candidates[1].rejected_by;
  write(root, doc);
  const r = run(root, [...DESIGN, ...FLOW]);
  assert.match(r.out, /REJECTION_UNEVIDENCED/);
});

test("REJECTION_CRITERION_UNKNOWN when rejected_by names nothing", () => {
  const root = makeRepo();
  const doc = baseline();
  doc.requirements[0].candidates[1].rejected_by = "C-imaginary";
  write(root, doc);
  const r = run(root, [...DESIGN, ...FLOW]);
  assert.match(r.out, /REJECTION_CRITERION_UNKNOWN/);
});

test("EVIDENCE_SOURCE_MISSING when an evidence source path does not exist", () => {
  const root = makeRepo();
  const doc = baseline();
  doc.requirements[0].candidates[1].evidence[0].source = "docs/missing.md";
  write(root, doc);
  const r = run(root, [...DESIGN, ...FLOW]);
  assert.match(r.out, /EVIDENCE_SOURCE_MISSING/);
});

test("NO_DISCRIMINATING_CRITERION when every candidate scores the same", () => {
  const root = makeRepo();
  const doc = baseline();
  doc.requirements[0].candidates[1].scores = { R1: "pass", "C-runtime": 0 };
  write(root, doc);
  const r = run(root, [...DESIGN, ...FLOW]);
  assert.match(r.out, /NO_DISCRIMINATING_CRITERION/);
});

test("SELECTED_UNKNOWN when an axis has two selected candidates", () => {
  const root = makeRepo();
  const doc = baseline();
  doc.requirements[0].candidates[1].verdict = "selected";
  write(root, doc);
  const r = run(root, [...DESIGN, ...FLOW]);
  assert.match(r.out, /SELECTED_UNKNOWN/);
});

test("AXIS_UNANSWERED when the flow needs an axis no candidate covers", () => {
  const root = makeRepo();
  const flowPath = path.join(root, "business", "flows", "demo.json");
  const flow = JSON.parse(fs.readFileSync(flowPath, "utf8"));
  flow.nodes.push({ id: "2", pad_hint: "Outlook.SendEmail" });
  fs.writeFileSync(flowPath, JSON.stringify(flow, null, 2), "utf8");
  const doc = baseline();
  doc.mapping.push({ clause: "R1", nodes: ["2"], acceptance: ["out-exists"] });
  write(root, doc);
  const r = run(root, [...DESIGN, ...FLOW]);
  assert.match(r.out, /AXIS_UNANSWERED/);
  assert.match(r.out, /failure-handling/);
});

test("OPEN_QUESTION_BLOCKING warns before generation and blocks at admission", () => {
  const root = makeRepo();
  const doc = baseline();
  doc.open_questions = [{ id: "Q1", text: "which mailbox?", blocks: true, owner: "user" }];
  write(root, doc);
  const pregen = run(root, [...DESIGN, ...FLOW]);
  assert.strictEqual(pregen.status, 0, pregen.out);
  assert.match(pregen.out, /warn: OPEN_QUESTION_BLOCKING/);
  const admission = run(root, [...DESIGN, ...FLOW, "--require"]);
  assert.strictEqual(admission.status, 2, admission.out);
  assert.match(admission.out, /OPEN_QUESTION_BLOCKING/);
});

test("DESIGN_LOCK_MISSING at admission, then --freeze satisfies it", () => {
  const root = makeRepo();
  write(root, baseline());
  const missing = run(root, [...DESIGN, ...FLOW, "--require"]);
  assert.strictEqual(missing.status, 2, missing.out);
  assert.match(missing.out, /DESIGN_LOCK_MISSING/);

  const frozen = run(root, [...DESIGN, ...FLOW, "--freeze"]);
  assert.strictEqual(frozen.status, 0, frozen.out);
  assert.match(frozen.out, /frozen sha256:/);

  const admitted = run(root, [...DESIGN, ...FLOW, "--require"]);
  assert.strictEqual(admitted.status, 0, admitted.out);
});

test("DESIGN_HASH_STALE after the record is edited behind the lock", () => {
  const root = makeRepo();
  const doc = baseline();
  write(root, doc);
  assert.strictEqual(run(root, [...DESIGN, ...FLOW, "--freeze"]).status, 0);
  doc.selected_design = { lane: "pad" };
  doc.requirements[0].candidates[0].axis_value = "pad";
  doc.requirements[0].candidates[0].lane = "pad";
  write(root, doc);
  const r = run(root, [...DESIGN, ...FLOW, "--require"]);
  assert.strictEqual(r.status, 2, r.out);
  assert.match(r.out, /DESIGN_HASH_STALE/);
});

test("--derive-axes lists lane and marks it unanswered without a design record", () => {
  const root = makeRepo();
  const r = run(root, ["--derive-axes", "--flow", "business/flows/demo.json"]);
  assert.strictEqual(r.status, 0, r.out);
  const report = JSON.parse(r.out);
  assert.deepStrictEqual(report.axes.map((a) => a.axis), ["lane"]);
  assert.deepStrictEqual(report.missing, ["lane"]);
  assert.strictEqual(report.design, null);
});

test("--derive-axes marks an axis answered when a candidate covers it", () => {
  const root = makeRepo();
  write(root, baseline());
  const r = run(root, ["--derive-axes", "--flow", "business/flows/demo.json"]);
  assert.strictEqual(r.status, 0, r.out);
  const report = JSON.parse(r.out);
  assert.strictEqual(report.axes[0].answered, true);
  assert.deepStrictEqual(report.missing, []);
});

test("--derive-axes --require exits 2 while an axis is unanswered", () => {
  const root = makeRepo();
  const r = run(root, ["--derive-axes", "--require", "--flow", "business/flows/demo.json"]);
  assert.strictEqual(r.status, 2, r.out);
  assert.match(r.out, /AXIS_UNANSWERED/);
});

test("--derive-axes names trigger and failure-handling for a scheduled external flow", () => {
  const root = makeRepo();
  fs.writeFileSync(
    path.join(root, "business", "flows", "demo.json"),
    JSON.stringify(
      {
        trigger: { kind: "schedule" },
        nodes: [
          { id: "1", pad_hint: "Web.DownloadFromUrl" },
          { id: "2", pad_hint: "System.CopyFile" },
        ],
      },
      null,
      2
    ),
    "utf8"
  );
  const r = run(root, ["--derive-axes", "--flow", "business/flows/demo.json"]);
  assert.strictEqual(r.status, 0, r.out);
  const report = JSON.parse(r.out);
  assert.deepStrictEqual(report.axes.map((a) => a.axis), ["lane", "trigger", "failure-handling"]);
  assert.match(report.axes[2].reason, /node\(s\) 1/);
});

test("checkLock walks none, v1, missing, ok and stale", () => {
  const { checkLock } = require(CHECKER);
  const root = makeRepo();
  const designPath = path.join(root, "business", "flows", "demo.design.json");
  assert.strictEqual(checkLock(designPath).status, "none");

  const v1 = baseline();
  delete v1.schema_version;
  fs.writeFileSync(designPath, JSON.stringify(v1), "utf8");
  assert.strictEqual(checkLock(designPath).status, "v1");

  write(root, baseline());
  assert.strictEqual(checkLock(designPath).status, "missing");

  const frozen = run(root, [...DESIGN, ...FLOW, "--freeze"]);
  assert.strictEqual(frozen.status, 0, frozen.out);
  const ok = checkLock(designPath);
  assert.strictEqual(ok.status, "ok");
  assert.match(ok.hash, /^sha256:[0-9a-f]{64}$/);

  const edited = baseline();
  edited.requirements[0].text = "The target file exists after the run, revised";
  write(root, edited);
  assert.strictEqual(checkLock(designPath).status, "stale");
});

test("an artifact acceptance check needs no falsifier", () => {
  const root = makeRepo();
  const doc = baseline();
  delete doc.requirements[0].criterion.falsifier;
  write(root, doc);
  const r = run(root, [...DESIGN, ...FLOW]);
  assert.strictEqual(r.status, 0, r.out);
  assert.doesNotMatch(r.out, /CRITERION_UNFALSIFIED/);
});

test("CRITERION_UNFALSIFIED when the acceptance check can pass vacuously", () => {
  const root = makeRepo();
  const flowPath = path.join(root, "business", "flows", "demo.json");
  const flow = JSON.parse(fs.readFileSync(flowPath, "utf8"));
  flow.acceptance.checks = [{ name: "out-exists", type: "exitCode" }];
  fs.writeFileSync(flowPath, JSON.stringify(flow, null, 2), "utf8");
  const doc = baseline();
  delete doc.requirements[0].criterion.falsifier;
  write(root, doc);
  const r = run(root, [...DESIGN, ...FLOW]);
  assert.strictEqual(r.status, 1, r.out);
  assert.match(r.out, /CRITERION_UNFALSIFIED/);
});

test("a requirement with no acceptance check warns instead of failing", () => {
  const root = makeRepo();
  const doc = baseline();
  doc.mapping[0].acceptance = [];
  delete doc.requirements[0].criterion;
  write(root, doc);
  const r = run(root, [...DESIGN, ...FLOW]);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.out, /REQUIREMENT_UNVERIFIED/);
});

test("SELECTION_CONTRADICTS_RULE when the declared rule picks the other candidate", () => {
  const root = makeRepo();
  const doc = baseline();
  doc.rule_order = ["C-runtime"];
  doc.requirements[0].candidates[0].scores = { "C-runtime": 5 };
  doc.requirements[0].candidates[1].scores = { "C-runtime": 1 };
  doc.requirements[0].candidates[0].basis = "measured: one runtime";
  doc.requirements[0].candidates[1].basis = "measured: two runtimes";
  write(root, doc);
  const r = run(root, [...DESIGN, ...FLOW]);
  assert.strictEqual(r.status, 1, r.out);
  assert.match(r.out, /SELECTION_CONTRADICTS_RULE/);
});

test("SCORE_MISSING when a ranking criterion has no number", () => {
  const root = makeRepo();
  const doc = baseline();
  doc.rule_order = ["C-runtime"];
  delete doc.requirements[0].candidates[1].scores;
  doc.requirements[0].candidates[1].basis = "measured: two runtimes";
  write(root, doc);
  const r = run(root, [...DESIGN, ...FLOW]);
  assert.strictEqual(r.status, 1, r.out);
  assert.match(r.out, /SCORE_MISSING/);
});

test("RULE_ORDER_UNKNOWN when the order names an undefined criterion", () => {
  const root = makeRepo();
  const doc = baseline();
  doc.rule_order = ["C-nope"];
  doc.requirements[0].candidates[0].scores = { "C-nope": 1 };
  doc.requirements[0].candidates[1].scores = { "C-nope": 2 };
  doc.requirements[0].candidates[0].basis = "single runtime";
  doc.requirements[0].candidates[1].basis = "two runtimes";
  write(root, doc);
  const r = run(root, [...DESIGN, ...FLOW]);
  assert.strictEqual(r.status, 1, r.out);
  assert.match(r.out, /RULE_ORDER_UNKNOWN/);
});

test("CANDIDATES_TOO_SIMILAR when two candidates differ only in wording", () => {
  const root = makeRepo();
  const doc = baseline();
  const [first, second] = doc.requirements[0].candidates;
  second.lane = "py";
  second.sketch = [...first.sketch];
  write(root, doc);
  const r = run(root, [...DESIGN, ...FLOW]);
  assert.strictEqual(r.status, 1, r.out);
  assert.match(r.out, /CANDIDATES_TOO_SIMILAR/);
});

test("CANDIDATE_SET_MONOCULTURE is only a warning", () => {
  const root = makeRepo();
  const doc = baseline();
  doc.requirements[0].candidates[1].lane = "py";
  doc.requirements[0].candidates[1].sketch = ["Compress the source into the target"];
  doc.selected_design = { lane: "py" };
  write(root, doc);
  const r = run(root, [...DESIGN, ...FLOW]);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.out, /CANDIDATE_SET_MONOCULTURE/);
});

test("CANDIDATE_ID_DUPLICATE when two candidates on one axis share an id", () => {
  const root = makeRepo();
  const doc = baseline();
  doc.requirements[0].candidates[1].id = "C-py";
  write(root, doc);
  const r = run(root, [...DESIGN, ...FLOW]);
  assert.strictEqual(r.status, 1, r.out);
  assert.match(r.out, /CANDIDATE_ID_DUPLICATE/);
});

test("RULE_ORDER_MISSING_SATISFY when a hard criterion is left out of the order", () => {
  const root = makeRepo();
  const doc = baseline();
  doc.design_criteria.push({ id: "C-no-vbs", statement: "adds no VBS artifact", measure: "boolean", direction: "satisfy" });
  doc.rule_order = ["C-runtime"];
  doc.requirements[0].candidates.forEach((c, i) => {
    c.scores = { "C-runtime": i, "C-no-vbs": 1 };
    c.basis = "measured: runtimes counted";
  });
  write(root, doc);
  const r = run(root, [...DESIGN, ...FLOW]);
  assert.strictEqual(r.status, 1, r.out);
  assert.match(r.out, /RULE_ORDER_MISSING_SATISFY/);
});
