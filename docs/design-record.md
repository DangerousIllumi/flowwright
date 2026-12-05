# Design record (`<name>.design.json`)

A design record turns the design conversation into a reviewable artifact. It lives next to the flow at
`business/flows/<name>.design.json` and is checked by:

```powershell
node tools\verify\check-design.js business\flows\<name>.design.json --flow business\flows\<name>.json
node tools\verify\check-design.js --flow business\flows\<name>.json            # reports "skip" when the record is absent
node tools\verify\check-design.js --flow business\flows\<name>.json --require  # missing record exits 2
node tools\verify\check-design.js --flow business\flows\<name>.json --freeze    # v2, Phase 2: writes <name>.design.lock.json
```

The second form derives `<name>.design.json` and exits 0 with `skip` when the record does not exist, which
keeps the checker usable on a single flow during authoring. Both the `pregen` and the `admit` tiers of
`tools\verify\run-gates.ps1` pass `--require`: a missing record prints `DESIGN_RECORD_MISSING: <flow path>`
and exits 2, so the tier is blocked. Because the generator runs the `pregen` tier itself, a flow without a
design record is never generated — the record has to predate the artifact, not explain it afterwards.

The record is a **decision brief**, not a narrative: for every real choice it must say what must be true, which
options were feasible, what each option costs, which rule picks one, and who accepted that rule. The reasoning
behind the schema is in
[design-first-alternatives-research.md](design-first-alternatives-research.md) sections 3.3–3.5; this document
defines the fields and the rules.

## 1. Schema version and implementation status

`schema_version: 2` is the current schema. A record without a `schema_version` field is a **v1** record: the
checker keeps validating it, prints `DESIGN_V1_DEPRECATED` as a pre-generation warning, and blocks it at
admission until the record is migrated (section 8).

v2 is adopted in the phases of
[design-first-alternatives-research.md section 3.9](design-first-alternatives-research.md#39-adoption-plan),
and `tools\verify\check-design.js` validates `schema_version: 2` today (section 9 lists what the checker
proves). A record without `schema_version` is v1: it keeps validating, prints `DESIGN_V1_DEPRECATED` as a
pre-generation warning, and is blocked at admission until it is migrated (section 8).

## 2. Shape

```json
{
  "schema_version": 2,
  "flow": "business/flows/<name>.json",
  "requirements": [
    {
      "id": "R1",
      "text": "The target file exists and is not empty after the run",
      "criterion": {
        "observable": "the target file exists with at least one byte",
        "acceptance": "target-file-exists",
        "falsifier": {
          "given": "the source file is readable",
          "when": "the copy step is skipped",
          "then": "the target file is absent",
          "case": "copy-skipped"
        }
      },
      "rule": "satisfy every hard criterion, then minimise C-runtime",
      "decided_by": { "decision_id": "D-101" },
      "candidates": [
        {
          "id": "C-py",
          "axis": "lane",
          "axis_value": "py",
          "option": "Python entry script",
          "lane": "py",
          "trigger": "manual",
          "systems": ["filesystem"],
          "sketch": ["read source", "write target"],
          "evidence": [
            {
              "criterion": "R1",
              "observation": "the step has no UI and no window dependency",
              "source": "docs/engine-selection.md#3"
            }
          ],
          "scores": { "R1": "pass", "C-runtime": 0 },
          "verdict": "selected"
        },
        {
          "id": "C-ps1",
          "axis": "lane",
          "axis_value": "ps1",
          "option": "PowerShell entry script",
          "lane": "ps1",
          "trigger": "manual",
          "systems": ["filesystem"],
          "sketch": ["Copy-Item source target"],
          "evidence": [
            {
              "criterion": "R1",
              "observation": "no window, modal dialog or file lock is involved",
              "source": "docs/engine-selection.md#3"
            }
          ],
          "scores": { "R1": "pass", "C-runtime": 1 },
          "verdict": "rejected",
          "rejected_by": "C-runtime",
          "observation": "adds one OS-surface runtime and removes none"
        }
      ],
      "waiver": {
        "criterion": "C-runtime",
        "reason": "the user needs a Windows-only deployment package for this one flow",
        "decision_id": "D-104"
      }
    }
  ],
  "open_questions": [
    { "id": "Q1", "text": "Which mailbox receives the failure notice?", "blocks": true, "owner": "user" }
  ],
  "assumptions": [
    {
      "id": "A1",
      "text": "The source file is written before 06:00 every workday",
      "evidence": "the upstream job runs at 05:30 on the same server",
      "status": "accepted",
      "decision_id": "D-102"
    }
  ],
  "design_criteria": [
    {
      "id": "C-runtime",
      "statement": "runtimes added by this design",
      "measure": "count of runtimes, 0 or 1",
      "direction": "minimize"
    }
  ],
  "selected_design": {
    "lane": "py",
    "trigger": "manual",
    "data-source": "file",
    "failure-handling": "early-exit",
    "state-marker": "none",
    "side-effect-placement": "out-of-scope"
  },
  "mapping": [
    { "clause": "R1", "nodes": ["1", "2"], "acceptance": ["target-file-exists"] }
  ],
  "failure_paths": [
    { "node": "3", "kind": "early-exit", "on_failure": "node 4 writes the error and exits 1" }
  ],
  "state_markers": [],
  "decisions": [{ "decision_id": "D-101" }]
}
```

The example shows one axis to keep it short; a complete record carries at least two candidates for every axis the
flow exhibits, so `selected_design` is backed by candidates for all six keys it uses.

Required top-level fields: `schema_version`, `requirements`, `open_questions`, `assumptions`,
`selected_design`, `mapping`, `failure_paths`, `state_markers`. `flow` is optional but recommended; when present
the checker resolves it and cross-checks node ids. `design_criteria`, `decisions` and `waiver` are optional.
`lane` and `rejected_alternatives` are **not** author-written in v2; see sections 4.3 and 8.

## 3. `requirements[]`

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | Stable clause id, unique in the record (`R1`, `R2`, …) |
| `text` | yes | The requirement in the user's words |
| `criterion` | when the repository can verify it | The executable acceptance test; a requirement the repository cannot verify is reported as `REQUIREMENT_UNVERIFIED` (section 5) |
| `rule` | yes, or once for the record | The selection rule applied to `candidates[]`, in one sentence naming the hard criteria first and the ranking criterion second |
| `decided_by` | when a selection is recorded | `{ "decision_id": "D-00X" }` pointing at a `class=design`, `decided_by=user` row in `business/decisions.jsonl` |
| `candidates` | yes | At least two distinct candidates per axis the requirement touches (section 4) |
| `waiver` | optional | A recorded user override of `rule` (section 6) |

### 3.1 `criterion`

```json
{
  "observable": "the target file exists with at least one byte",
  "acceptance": "target-file-exists",
  "falsifier": {
    "given": "the source file is readable",
    "when": "the copy step is skipped",
    "then": "the target file is absent",
    "case": "copy-skipped"
  }
}
```

- `observable` states what an observer can see after a run. It is one testable sentence, not an adjective or a
  goal ("works correctly" is not an `observable`).
- `acceptance` is the **name** of a check in `flow.acceptance.checks`. The six executable types are `fileExists`,
  `globNewerThan`, `pair`, `json`, `jsonl` and `logState` (`tools/pad-sync/build-acceptance.ps1`).
- `falsifier` is the negative case: `given` / `when` / `then` plus `case`, the id of a case in
  `business/tests/eval/<name>.cases.json`. It is mandatory only when the acceptance check can pass vacuously —
  an exit code, a branch, a dialog that was expected to appear. The six artifact types above fail when the
  artifact is missing, so they carry their own negative case and need no `falsifier`.

## 4. `candidates[]` and the decision axes

When the option space belongs to the flow rather than to one clause — the usual case for `lane`, `trigger`,
`data-source`, `failure-handling`, `state-marker` and `side-effect-placement` — `candidates[]` and `rule` may be
stated once at the top level of the record. Every requirement is then judged against that same set, and the
candidate is not copied ten times.

A candidate is a concrete design for one axis, not a label. `lane`, `trigger`, `systems[]`
and `sketch[]` are mandatory on every candidate; `sketch[]` is the ordered list of steps, short enough to read
and specific enough to become a flow.

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | Unique in the record (`C-<lane>`, `C-<axis>-2`, …) |
| `axis` | yes | One of the six axes below |
| `axis_value` | yes | The value this candidate proposes for `axis`, taken from that axis's closed vocabulary |
| `option` | yes | A name a reviewer recognises |
| `lane` | yes | `pad`, `ps1` or `py` |
| `trigger` | yes | `manual`, `schedule` or `file` |
| `systems` | yes | Non-empty list: `filesystem`, `outlook`, `excel`, `sap`, `ftp`, `web`, `desktop-ui`, `sql`, … |
| `sketch` | yes | Non-empty ordered list of steps |
| `evidence` | yes | Non-empty list of `{criterion, observation, source}`; `source` is a repository path, a documentation anchor or a URL, never a bare opinion |
| `scores` | when `rule` ranks on `design_criteria` | One entry per cited criterion: `"pass"`, `"fail"` or a number |
| `verdict` | yes | `selected` or `rejected` |
| `rejected_by` | when `verdict=rejected` | The requirement id (its criterion) or a `design_criteria[]` id that this candidate fails |
| `observation` | when `verdict=rejected` | The observed fact that fails that criterion |

### 4.1 The six axes

The axes are derived from the flow in the adoption plan's Phase 3; the author cannot omit one that the flow
exhibits. Vocabulary is closed so a candidate set can be checked rather than judged.

| Axis | Question it answers | Closed vocabulary | Flow signal that requires it |
|---|---|---|---|
| `lane` | Which lane carries the step? | `pad`, `ps1`, `py` (the lanes allowed by [engine-selection.md](engine-selection.md)) | A desktop UI step, or a desktop system with no API |
| `trigger` | What starts the flow? | `manual`, `schedule`, `file` (the feasible subset) | A `trigger.kind` other than `manual` |
| `data-source` | Where does each value come from? | `file`, `sql`, or a declared API for that system | A `{{config.<KEY>}}` placeholder |
| `failure-handling` | What happens when an external call fails? | `branch`, `guard`, `early-exit` | Any external call (`Outlook.*`, `Excel.*`, `SAP.*`, `FTP.*`, `Web.*`, `WebAutomation.*`, `Scripting.Run*`) |
| `state-marker` | How does this run differ from the previous one? | `run-timestamp-dir`, `state-ledger`, `idempotency-key`, `none` | Several output files plus cleanup of old files |
| `side-effect-placement` | Where does an irreversible side effect sit? | `guard-confirmation`, `guard-dryrun`, `out-of-scope` | A node with `reversible=false` |

### 4.2 The two-candidate rule

For every axis a requirement touches, `candidates[]` holds **at least two** entries for that axis:

- at least one `verdict=selected`;
- at least one `verdict=rejected`, with `rejected_by` and `observation` filled;
- candidates on the same axis propose different `axis_value` or different `sketch` — a rename is not a candidate;
- "do nothing" or "the current manual way" is admissible only with `evidence`.

The rule is not "always invent a rival". It is: *enumerate the feasible set; when two or more options are
feasible, compare at least two; when only one is feasible, record the infeasible ones with evidence anyway.* A
candidate set that cannot show why the others are out is a preference, not a comparison.

### 4.3 `selected_design`

`selected_design` composes the winning candidate per axis and is the only place the effective design is read
from. Each value must equal the `axis_value` of the candidate with `verdict=selected` on that axis:

| Key | Absent axis |
|---|---|
| `lane` | not allowed |
| `trigger` | `manual` when the flow has no non-manual trigger |
| `data-source` | omitted when the flow has no configurable input |
| `failure-handling` | omitted when the flow has no external call |
| `state-marker` | `none` |
| `side-effect-placement` | `out-of-scope` |

`selected_design` must match the generated flow (`DESIGN_FLOW_MISMATCH`). A design that describes a different
flow than the one generated is a parallel document, not a design record.

### 4.4 `mapping[]`

An array of `{ "clause": "<requirement id>", "nodes": [...], "acceptance": [...] }`. It stays in v2 because it is
what ties a requirement to the artifact: every requirement id appears in at least one `mapping[].clause`, every
mapping entry names at least one node or acceptance id, and every named node exists in the flow
(`MAPPING_NODE_UNKNOWN`). A clause that maps only to nodes, never to an acceptance id, is
`REQUIREMENT_UNMAPPED_TO_ACCEPTANCE`.

### 4.5 `design_criteria[]`

The measurable, non-functional dimensions used to rank candidates: runtimes added, manual steps, new
credentials, reversibility. Each entry is `{id, statement, measure, direction}` with `direction` one of
`minimize` / `maximize` / `satisfy`. `rule_order` may cite `design_criteria` only; a requirement's own
criteria are verified through `mapping[].acceptance`, not ranked. Every `satisfy` entry must appear in
`rule_order`, otherwise a hard criterion would never gate (`RULE_ORDER_MISSING_SATISFY`). A comparison in
which every candidate scores the same on every cited criterion is `NO_DISCRIMINATING_CRITERION`.

## 5. A criterion you cannot write is reported, not invented

A requirement without an executable criterion is a wish. The record must not fake one, and it does not have to
pretend the requirement is testable. Two outcomes are legitimate:

1. **The user can state a criterion** — the requirement keeps `criterion{observable, acceptance}` in
   `requirements[]`, and `acceptance` names a check in `flow.acceptance.checks`.
2. **The repository cannot verify it yet** — the requirement stays in `requirements[]` without `criterion`, and
   the mapping may point at nodes only. The checker prints `REQUIREMENT_UNVERIFIED` as a warning naming the
   clause. This is a statement of fact about the suite, not a defect in the record: it says "nothing here tells
   us whether R4 happened".

When a clause is genuinely open — nobody knows yet what correct means — it belongs in `open_questions[]`
instead:

```json
{ "id": "Q1", "text": "Which mailbox receives the failure notice?", "blocks": true, "owner": "user" }
```

`blocks: true` is a warning before generation and `OPEN_QUESTION_BLOCKING` (exit 2) at admission. The
distinction is the point: *unverifiable* is recorded and reported, *undecided* stops the flow.

`assumptions[]` is the adjacent list, for statements that are used as if true without being testable in this
repository: `{id, text, evidence, status, decision_id}`. `status` is `accepted` or `unverified`. An assumption
with `status=unverified` is `ASSUMPTION_UNVERIFIED` (exit 2) at admission. To become accepted it needs a
`decision_id` pointing at a `class=design`, `decided_by=user` ledger row: the user owns the assumption, the
checker only records that they do.

## 6. `waiver` and selection attribution

A `waiver` records that the user overrode `rule`: `{criterion, reason, decision_id}`. It is the only sanctioned
way to select a candidate that loses on a cited criterion; a selection that contradicts the rule without a
waiver is `SELECTION_CONTRADICTS_RULE`. A waiver without a `class=design`, `decided_by=user` row is
`WAIVER_MISSING`; a `decided_by` that is absent from the ledger, or is not a design decision by the user, is
`DECISION_NOT_USER` (exit 2). The override becomes a recorded fact, not a silent edit.

## 7. Freeze before generation

`--freeze` computes a SHA-256 hash over the normative fields — `requirements`, `design_criteria`, `candidates`,
`rule_order`, `rule`, `selected_design` and `mapping` — and writes `business/flows/<name>.design.lock.json`:

```json
{
  "schema_version": 2,
  "hash": "sha256:<hex>",
  "frozen_at": "2026-11-30T09:00:00Z",
  "normative_fields": ["requirements", "design_criteria", "candidates", "rule_order", "rule", "selected_design", "mapping"]
}
```

The lock is the permission gate: the generator refuses to write an artifact unless the lock exists
(`DESIGN_LOCK_MISSING`, exit 2) and matches (`DESIGN_HASH_STALE`, exit 2), and it emits `# design-lock: <hash>`
into the generated artifact. `check-design --flow` recomputes the hash and blocks on a mismatch. Editing the
design afterwards therefore invalidates the artifact instead of quietly diverging from it; re-freezing and
regenerating is the only path, which makes the design genuinely precede the artifact it describes.

## 8. v1 → v2 field mapping

| v1 field | v2 field | Handling |
|---|---|---|
| — | `schema_version` | New. Absent = v1; `DESIGN_V1_DEPRECATED` (warn pre-generation, block at admission after migration) |
| `requirements[].id` / `.text` | same | Unchanged |
| — | `requirements[].criterion` | New and mandatory. Without one the clause moves to `open_questions[]` (section 5) |
| — | `requirements[].candidates[]` | New. Carries what `lane` + `rejected_alternatives` used to say, per axis |
| — | `requirements[].rule` / `.decided_by` | New. The rule the selection follows, and the ledger row that attributes it |
| — | `requirements[].waiver` | New. An override that used to live only in conversation |
| `lane.choice` | `selected_design.lane` and the `selected` candidate on axis `lane` | Becomes a projection; the author no longer picks a lane directly |
| `lane.reason` | the selected candidate's `evidence[]` on axis `lane` | Move the sentence into an evidence entry; add `source` (the migration may not invent it, so a missing source becomes an open question) |
| `mapping[]` | `mapping[]` | Unchanged |
| `failure_paths[].kind` | candidates on axis `failure-handling`, plus `selected_design.failure-handling` | `failure_paths` stays as the node-level record and must agree with the selected kind |
| `state_markers[].kind` | candidates on axis `state-marker`, plus `selected_design.state-marker` | Same: node-level record, projected from the axis |
| `rejected_alternatives[].option` / `.reason` | `candidates[]` with `verdict=rejected`, `rejected_by`, `observation` | Becomes a read-only projection; two independent sources of truth would drift |
| `decisions[]` | `decisions[]`, `waiver.decision_id`, `requirements[].decided_by`, `assumptions[].decision_id` | Still required whenever a selection, waiver or assumption cites a ledger row |
| — | `design_criteria[]` | New. Needed when `rule` ranks on a non-requirement dimension |
| — | `open_questions[]` / `assumptions[]` | New. Where untestable material goes |
| — | `<name>.design.lock.json` | New. The freeze hash (section 7) |

**Migration procedure** (may move existing text, must flag the gaps):

1. Set `schema_version: 2`.
2. For each requirement, write `criterion`; if the record has no executable check for it, move the clause to
   `open_questions[]` with `blocks: true` instead of inventing an acceptance name.
3. Turn `lane.choice` into a candidate on axis `lane` with `axis_value` = the chosen lane and
   `verdict=selected`, copying `lane.reason` into `evidence[].observation`; add at least one rejected lane
   candidate, or an `open_questions[]` entry when the record never recorded one.
4. Turn each `rejected_alternatives[]` entry into a candidate with `verdict=rejected`; `axis_value`, `lane`,
   `trigger`, `systems` and `sketch` must be supplied by a human, and `rejected_by` / `observation` must name a
   real criterion. Anything that cannot be filled becomes an open question, never a default.
5. Keep `failure_paths` and `state_markers` and reconcile them with the axes; add a `selected_design` entry per
   axis the flow exhibits.
6. Freeze after the checker passes: `--freeze`, then regenerate the artifact.

## 9. Ranking: the rule decides the winner

Declaring `verdict: selected` is a claim. With `rule_order` present the checker computes the winner instead of
reading the claim:

```json
"rule_order": ["C-irreversible", "C-determinism", "C-runtime", "C-flat"],
"candidates": [
  {
    "id": "A1",
    "scores": { "C-irreversible": 1, "C-determinism": 1, "C-runtime": 1, "C-flat": 2 },
    "basis": "one runtime: PAD; Python runs as a child process",
    "verdict": "selected"
  }
]
```

- Criteria with `direction: satisfy` act as a hard gate: a candidate scoring anything other than `1` leaves the
  pool.
- `minimize` and `maximize` criteria then narrow the pool in `rule_order`, one at a time.
- The surviving candidate must be the one carrying `verdict: selected`, otherwise `SELECTION_CONTRADICTS_RULE`.
  A user who overrides the computed winner needs `waiver {criterion, reason, decision_id}` pointing at a
  `class=design`, `decided_by=user` ledger row.
- `basis` is mandatory on every candidate: one sentence saying where the numbers came from. The checker can
  verify that it is non-empty, not that it is true.

Two candidates on one axis that share `lane` and `systems[]` and whose sketches have a token Jaccard similarity
of 0.6 or more are `CANDIDATES_TOO_SIMILAR`: different words, same design. A whole axis whose candidates share
`lane` and `systems[]` is `CANDIDATE_SET_MONOCULTURE` — a warning, because two real options can share a runtime
while differing in topology, but worth reading before generation.

`rule_order` is optional. Without it nothing is computed, and the record falls back to the earlier contract:
candidates exist, one is selected, each rejection names a criterion.

## 10. What the checker proves (v2 target)

Rules are checked in the same order the record is read. Exit 1 means a violation; exit 2 means blocked input.

| Code | Fires when |
|---|---|
| `REQUIREMENT_NO_CRITERION` | A `requirements[]` entry has no `criterion` |
| `CRITERION_ACCEPTANCE_MISSING` / `CRITERION_ACCEPTANCE_UNKNOWN` | `criterion.acceptance` is empty, or names no check in `flow.acceptance.checks` |
| `CRITERION_UNFALSIFIED` | `falsifier.case` is missing, does not exist, or is not a negative case |
| `REQUIREMENT_UNMAPPED_TO_ACCEPTANCE` | A clause maps only to nodes and never to an acceptance id |
| `CANDIDATE_SET_TOO_SMALL` | An axis the flow requires has fewer than two candidates |
| `CANDIDATE_ID_DUPLICATE` | Two candidates on the same axis share one `id`, so the ranking cannot tell them apart |
| `CANDIDATE_INCOMPLETE` | A candidate lacks `axis`, `axis_value`, `lane`, `trigger`, `systems[]`, `sketch[]` or `evidence[]` |
| `CANDIDATE_AXIS_VALUE_INVALID` | `axis_value` is not in the closed vocabulary of its `axis` |
| `CANDIDATES_NOT_DISTINCT` | Two candidates on the same axis share `axis_value` and `sketch` |
| `AXIS_UNANSWERED` | A flow signal has no decision |
| `NO_DISCRIMINATING_CRITERION` | Every candidate scores the same on every cited criterion |
| `REJECTION_UNEVIDENCED` / `REJECTION_CRITERION_UNKNOWN` | A rejected candidate lacks `rejected_by` or `observation`, or cites a criterion outside the requirement's criteria |
| `SELECTED_UNKNOWN` / `SELECTION_RULE_MISSING` | No selected candidate matches the axis, or `rule` is empty |
| `SELECTION_CONTRADICTS_RULE` | `rule_order` computes a different winner than the one marked `selected`, or no candidate clears the hard gate, and no waiver is recorded |
| `SCORE_MISSING` | A candidate has no number for a criterion named in `rule_order` |
| `SCORE_UNEVIDENCED` | A candidate carries scores but no `basis` |
| `RULE_ORDER_UNKNOWN` | `rule_order` names a criterion that `design_criteria` does not define |
| `RULE_ORDER_MISSING_SATISFY` | `rule_order` omits a `satisfy` criterion, so a hard criterion would never gate |
| `CANDIDATES_TOO_SIMILAR` | Two candidates on one axis share `lane` and `systems[]`, and their sketches are 0.6 similar or more |
| `CANDIDATE_SET_MONOCULTURE` | Every candidate on an axis shares `lane` and `systems[]` (warning) |
| `WAIVER_MISSING` / `DECISION_NOT_USER` | An override has no user design decision, or a cited ledger row is missing or not `class=design` / `decided_by=user` (exit 2) |
| `OPEN_QUESTION_BLOCKING` / `ASSUMPTION_UNVERIFIED` | An unresolved blocking question, or an unverified assumption (exit 2) |
| `DESIGN_FLOW_MISMATCH` | `selected_design` disagrees with the flow's lane, trigger, data source, failure strategy or state marker |
| `EVIDENCE_SOURCE_MISSING` | An evidence entry cites no source, or a repository path that does not exist |
| `MAPPING_NODE_UNKNOWN` / `FAILURE_PATH_UNRECORDED` | A mapped node is absent from the flow; an external node has no failure path |
| `DESIGN_LOCK_MISSING` / `DESIGN_HASH_STALE` | At admission, the lock is absent or its hash differs from the record (exit 2) |
| `DESIGN_V1_DEPRECATED` | The record has no `schema_version: 2` (warn pre-generation, exit 2 at admission after migration) |

`tools\verify\run-gates.ps1` applies `--require` in both `pregen` and `admit`, so a missing lock or a missing
record blocks either tier; a legal v1 record stays a warning until the migration date. Each code above needs a
failing fixture in `tests/verify/check-design.test.js` before it counts as implemented.

## 11. What it does not prove

- That the criteria are the right criteria, only that they are executable and falsifiable.
- That the candidate set is exhaustive, only that it covers the repository's closed vocabulary.
- That a rejection's observation is true, only that it names a criterion, an observation and a source.
- That the user understood the trade-off, only that a named user accepted a named rule.
- That the flow produces the correct business result; the acceptance run and the hold-out set remain the real
  validation, and the design gate is a floor, not a ceiling.
