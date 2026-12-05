#!/usr/bin/env node
/**
 * check-design.js — validate a design record and its requirement coverage.
 *
 * Usage:
 *   node tools/verify/check-design.js <design.json> [--flow <flow.json>]
 *   node tools/verify/check-design.js --flow <flow.json> [--require]
 *   node tools/verify/check-design.js <design.json> --flow <flow.json> --freeze
 *
 * The second form derives <name>.design.json next to the flow and skips when the
 * record does not exist, so a repository without design records keeps working.
 * With --require a missing record is an input error (exit 2) instead of a skip.
 * --freeze writes <name>.design.lock.json: the sha256 over the normative fields.
 *
 * Design record path: business/flows/<name>.design.json
 * Shape and rules: docs/design-record.md
 *
 * Two schemas are accepted. A record with "schema_version": 2 is checked against
 * the v2 rules (criterion, candidates, decision axes, freeze lock); a record
 * without that field is a v1 record and keeps the v1 rules unchanged.
 *
 * Exit codes: 0 pass/skip, 1 at least one violation, 2 input error or blocked.
 * Output stays ASCII so a non-UTF-8 console code page cannot garble the evidence.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const LANES = new Set(["pad", "ps1", "py"]);
const TRIGGERS = new Set(["manual", "schedule", "file"]);
const FAILURE_KINDS = new Set(["branch", "guard", "early-exit"]);
const STATE_KINDS = new Set(["run-timestamp-dir", "state-ledger", "idempotency-key", "none"]);
// A null vocabulary means the axis is open: any non-empty axis_value is accepted.
const AXIS_VOCAB = new Map([
  ["lane", new Set(["pad", "ps1", "py"])],
  ["trigger", new Set(["manual", "schedule", "file"])],
  ["data-source", null],
  ["failure-handling", new Set(["branch", "guard", "early-exit"])],
  ["state-marker", new Set(["run-timestamp-dir", "state-ledger", "idempotency-key", "none"])],
  ["side-effect-placement", new Set(["guard-confirmation", "guard-dryrun", "out-of-scope"])],
]);
// Everything the design actually decides goes into the lock: the option space, the
// ranking order and the mapping are design too, not commentary.
const NORMATIVE_FIELDS = ["requirements", "design_criteria", "candidates", "rule_order", "rule", "selected_design", "mapping"];
// Acceptance checks of these types fail when the artifact is missing, so they are
// falsifiable on their own. Any other type (exit code, branch, dialog) can pass
// vacuously and therefore needs an explicit falsifier case.
const ARTIFACT_CHECK_TYPES = new Set(["fileExists", "globNewerThan", "json", "jsonl", "pair", "logState"]);
// Phase 3 flips this to true once business/flows/*.design.json are migrated to v2.
// Until then a v1 record is reported as a warning so a legal record never blocks.
const BLOCK_V1_AT_ADMISSION = false;
// Keep this predicate in step with tools/pad-robin/eval-flow.js failurePath.
const EXTERNAL_CALL_RE =
  /^(Outlook\.|Excel\.|SAP\.|FTP\.|Web\.|WebAutomation\.|Scripting\.(RunDOSCommand|RunVBScript|RunPowershellScript))/i;

function ascii(value) {
  return String(value).replace(/[^\x20-\x7E]/g, (ch) => "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0"));
}

function line(text) {
  process.stdout.write(ascii(text) + "\n");
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim() !== "";
}

function stringList(value) {
  return Array.isArray(value) ? value.map((x) => String(x)) : [];
}

function parseArgs(argv) {
  let designPath = null;
  let flowPath = null;
  let require = false;
  let freeze = false;
  let deriveAxes = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--flow") {
      flowPath = argv[++i] || null;
    } else if (arg === "--require") {
      require = true;
    } else if (arg === "--freeze") {
      freeze = true;
    } else if (arg === "--derive-axes") {
      deriveAxes = true;
    } else if (arg === "--help" || arg === "-h") {
      return { help: true };
    } else if (!designPath) {
      designPath = arg;
    } else {
      return { error: `unexpected argument: ${arg}` };
    }
  }
  return { designPath, flowPath, require, freeze, deriveAxes };
}

function resolveFlowPath(designPath, declared) {
  if (!declared) return null;
  if (typeof declared !== "string") return null;
  const candidates = [path.resolve(process.cwd(), declared), path.resolve(path.dirname(designPath), declared)];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function findRepoRoot(startPath) {
  let dir = path.resolve(path.dirname(startPath));
  for (;;) {
    if (fs.existsSync(path.join(dir, "package.json"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return process.cwd();
    dir = parent;
  }
}

function lockPathFor(designPath) {
  if (/\.design\.json$/i.test(designPath)) return designPath.replace(/\.design\.json$/i, ".design.lock.json");
  return designPath + ".lock.json";
}

function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") {
    return (
      "{" +
      Object.keys(value)
        .sort()
        .map((key) => JSON.stringify(key) + ":" + canonical(value[key]))
        .join(",") +
      "}"
    );
  }
  return JSON.stringify(value === undefined ? null : value);
}

function designHash(doc) {
  const payload = {};
  for (const field of NORMATIVE_FIELDS) payload[field] = doc[field] === undefined ? null : doc[field];
  return "sha256:" + crypto.createHash("sha256").update(canonical(payload)).digest("hex");
}

function loadLedger(designPath) {
  const ledgerPath = path.join(path.dirname(designPath), "..", "decisions.jsonl");
  const records = new Map();
  const exists = fs.existsSync(ledgerPath);
  if (exists) {
    for (const raw of fs.readFileSync(ledgerPath, "utf8").split(/\r?\n/)) {
      const text = raw.trim();
      if (!text) continue;
      let rec = null;
      try {
        rec = JSON.parse(text);
      } catch (e) {
        continue; // an unreadable row is not a record
      }
      if (rec && typeof rec.id === "string" && rec.id) records.set(rec.id, rec);
    }
  }
  return { ledgerPath, exists, records };
}

// ---------------------------------------------------------------------------
// v1 rules. Unchanged: a record without schema_version keeps validating here.
// ---------------------------------------------------------------------------

function validateV1(doc, designPath, flowOverride) {
  const failures = [];
  const fail = (code, detail) => failures.push(`${code}: ${detail}`);

  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    fail("DESIGN_INVALID", "top level must be a JSON object");
    return failures;
  }

  // Requirements: every clause needs a stable id and readable text.
  const requirements = Array.isArray(doc.requirements) ? doc.requirements : [];
  if (requirements.length === 0) fail("REQUIREMENTS_EMPTY", "requirements[] must contain at least one clause");
  const reqIds = new Set();
  for (const [i, r] of requirements.entries()) {
    if (!r || typeof r !== "object") {
      fail("REQUIREMENT_INVALID", `requirements[${i}] must be an object`);
      continue;
    }
    if (!isNonEmptyString(r.id)) fail("REQUIREMENT_ID_MISSING", `requirements[${i}].id`);
    else if (reqIds.has(r.id)) fail("REQUIREMENT_ID_DUPLICATE", `requirements[${i}].id=${r.id}`);
    else reqIds.add(r.id);
    if (!isNonEmptyString(r.text)) fail("REQUIREMENT_TEXT_MISSING", `requirements[${i}] (${r.id || "?"})`);
  }

  // Mapping: every clause must point at a node, an acceptance check, or both.
  const mapping = Array.isArray(doc.mapping) ? doc.mapping : [];
  if (mapping.length === 0) fail("MAPPING_EMPTY", "mapping[] must contain at least one entry");
  const mappedClauses = new Set();
  const mappedNodes = [];
  for (const [i, m] of mapping.entries()) {
    if (!m || typeof m !== "object") {
      fail("MAPPING_INVALID", `mapping[${i}] must be an object`);
      continue;
    }
    if (!isNonEmptyString(m.clause)) {
      fail("MAPPING_CLAUSE_MISSING", `mapping[${i}].clause`);
      continue;
    }
    if (!reqIds.has(m.clause)) fail("MAPPING_UNKNOWN_CLAUSE", `mapping[${i}].clause=${m.clause}`);
    mappedClauses.add(m.clause);
    const nodes = stringList(m.nodes);
    const acceptance = stringList(m.acceptance);
    if (nodes.length === 0 && acceptance.length === 0) {
      fail("MAPPING_TARGET_MISSING", `mapping[${i}] (${m.clause}) has neither nodes nor acceptance`);
    }
    mappedNodes.push(...nodes);
  }
  for (const id of reqIds) {
    if (!mappedClauses.has(id)) {
      const text = (requirements.find((r) => r && r.id === id) || {}).text || "";
      fail("CLAUSE_UNMAPPED", `${id} "${text}"`);
    }
  }

  // Lane: a recorded choice and a reason, not just a label.
  const lane = doc.lane;
  if (!lane || typeof lane !== "object" || Array.isArray(lane)) {
    fail("LANE_MISSING", "lane{} is required");
  } else {
    if (!LANES.has(lane.choice)) {
      fail("LANE_CHOICE_INVALID", `lane.choice=${JSON.stringify(lane.choice)} (expected pad|ps1|py)`);
    }
    if (!isNonEmptyString(lane.reason)) fail("LANE_REASON_MISSING", "lane.reason");
  }

  // Failure paths: recorded per external node, with the handling strategy.
  const failurePaths = Array.isArray(doc.failure_paths) ? doc.failure_paths : [];
  if (!Array.isArray(doc.failure_paths)) fail("FAILURE_PATHS_INVALID", "failure_paths must be an array");
  const recordedFailureNodes = new Set();
  for (const [i, f] of failurePaths.entries()) {
    if (!f || typeof f !== "object") {
      fail("FAILURE_PATH_INVALID", `failure_paths[${i}] must be an object`);
      continue;
    }
    if (!isNonEmptyString(f.node)) fail("FAILURE_PATH_NODE_MISSING", `failure_paths[${i}].node`);
    else recordedFailureNodes.add(String(f.node));
    if (!FAILURE_KINDS.has(f.kind)) {
      fail("FAILURE_PATH_KIND_INVALID", `failure_paths[${i}].kind=${JSON.stringify(f.kind)} (expected branch|guard|early-exit)`);
    }
    if (!isNonEmptyString(f.on_failure)) fail("FAILURE_PATH_HANDLER_MISSING", `failure_paths[${i}].on_failure`);
  }

  // State design: what tells this run apart from the previous one.
  const stateMarkers = Array.isArray(doc.state_markers) ? doc.state_markers : [];
  if (!Array.isArray(doc.state_markers)) fail("STATE_MARKERS_INVALID", "state_markers must be an array");
  for (const [i, s] of stateMarkers.entries()) {
    if (!s || typeof s !== "object") {
      fail("STATE_MARKER_INVALID", `state_markers[${i}] must be an object`);
      continue;
    }
    if (!isNonEmptyString(s.name)) fail("STATE_MARKER_NAME_MISSING", `state_markers[${i}].name`);
    if (!STATE_KINDS.has(s.kind)) {
      fail("STATE_MARKER_KIND_INVALID", `state_markers[${i}].kind=${JSON.stringify(s.kind)}`);
    }
    if (!isNonEmptyString(s.where)) fail("STATE_MARKER_WHERE_MISSING", `state_markers[${i}].where`);
  }

  // Rejected alternatives: the design rationale that a later reviewer needs.
  const rejected = Array.isArray(doc.rejected_alternatives) ? doc.rejected_alternatives : [];
  if (!Array.isArray(doc.rejected_alternatives)) {
    fail("REJECTED_ALTERNATIVES_INVALID", "rejected_alternatives must be an array");
  }
  for (const [i, r] of rejected.entries()) {
    if (!r || typeof r !== "object") {
      fail("REJECTED_ALTERNATIVE_INVALID", `rejected_alternatives[${i}] must be an object`);
      continue;
    }
    if (!isNonEmptyString(r.option)) fail("REJECTED_OPTION_MISSING", `rejected_alternatives[${i}].option`);
    if (!isNonEmptyString(r.reason)) fail("REJECTED_REASON_MISSING", `rejected_alternatives[${i}].reason`);
  }

  // Optional flow cross-check: mapped nodes exist, and every external call has
  // a recorded failure path. This is where the record stops being prose.
  const declaredFlow = flowOverride || doc.flow;
  if (declaredFlow && !isNonEmptyString(declaredFlow)) fail("FLOW_INVALID", "flow must be a path string");
  const flowPath = resolveFlowPath(designPath, declaredFlow);
  if (declaredFlow && isNonEmptyString(declaredFlow) && !flowPath) fail("FLOW_NOT_FOUND", declaredFlow);
  if (flowPath) {
    let flow;
    try {
      flow = JSON.parse(fs.readFileSync(flowPath, "utf8"));
    } catch (e) {
      fail("FLOW_INVALID", `${flowPath}: ${e.message}`);
      return failures;
    }
    const nodeIds = new Set((flow.nodes || []).map((n) => String(n.id)));
    for (const id of mappedNodes) {
      if (!nodeIds.has(String(id))) fail("MAPPING_NODE_UNKNOWN", `mapping references node ${id}, not present in ${flowPath}`);
    }
    for (const id of recordedFailureNodes) {
      if (!nodeIds.has(String(id))) {
        fail("FAILURE_PATH_NODE_UNKNOWN", `failure_paths references node ${id}, not present in ${flowPath}`);
      }
    }
    for (const n of flow.nodes || []) {
      if (!EXTERNAL_CALL_RE.test(String(n.pad_hint || ""))) continue;
      if (!recordedFailureNodes.has(String(n.id))) {
        fail("FAILURE_PATH_UNRECORDED", `external node ${n.id} (${n.pad_hint}) has no failure_paths entry`);
      }
    }
  }

  return failures;
}

// ---------------------------------------------------------------------------
// v2 rules. See docs/design-record.md sections 3-9.
// ---------------------------------------------------------------------------

function evidenceSourceProblem(source, repoRoot) {
  if (!isNonEmptyString(source)) return "no source";
  const value = source.trim();
  if (/^https?:\/\//i.test(value)) return null;
  if (value.startsWith("#")) return null;
  const repoPath = value.split("#")[0];
  if (!repoPath) return "no source";
  if (path.isAbsolute(repoPath)) return fs.existsSync(repoPath) ? null : `path not found: ${repoPath}`;
  return fs.existsSync(path.join(repoRoot, repoPath)) ? null : `path not found: ${repoPath}`;
}

// Each axis carries why the flow demands it, so --derive-axes can print the
// list the author has to answer instead of leaving it implicit in here.
function requiredAxes(flow, flowRaw) {
  const axes = [{ axis: "lane", reason: "every flow runs in some lane; the lane is never implied" }];
  const kind = flow && flow.trigger && flow.trigger.kind;
  if (kind && kind !== "manual") axes.push({ axis: "trigger", reason: "trigger.kind=" + kind });
  if (/\{\{\s*config\./i.test(flowRaw || "")) axes.push({ axis: "data-source", reason: "the flow reads {{config.KEY}} values" });
  const nodes = (flow && flow.nodes) || [];
  const external = nodes.filter((n) => EXTERNAL_CALL_RE.test(String((n && n.pad_hint) || "")));
  if (external.length > 0) {
    axes.push({ axis: "failure-handling", reason: "external call(s) on node(s) " + external.map((n) => n.id).join(", ") });
  }
  const risky = nodes.filter((n) => n && n.reversible === false);
  if (risky.length > 0) {
    axes.push({ axis: "side-effect-placement", reason: "reversible=false on node(s) " + risky.map((n) => n.id).join(", ") });
  }
  return axes;
}

function validateV2(doc, designPath, flowOverride, options) {
  const failures = [];
  const blocked = [];
  const warnings = [];
  const admission = !!(options && options.admission);
  const fail = (code, detail) => failures.push(`${code}: ${detail}`);
  const block = (code, detail) => blocked.push(`${code}: ${detail}`);
  const warn = (code, detail) => warnings.push(`${code}: ${detail}`);

  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    fail("DESIGN_INVALID", "top level must be a JSON object");
    return { failures, blocked, warnings };
  }

  const repoRoot = findRepoRoot(designPath);
  const ledger = loadLedger(designPath);
  const decisionProblem = (id) => {
    const rec = ledger.records.get(id);
    if (!rec) return ledger.exists ? `decision_id=${id} not found in ${ledger.ledgerPath}` : `ledger not found: ${ledger.ledgerPath}`;
    if (rec.class !== "design" || rec.decided_by !== "user") {
      return `decision_id=${id} class=${JSON.stringify(rec.class)} decided_by=${JSON.stringify(rec.decided_by)} expected class=design and decided_by=user`;
    }
    return null;
  };

  const criteria = Array.isArray(doc.design_criteria) ? doc.design_criteria : [];
  const criterionIds = new Set();
  for (const [i, c] of criteria.entries()) {
    if (!c || typeof c !== "object" || !isNonEmptyString(c.id)) {
      fail("DESIGN_CRITERION_INVALID", `design_criteria[${i}] needs an id`);
      continue;
    }
    criterionIds.add(c.id);
    if (!["minimize", "maximize", "satisfy"].includes(c.direction)) {
      fail("DESIGN_CRITERION_INVALID", `design_criteria[${i}].direction=${JSON.stringify(c.direction)}`);
    }
  }

  const requirements = Array.isArray(doc.requirements) ? doc.requirements : [];
  if (requirements.length === 0) fail("REQUIREMENTS_EMPTY", "requirements[] must contain at least one clause");
  const reqIds = new Set();
  const candidatesByReq = new Map();
  const axisOffered = new Set();
  const rankedAxes = new Set();
  const directionOf = new Map(criteria.filter((c) => c && isNonEmptyString(c.id)).map((c) => [String(c.id), String(c.direction)]));
  const ruleOrder = Array.isArray(doc.rule_order) ? doc.rule_order.map(String) : null;

  function sketchTokens(sketch) {
    const tokens = new Set();
    for (const line of Array.isArray(sketch) ? sketch : []) {
      for (const word of String(line).toLowerCase().match(/[a-z0-9]+/g) || []) tokens.add(word);
    }
    return tokens;
  }

  function jaccard(a, b) {
    if (a.size === 0 && b.size === 0) return 1;
    let shared = 0;
    for (const token of a) if (b.has(token)) shared += 1;
    return shared / (a.size + b.size - shared);
  }

  function systemKey(c) {
    return Array.isArray(c && c.systems) ? c.systems.map(String).sort().join("|") : "";
  }

  // Turns "the author says this one wins" into "the declared rule computes this one".
  function rankAxis(axis, group, label, waiver) {
    const idsSeen = new Set();
    for (const c of group) {
      const cid = c && isNonEmptyString(c.id) ? String(c.id) : null;
      if (!cid) continue;
      if (idsSeen.has(cid)) {
        fail("CANDIDATE_ID_DUPLICATE", `${label} axis ${axis}: candidate id ${cid} appears twice`);
        return;
      }
      idsSeen.add(cid);
    }
    const chosenList = group.filter((c) => c && c.verdict === "selected");
    const chosen = chosenList.length === 1 ? chosenList[0] : null;
    if (group.length >= 2) {
      if (chosen) {
        const key = systemKey(chosen);
        if (group.every((c) => c && c.lane === chosen.lane && systemKey(c) === key)) {
          warn("CANDIDATE_SET_MONOCULTURE", `${label} axis ${axis}: every candidate uses lane ${chosen.lane} on the same systems`);
        }
      }
      for (let i = 0; i < group.length; i += 1) {
        for (let j = i + 1; j < group.length; j += 1) {
          const a = group[i];
          const b = group[j];
          if (!a || !b || a.lane !== b.lane || systemKey(a) !== systemKey(b)) continue;
          if (jaccard(sketchTokens(a.sketch), sketchTokens(b.sketch)) >= 0.6) {
            fail("CANDIDATES_TOO_SIMILAR", `${label} axis ${axis}: ${a.id} and ${b.id} differ only in wording`);
          }
        }
      }
    }

    if (!ruleOrder || ruleOrder.length === 0) return;
    for (const id of ruleOrder) {
      if (!directionOf.has(id)) fail("RULE_ORDER_UNKNOWN", `${label}.rule_order names ${id}`);
    }
    const ungatedSatisfy = criteria
      .filter((c) => c && c.direction === "satisfy" && isNonEmptyString(c.id) && !ruleOrder.includes(String(c.id)))
      .map((c) => String(c.id));
    if (ungatedSatisfy.length > 0) {
      fail("RULE_ORDER_MISSING_SATISFY", `${label}.rule_order omits hard criteria ${ungatedSatisfy.join(", ")}`);
    }
    let complete = true;
    for (const c of group) {
      const scores = c && c.scores && typeof c.scores === "object" ? c.scores : {};
      for (const id of ruleOrder) {
        const value = scores[id];
        if (typeof value !== "number" || !Number.isFinite(value)) {
          fail("SCORE_MISSING", `${label} ${c.id}: scores.${id}`);
          complete = false;
        }
      }
      if (!isNonEmptyString(c && c.basis)) fail("SCORE_UNEVIDENCED", `${label} ${c.id}.basis`);
    }
    if (!complete) return;

    let pool = group.filter((c) => ruleOrder.every((id) => directionOf.get(id) !== "satisfy" || c.scores[id] === 1));
    for (const id of ruleOrder) {
      if (directionOf.get(id) === "satisfy") continue;
      if (pool.length < 2) break;
      const values = pool.map((c) => c.scores[id]);
      const best = directionOf.get(id) === "minimize" ? Math.min(...values) : Math.max(...values);
      pool = pool.filter((c) => c.scores[id] === best);
    }
    if (pool.length === 0) {
      fail("SELECTION_CONTRADICTS_RULE", `${label} axis ${axis}: no candidate satisfies every hard criterion in rule_order`);
      return;
    }
    if (pool.length > 1) {
      fail("NO_DISCRIMINATING_CRITERION", `${label} axis ${axis}: ${pool.map((c) => c.id).join(", ")} stay tied under rule_order`);
      return;
    }
    const winner = pool[0];
    if (!chosen || chosen.id === winner.id) return;
    const waived = waiver && typeof waiver === "object" && isNonEmptyString(waiver.reason) && isNonEmptyString(waiver.decision_id);
    if (!waived) fail("SELECTION_CONTRADICTS_RULE", `${label} axis ${axis}: rule_order picks ${winner.id}, the record selects ${chosen.id}`);
  }

  for (const [i, r] of requirements.entries()) {
    if (!r || typeof r !== "object") {
      fail("REQUIREMENT_INVALID", `requirements[${i}] must be an object`);
      continue;
    }
    const rid = isNonEmptyString(r.id) ? r.id : `requirements[${i}]`;
    if (!isNonEmptyString(r.id)) fail("REQUIREMENT_ID_MISSING", `requirements[${i}].id`);
    else if (reqIds.has(r.id)) fail("REQUIREMENT_ID_DUPLICATE", `requirements[${i}].id=${r.id}`);
    else reqIds.add(r.id);
    if (!isNonEmptyString(r.text)) fail("REQUIREMENT_TEXT_MISSING", `${rid}`);

    // A criterion is expected but not forced: a requirement the repository cannot
    // verify yet is reported, not rejected. Whether a falsifier is mandatory is
    // decided later, once the flow tells us how its acceptance check can fail.
    const criterion = r.criterion;
    if (!criterion || typeof criterion !== "object" || Array.isArray(criterion)) {
      warn("REQUIREMENT_UNVERIFIED", `${rid} has no criterion{observable, acceptance, falsifier}`);
    } else {
      if (!isNonEmptyString(criterion.observable)) fail("REQUIREMENT_NO_CRITERION", `${rid}.criterion.observable`);
      if (!isNonEmptyString(criterion.acceptance)) fail("CRITERION_ACCEPTANCE_MISSING", `${rid}.criterion.acceptance`);
      const falsifier = criterion.falsifier;
      if (falsifier !== undefined) {
        if (!falsifier || typeof falsifier !== "object" || !isNonEmptyString(falsifier.case)) {
          fail("CRITERION_UNFALSIFIED", `${rid}.criterion.falsifier.case`);
        } else if (!isNonEmptyString(falsifier.given) || !isNonEmptyString(falsifier.when) || !isNonEmptyString(falsifier.then)) {
          fail("CRITERION_UNFALSIFIED", `${rid}.criterion.falsifier needs given/when/then/case`);
        }
      }
    }

    const selectionRule = isNonEmptyString(r.rule) ? r.rule : doc.rule;
    if (!isNonEmptyString(selectionRule)) fail("SELECTION_RULE_MISSING", `${rid}.rule`);

    if (r.decided_by !== undefined) {
      const id = r.decided_by && r.decided_by.decision_id;
      if (!isNonEmptyString(id)) fail("SELECTED_UNKNOWN", `${rid}.decided_by needs a decision_id`);
      else {
        const problem = decisionProblem(id);
        if (problem) block("DECISION_NOT_USER", `${rid}.decided_by ${problem}`);
      }
    }

    if (r.waiver !== undefined) {
      const waiver = r.waiver;
      if (!waiver || typeof waiver !== "object" || !isNonEmptyString(waiver.criterion) || !isNonEmptyString(waiver.reason) || !isNonEmptyString(waiver.decision_id)) {
        fail("WAIVER_MISSING", `${rid}.waiver needs criterion, reason and decision_id`);
      } else {
        const problem = decisionProblem(waiver.decision_id);
        if (problem) block("DECISION_NOT_USER", `${rid}.waiver ${problem}`);
      }
    }

    // The option space usually belongs to the flow, not to one clause: a record may
    // state it once at the top level, and every requirement is then judged against it.
    const candidates = Array.isArray(r.candidates) ? r.candidates : Array.isArray(doc.candidates) ? doc.candidates : [];
    if (r.candidates !== undefined && !Array.isArray(r.candidates)) fail("CANDIDATE_INCOMPLETE", `${rid}.candidates must be an array`);
    if (candidates.length === 0) fail("CANDIDATE_SET_TOO_SMALL", `${rid} has no candidates`);

    const byAxis = new Map();
    const seen = new Set();
    for (const [j, c] of candidates.entries()) {
      const where = `${rid}.candidates[${j}]`;
      if (!c || typeof c !== "object") {
        fail("CANDIDATE_INCOMPLETE", `${where} must be an object`);
        continue;
      }
      if (!isNonEmptyString(c.axis) || !AXIS_VOCAB.has(c.axis)) {
        fail("CANDIDATE_INCOMPLETE", `${where}.axis=${JSON.stringify(c.axis)}`);
        continue;
      }
      axisOffered.add(c.axis);
      const missing = [];
      if (!isNonEmptyString(c.id)) missing.push("id");
      if (!isNonEmptyString(c.axis_value)) missing.push("axis_value");
      if (!LANES.has(c.lane)) missing.push("lane");
      if (!TRIGGERS.has(c.trigger)) missing.push("trigger");
      if (!Array.isArray(c.systems) || c.systems.length === 0) missing.push("systems[]");
      if (!Array.isArray(c.sketch) || c.sketch.length === 0) missing.push("sketch[]");
      if (!Array.isArray(c.evidence) || c.evidence.length === 0) missing.push("evidence[]");
      if (c.verdict !== "selected" && c.verdict !== "rejected") missing.push("verdict");
      if (missing.length > 0) fail("CANDIDATE_INCOMPLETE", `${where} missing ${missing.join(", ")}`);

      const vocab = AXIS_VOCAB.get(c.axis);
      if (isNonEmptyString(c.axis_value) && vocab && !vocab.has(c.axis_value)) {
        fail("CANDIDATE_AXIS_VALUE_INVALID", `${where}.axis_value=${JSON.stringify(c.axis_value)} for axis ${c.axis}`);
      }

      const fingerprint = `${c.axis}|${c.axis_value}|${JSON.stringify(c.sketch || [])}`;
      if (seen.has(fingerprint)) fail("CANDIDATES_NOT_DISTINCT", `${where} repeats axis ${c.axis} value ${c.axis_value} with the same sketch`);
      seen.add(fingerprint);

      for (const [k, e] of (Array.isArray(c.evidence) ? c.evidence : []).entries()) {
        if (!e || typeof e !== "object") {
          fail("EVIDENCE_SOURCE_MISSING", `${where}.evidence[${k}] must be an object`);
          continue;
        }
        if (!isNonEmptyString(e.criterion)) fail("EVIDENCE_SOURCE_MISSING", `${where}.evidence[${k}].criterion`);
        if (!isNonEmptyString(e.observation)) fail("EVIDENCE_SOURCE_MISSING", `${where}.evidence[${k}].observation`);
        const problem = evidenceSourceProblem(e.source, repoRoot);
        if (problem) fail("EVIDENCE_SOURCE_MISSING", `${where}.evidence[${k}] ${problem}`);
      }

      if (c.verdict === "rejected") {
        if (!isNonEmptyString(c.rejected_by)) fail("REJECTION_UNEVIDENCED", `${where}.rejected_by`);
        if (!isNonEmptyString(c.observation)) fail("REJECTION_UNEVIDENCED", `${where}.observation`);
        if (isNonEmptyString(c.rejected_by) && !reqIds.has(c.rejected_by) && !criterionIds.has(c.rejected_by)) {
          fail("REJECTION_CRITERION_UNKNOWN", `${where}.rejected_by=${c.rejected_by}`);
        }
      }

      if (!byAxis.has(c.axis)) byAxis.set(c.axis, []);
      byAxis.get(c.axis).push(c);
    }

    for (const [axis, group] of byAxis) {
      if (group.length < 2) fail("CANDIDATE_SET_TOO_SMALL", `${rid} axis ${axis} has ${group.length} candidate(s)`);
      const selected = group.filter((c) => c && c.verdict === "selected");
      if (selected.length !== 1) {
        fail("SELECTED_UNKNOWN", `${rid} axis ${axis} has ${selected.length} selected candidate(s), expected exactly 1`);
      }
      // Every candidate scoring the same on every cited criterion means no comparison happened.
      if (group.length >= 2) {
        const scored = group.filter((c) => c && c.scores && typeof c.scores === "object");
        if (scored.length === group.length) {
          const keys = new Set();
          for (const c of scored) for (const key of Object.keys(c.scores)) keys.add(key);
          if (keys.size > 0) {
            const signatures = new Set(scored.map((c) => [...keys].map((k) => JSON.stringify(c.scores[k])).join("|")));
            if (signatures.size === 1) fail("NO_DISCRIMINATING_CRITERION", `${rid} axis ${axis}: every candidate scores the same`);
          }
        }
      }
    }
    for (const [axis, group] of byAxis) {
      const key = `${r.candidates ? rid : "record"}|${axis}`;
      if (rankedAxes.has(key)) continue;
      rankedAxes.add(key);
      rankAxis(axis, group, rid, r.waiver);
    }
    candidatesByReq.set(rid, byAxis);
  }

  // Blocking material: a question the user has not answered stops the flow at admission only.
  for (const [i, q] of (Array.isArray(doc.open_questions) ? doc.open_questions : []).entries()) {
    if (!q || q.blocks !== true) continue;
    const detail = `${q.id || `open_questions[${i}]`} "${q.text || ""}"`;
    if (admission) block("OPEN_QUESTION_BLOCKING", detail);
    else warn("OPEN_QUESTION_BLOCKING", `would block at admission: ${detail}`);
  }
  for (const [i, a] of (Array.isArray(doc.assumptions) ? doc.assumptions : []).entries()) {
    if (!a || typeof a !== "object") continue;
    if (a.status === "accepted") {
      if (isNonEmptyString(a.decision_id)) {
        const problem = decisionProblem(a.decision_id);
        if (problem) block("DECISION_NOT_USER", `assumptions[${i}] ${problem}`);
      }
      continue;
    }
    const detail = `${a.id || `assumptions[${i}]`} status=${JSON.stringify(a.status)}`;
    if (admission) block("ASSUMPTION_UNVERIFIED", detail);
    else warn("ASSUMPTION_UNVERIFIED", `would block at admission: ${detail}`);
  }

  // selected_design is a projection of the selected candidates.
  const selectedDesign = doc.selected_design && typeof doc.selected_design === "object" ? doc.selected_design : null;
  if (!selectedDesign) {
    fail("SELECTED_UNKNOWN", "selected_design{} is required");
  } else {
    for (const [axis, value] of Object.entries(selectedDesign)) {
      if (!AXIS_VOCAB.has(axis)) {
        fail("SELECTED_UNKNOWN", `selected_design.${axis} is not a decision axis`);
        continue;
      }
      const groups = [...candidatesByReq.values()].map((m) => m.get(axis)).filter(Boolean);
      const winners = groups.flat().filter((c) => c && c.verdict === "selected");
      if (winners.length === 0) {
        fail("SELECTED_UNKNOWN", `selected_design.${axis} has no selected candidate`);
      } else if (!winners.some((c) => c.axis_value === value)) {
        fail("SELECTED_UNKNOWN", `selected_design.${axis}=${JSON.stringify(value)} but the selected candidate offers ${winners.map((c) => c.axis_value).join("|")}`);
      }
    }
  }

  // Mapping ties each requirement to the artifact.
  const mapping = Array.isArray(doc.mapping) ? doc.mapping : [];
  if (mapping.length === 0) fail("MAPPING_EMPTY", "mapping[] must contain at least one entry");
  const mappedClauses = new Set();
  const mappedWithAcceptance = new Set();
  const mappedNodes = [];
  for (const [i, m] of mapping.entries()) {
    if (!m || typeof m !== "object") {
      fail("MAPPING_INVALID", `mapping[${i}] must be an object`);
      continue;
    }
    if (!isNonEmptyString(m.clause)) {
      fail("MAPPING_CLAUSE_MISSING", `mapping[${i}].clause`);
      continue;
    }
    if (!reqIds.has(m.clause)) fail("MAPPING_UNKNOWN_CLAUSE", `mapping[${i}].clause=${m.clause}`);
    mappedClauses.add(m.clause);
    const nodes = stringList(m.nodes);
    const acceptance = stringList(m.acceptance);
    if (nodes.length === 0 && acceptance.length === 0) {
      fail("MAPPING_TARGET_MISSING", `mapping[${i}] (${m.clause}) has neither nodes nor acceptance`);
    }
    if (acceptance.length > 0) mappedWithAcceptance.add(m.clause);
    mappedNodes.push(...nodes);
  }
  for (const id of reqIds) {
    const req = requirements.find((r) => r && r.id === id) || {};
    const claimsAcceptance = !!(req.criterion && isNonEmptyString(req.criterion.acceptance));
    if (!mappedClauses.has(id)) {
      const text = req.text || "";
      fail("CLAUSE_UNMAPPED", `${id} "${text}"`);
    } else if (!mappedWithAcceptance.has(id)) {
      if (claimsAcceptance) fail("REQUIREMENT_UNMAPPED_TO_ACCEPTANCE", `${id} names an acceptance check but maps only to nodes`);
      else warn("REQUIREMENT_UNVERIFIED", `${id} maps only to nodes; no acceptance check verifies it`);
    }
  }

  // Flow cross-check.
  const declaredFlow = flowOverride || doc.flow;
  const flowPath = resolveFlowPath(designPath, declaredFlow);
  if (declaredFlow && isNonEmptyString(declaredFlow) && !flowPath) fail("FLOW_NOT_FOUND", declaredFlow);
  if (flowPath) {
    let flow = null;
    let flowRaw = "";
    try {
      flowRaw = fs.readFileSync(flowPath, "utf8");
      flow = JSON.parse(flowRaw);
    } catch (e) {
      fail("FLOW_INVALID", `${flowPath}: ${e.message}`);
      return { failures, blocked, warnings };
    }
    const nodeIds = new Set((flow.nodes || []).map((n) => String(n.id)));
    for (const id of mappedNodes) {
      if (!nodeIds.has(String(id))) fail("MAPPING_NODE_UNKNOWN", `mapping references node ${id}, not present in ${flowPath}`);
    }

    const acceptanceNames = new Set(((flow.acceptance && flow.acceptance.checks) || []).map((c) => String(c && c.name)));
    const acceptanceTypes = new Map(((flow.acceptance && flow.acceptance.checks) || []).map((c) => [String(c && c.name), String(c && c.type)]));
    for (const r of requirements) {
      const criterion = r && r.criterion;
      if (!criterion || typeof criterion !== "object" || !isNonEmptyString(criterion.acceptance)) continue;
      const type = acceptanceTypes.get(criterion.acceptance);
      if (!type || ARTIFACT_CHECK_TYPES.has(type)) continue;
      const falsifier = criterion.falsifier;
      const hasCase = !!(falsifier && typeof falsifier === "object" && isNonEmptyString(falsifier.case));
      if (!hasCase) {
        fail("CRITERION_UNFALSIFIED", `${r.id}: acceptance check ${criterion.acceptance} (type ${type}) can pass vacuously; give falsifier.case`);
      }
    }
    for (const r of requirements) {
      if (!r || !r.criterion || !isNonEmptyString(r.criterion.acceptance)) continue;
      if (acceptanceNames.size > 0 && !acceptanceNames.has(r.criterion.acceptance)) {
        fail("CRITERION_ACCEPTANCE_UNKNOWN", `${r.id || "?"}.criterion.acceptance=${r.criterion.acceptance} is not a check in ${flowPath}`);
      }
    }

    const flowName = path.basename(flowPath).replace(/\.json$/i, "");
    const casesPath = path.join(path.dirname(flowPath), "..", "tests", "eval", flowName + ".cases.json");
    const caseIds = new Set();
    if (fs.existsSync(casesPath)) {
      try {
        for (const c of JSON.parse(fs.readFileSync(casesPath, "utf8")).cases || []) {
          if (c && c.id) caseIds.add(String(c.id));
        }
      } catch (e) {
        fail("CRITERION_UNFALSIFIED", `${casesPath}: ${e.message}`);
      }
    }
    for (const r of requirements) {
      const falsifier = r && r.criterion && r.criterion.falsifier;
      if (!falsifier || !isNonEmptyString(falsifier.case)) continue;
      if (!caseIds.has(String(falsifier.case))) {
        fail("CRITERION_UNFALSIFIED", `${r.id || "?"}.criterion.falsifier.case=${falsifier.case} is not a case in ${casesPath}`);
      }
    }

    const recordedFailureNodes = new Set(
      (Array.isArray(doc.failure_paths) ? doc.failure_paths : []).map((f) => (f && f.node !== undefined ? String(f.node) : "")).filter(Boolean)
    );
    for (const n of flow.nodes || []) {
      if (!EXTERNAL_CALL_RE.test(String(n.pad_hint || ""))) continue;
      if (!recordedFailureNodes.has(String(n.id))) {
        fail("FAILURE_PATH_UNRECORDED", `external node ${n.id} (${n.pad_hint}) has no failure_paths entry`);
      }
    }

    for (const { axis } of requiredAxes(flow, flowRaw)) {
      if (!axisOffered.has(axis)) fail("AXIS_UNANSWERED", `axis ${axis} is required by ${flowPath} but no candidate answers it`);
    }

    if (selectedDesign && isNonEmptyString(selectedDesign.trigger) && flow.trigger && isNonEmptyString(flow.trigger.kind)) {
      if (selectedDesign.trigger !== flow.trigger.kind) {
        fail("DESIGN_FLOW_MISMATCH", `selected_design.trigger=${selectedDesign.trigger} but the flow declares ${flow.trigger.kind}`);
      }
    }
  }

  // Freeze lock: only admission demands it.
  if (admission) {
    const lockPath = lockPathFor(designPath);
    if (!fs.existsSync(lockPath)) {
      block("DESIGN_LOCK_MISSING", `${lockPath} (run --freeze before generating)`);
    } else {
      let lock = null;
      try {
        lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
      } catch (e) {
        block("DESIGN_HASH_STALE", `${lockPath}: ${e.message}`);
      }
      if (lock) {
        const expected = designHash(doc);
        if (String(lock.hash) !== expected) {
          block("DESIGN_HASH_STALE", `${lockPath} hash=${lock.hash} expected=${expected}`);
        }
      }
    }
  }

  return { failures, blocked, warnings };
}

// Single place that answers one question about a design record and its lock:
// none (no record), v1 (record predates the lock), missing, stale, or ok.
// The generator calls this so "designed before generated" is enforced, not documented.
function checkLock(designPath) {
  if (!fs.existsSync(designPath)) return { status: "none" };
  let record = null;
  try {
    record = JSON.parse(fs.readFileSync(designPath, "utf8"));
  } catch (e) {
    return { status: "invalid", detail: e.message };
  }
  if (!record || record.schema_version !== 2) return { status: "v1" };
  const expected = designHash(record);
  const lockPath = lockPathFor(designPath);
  if (!fs.existsSync(lockPath)) return { status: "missing", hash: expected, lockPath };
  let lock = null;
  try {
    lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
  } catch (e) {
    return { status: "stale", hash: expected, lockPath, detail: e.message };
  }
  if (String(lock && lock.hash) !== expected) {
    return { status: "stale", hash: expected, locked: lock && lock.hash, lockPath };
  }
  return { status: "ok", hash: expected, lockPath };
}
function freezeLock(doc, designPath) {
  const lockPath = lockPathFor(designPath);
  const payload = {
    schema_version: 2,
    hash: designHash(doc),
    frozen_at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    normative_fields: NORMATIVE_FIELDS.slice(),
  };
  fs.writeFileSync(lockPath, JSON.stringify(payload, null, 2) + "\n", "utf8");
  return { lockPath, payload };
}

// --derive-axes: print the decision axes this flow demands, and whether the
// design record next to it already offers a candidate for each one. Reading
// only; it never writes and never decides.
function deriveAxesReport(args) {
  if (!args.flowPath) {
    line("[check-design] --derive-axes requires --flow <flow.json>");
    return 2;
  }
  let flow = null;
  let flowRaw = "";
  try {
    flowRaw = fs.readFileSync(args.flowPath, "utf8");
    flow = JSON.parse(flowRaw);
  } catch (e) {
    line("[check-design] FLOW_INVALID: " + args.flowPath + ": " + e.message);
    return 2;
  }
  const designPath = args.designPath || args.flowPath.replace(/\.json$/i, ".design.json");
  const answered = new Set();
  const hasDesign = fs.existsSync(designPath);
  if (hasDesign) {
    try {
      const doc = JSON.parse(fs.readFileSync(designPath, "utf8"));
      for (const r of Array.isArray(doc.requirements) ? doc.requirements : []) {
        for (const c of Array.isArray(r && r.candidates) ? r.candidates : []) {
          if (c && isNonEmptyString(c.axis)) answered.add(c.axis);
        }
      }
    } catch (e) {
      line("[check-design] DESIGN_INVALID: " + designPath + ": " + e.message);
      return 2;
    }
  }
  const derived = requiredAxes(flow, flowRaw);
  const report = {
    flow: args.flowPath,
    design: hasDesign ? designPath : null,
    axes: derived.map((a) => ({ axis: a.axis, reason: a.reason, answered: answered.has(a.axis) })),
    missing: derived.map((a) => a.axis).filter((axis) => !answered.has(axis)),
  };
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  if (args.require && report.missing.length > 0) {
    line("[check-design] AXIS_UNANSWERED: " + report.missing.join(", "));
    return 2;
  }
  return 0;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    line("usage: node tools/verify/check-design.js <design.json> [--flow <flow.json>]");
    line("       node tools/verify/check-design.js --flow <flow.json> [--require]   # derives <name>.design.json; skips when absent unless --require; with --require it also requires <name>.cases.json");
    line("       node tools/verify/check-design.js <design.json> --flow <flow.json> --freeze   # v2: writes <name>.design.lock.json");
    line("       node tools/verify/check-design.js --derive-axes --flow <flow.json>   # list the axes this flow must answer");
    return 0;
  }
  if (args.error) {
    line(`[check-design] ${args.error}`);
    return 2;
  }

  if (args.deriveAxes) return deriveAxesReport(args);

  let designPath = args.designPath;
  if (!designPath && args.flowPath) {
    designPath = args.flowPath.replace(/\.json$/i, ".design.json");
    if (!fs.existsSync(designPath)) {
      if (args.require) {
        line(`[check-design] DESIGN_RECORD_MISSING: ${args.flowPath}`);
        return 2;
      }
      line(`[check-design] skip: no design record for ${args.flowPath}; admission will block with DESIGN_RECORD_MISSING until it exists`);
      return 0;
    }
  }
  if (!designPath) {
    line("[check-design] usage: node tools/verify/check-design.js <design.json> [--flow <flow.json>]");
    return 2;
  }
  if (!fs.existsSync(designPath)) {
    line(`[check-design] DESIGN_NOT_FOUND: ${designPath}`);
    return 2;
  }

  // --require also demands the flow's design cases: business/flows/<name>.json pairs with
  // business/tests/eval/<name>.cases.json. Paths are derived from the flow path itself, never from cwd.
  if (args.require && args.flowPath) {
    const flowName = path.basename(args.flowPath).replace(/\.json$/i, "");
    const casesPath = path.join(path.dirname(args.flowPath), "..", "tests", "eval", flowName + ".cases.json");
    if (!fs.existsSync(casesPath)) {
      line(`[check-design] DESIGN_CASES_MISSING: ${casesPath}`);
      return 2;
    }
  }

  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(designPath, "utf8"));
  } catch (e) {
    line(`[check-design] DESIGN_INVALID: ${designPath}: ${e.message}`);
    return 2;
  }

  line(`[check-design] ${designPath}`);

  if (args.freeze) {
    if (!doc || doc.schema_version !== 2) {
      line("[check-design] DESIGN_FREEZE_INVALID: --freeze requires a v2 record (schema_version: 2)");
      return 2;
    }
    const result = validateV2(doc, designPath, args.flowPath, { admission: false });
    for (const failure of result.failures) line(`[check-design] ${failure}`);
    for (const warning of result.warnings) line(`[check-design] warn: ${warning}`);
    if (result.failures.length > 0) {
      line(`[check-design] not frozen: ${result.failures.length} violation(s)`);
      return 1;
    }
    const frozen = freezeLock(doc, designPath);
    line(`[check-design] frozen ${frozen.payload.hash} -> ${frozen.lockPath}`);
    return 0;
  }

  const isV2 = doc && doc.schema_version === 2;
  let failures = [];
  let blocked = [];
  let warnings = [];

  if (isV2) {
    const result = validateV2(doc, designPath, args.flowPath, { admission: args.require });
    failures = result.failures;
    blocked = result.blocked;
    warnings = result.warnings;
  } else {
    failures = validateV1(doc, designPath, args.flowPath).concat(checkDesignDecisions(doc, designPath));
    warnings.push("DESIGN_V1_DEPRECATED: no schema_version: 2; migrate the record per docs/design-record.md section 8");
    if (args.require && BLOCK_V1_AT_ADMISSION) blocked.push("DESIGN_V1_DEPRECATED: v1 record blocks admission");
  }

  for (const failure of failures) line(`[check-design] ${failure}`);
  for (const item of blocked) line(`[check-design] ${item}`);
  for (const warning of warnings) line(`[check-design] warn: ${warning}`);

  if (blocked.length > 0) {
    line(`[check-design] blocked: ${blocked.length} blocking issue(s), ${failures.length} violation(s)`);
    return 2;
  }
  if (failures.length === 0) {
    const clauses = Array.isArray(doc.requirements) ? doc.requirements.length : 0;
    line(`[check-design] passed (${clauses} clause(s), all mapped)`);
    return 0;
  }
  line(`[check-design] failed: ${failures.length} violation(s)`);
  return failures.some((f) => f.startsWith("DESIGN_DECISION_NOT_IN_LEDGER:")) ? 2 : 1;
}

/**
 * v1-only helper: decisions[] cited by a record that predates the v2 rules.
 * Kept separate so the v1 path keeps its exact behaviour.
 */
function checkDesignDecisions(doc, designPath) {
  const failures = [];
  if (!doc || !Object.prototype.hasOwnProperty.call(doc, "decisions")) return failures;
  const entries = doc.decisions;
  if (!Array.isArray(entries)) {
    failures.push("DESIGN_DECISION_NOT_IN_LEDGER: decisions must be an array of {decision_id} objects");
    return failures;
  }
  const ledgerPath = path.join(path.dirname(designPath), "..", "decisions.jsonl");
  const ledgerExists = fs.existsSync(ledgerPath);
  const records = new Map();
  if (ledgerExists) {
    for (const raw of fs.readFileSync(ledgerPath, "utf8").split(/\r?\n/)) {
      const text = raw.trim();
      if (!text) continue;
      let rec = null;
      try {
        rec = JSON.parse(text);
      } catch (e) {
        continue; // an unreadable row is not a record
      }
      if (rec && typeof rec.id === "string" && rec.id) records.set(rec.id, rec);
    }
  }
  for (const [index, entry] of entries.entries()) {
    const id = entry && typeof entry === "object" ? entry.decision_id : undefined;
    if (typeof id !== "string" || !id) {
      failures.push(`DESIGN_DECISION_NOT_IN_LEDGER: decisions[${index}] has no string decision_id`);
      continue;
    }
    const rec = records.get(id);
    if (!rec) {
      const why = ledgerExists ? `not found in ${ledgerPath}` : `ledger not found: ${ledgerPath}`;
      failures.push(`DESIGN_DECISION_NOT_IN_LEDGER: decision_id=${id} class=null decided_by=null ${why}`);
      continue;
    }
    if (rec.class !== "design" || rec.decided_by !== "user") {
      failures.push(
        `DESIGN_DECISION_NOT_IN_LEDGER: decision_id=${id} class=${JSON.stringify(rec.class)} decided_by=${JSON.stringify(rec.decided_by)} expected class=design and decided_by=user in ${ledgerPath}`
      );
    }
  }
  return failures;
}

module.exports = { designHash, lockPathFor, checkLock, requiredAxes };

if (require.main === module) {
  process.exit(main());
}
