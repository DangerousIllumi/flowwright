# Design first, compare before generating

> Research note. One question: when a requirement admits several implementation paths, what makes the design
> happen **first**, and what makes "which path, and why not the others" **reviewable** afterwards?
>
> Part 1 compares the mechanisms. Part 2 lists the sources. Part 3 turns the findings into a concrete proposal
> for the flowwright design layer, including the two hard problems: making "at least two paths were compared"
> checkable, and treating a requirement with no writable criterion as not a requirement.

## Part 1 — Mechanism comparison

Fifteen public cases were examined in three families: plan-first coding tools, generate-many-and-select
methods, and automation-design / process-discovery products. The columns are the same for every case:
what design artifact is produced, who decides, how alternatives are represented, how one is selected, and how
the result is verified after the fact.

### 1.1 Plan-first coding tools

| Case | Design artifact | Who decides | Alternatives | Selection | Verification after |
|---|---|---|---|---|---|
| Aider architect [S1][S2] | A natural-language proposal from the architect model; the editor model turns it into file edits | Architect model proposes; editor model executes | Not represented; one proposal. The ask/code workflow can discuss options in conversation, but nothing is persisted | Implicit, by the architect model | Benchmark pass rate; well-formed edit instructions; tests |
| Cursor Plan mode [S3] | An editable plan file (home directory by default, optionally saved to the workspace) | Agent drafts; user edits and approves | Not a first-class field. The docs recommend the mode for "multiple valid approaches", but the plan records one | User reviews and clicks Build | User review, then diff and tests |
| Claude Code plan mode [S4][S5] | A proposed plan produced in a read-only mode; file edits are blocked until approval | Claude proposes; user approves or answers "keep planning" | None; iteration is conversational | Permission prompt: approve the plan or stay in plan mode | Plan approval, then tests |
| Windsurf Cascade Plan mode [S6] | A detailed Markdown plan in `~/.windsurf/plans`, plus interactive multiple-choice questions | Cascade proposes options and a plan; user chooses | Multiple options presented in an interactive interface, then one plan | User choice, then Implement | User review; the plan file can be reused to retry after a failed implementation |
| Kiro feature specs [S7][S8] | `requirements.md` (user stories, EARS acceptance criteria) → `design.md` → `tasks.md` | Agent drafts; user confirms each phase | Workflow variants (requirements-first vs design-first), not multiple candidate designs per decision | Phase gate: the next document is generated only after confirmation | Testable acceptance criteria; traceable tasks |
| GitHub Spec Kit [S9][S10][S25] | `spec.md` → `plan.md` → `tasks.md`, with checkpoints and a cross-artifact analysis step | User steers and validates; agent writes the artifacts | The plan phase can be asked for multiple variations to compare, but this is advice, not a required field | Human review at each checkpoint | Cross-artifact analysis and quality checklists; tests; task-sized changes |

### 1.2 Generate many, then select

| Case | Design artifact | Who decides | Alternatives | Selection | Verification after |
|---|---|---|---|---|---|
| MetaGPT [S11][S12] | PRD, system design, API specification, task list, code and tests, produced by role-specialised agents under SOPs | Role agents in sequence (product manager, architect, project manager, engineer, QA); human reviews the final artifacts | Not first-class; downstream roles review upstream artifacts | SOP order, not a scored comparison | Structured intermediate artifacts; executable tests |
| ChatDev [S13] | Design, coding, testing and documentation artifacts produced through a chat chain | Role agents in paired dialogues; "communicative dehallucination" (role reversal) acts as review | Debated inside the dialogue; not enumerated or persisted | Consensus reached in the conversation | Code review and testing phases |
| Tree of Thoughts [S14] | A search tree of partial solutions ("thoughts") | The search procedure, using a value function and BFS/DFS | Explicit branches; states are self-evaluated and the search can backtrack | Search policy plus value estimates | Task success (the paper's Game of 24, creative writing and mini-crossword results) |
| Cursor `/best-of-n` [S15][S16] | N independent implementations, one per model, each in an isolated git worktree | User picks; Cursor also suggests which solution it believes is best | Fully materialised candidate implementations — the strongest representation in this survey | Human choice, with a model-generated recommendation | Diff review and tests inside each worktree; selection happens after generation, not at design time |

### 1.3 Automation design and process discovery

| Case | Design artifact | Who decides | Alternatives | Selection | Verification after |
|---|---|---|---|---|---|
| Canva Craft [S23][S24] | A two-stage pipeline: a planning model writes the composition (elements, spatial relations, scale, hierarchy, text), then a rendering model draws it | Planning model; the user supplies direction and prompt | Not exposed; the plan is internal | Model-internal | Visual quality and arena ranking; editable output |
| UiPath Autopilot [S17] | Generated or edited XAML, an optional plan, and tests; a discovery → generation → validation/refinement loop | Autopilot proposes; developer reviews. Low-code vs coded is chosen up front by the user | Not a first-class candidate set; the user can ask for refactors or alternatives | User direction plus the validation loop | Analyzer, generated tests, a real run, and "revert this turn" |
| Power Automate Copilot [S18] | A proposed flow structure: trigger, actions, conditions and connections | Copilot proposes; user refines conversationally and keeps the proposal | Prompt variations and regeneration, not concurrent candidates | "Keep it and continue" | Connection checks and a test run |
| Automation Anywhere Process Discovery [S19] | Process maps, every process variation, and automation opportunities ranked by ROI | AI captures and ranks; analyst or SME validates | Process variants and ranked opportunities | ROI / suitability ranking plus human review | Process maps and measured customer outcomes |
| UiPath Task Mining and Process Mining [S20][S21][S22] | Task graphs and variants, a PDD plus an XAML skeleton; process-mining conformance and what-if automation potential | Analyst or SME. UiPath states explicitly that Task Mining does not rank or recommend | Task variants and what-if scenarios | Human judgement, supported by automation-potential simulation | Conformance checking (model vs event log) and post-automation metrics |

### 1.4 What the comparison shows

Four mechanisms recur, and none of them is sufficient on its own:

1. **Sequence gate.** Plan mode blocks edits until a plan is approved. This is the strongest "design first"
   mechanism in the survey because it is a permission gate, not a checklist. It enforces *order*, not *breadth*:
   a one-line plan passes.
2. **Artifact gate.** Kiro, Spec Kit, MetaGPT and ChatDev require a structured design artifact before code.
   This enforces *completeness* of the artifact, but not that more than one path was considered.
3. **Candidate enumeration.** ToT, Cursor `/best-of-n`, Windsurf's option picker, and process discovery
   represent alternatives explicitly. But selection is either post-generation (best-of-n), algorithmic (ToT),
   or a ranking of opportunities (discovery), and the criteria are not a frozen, user-owned artifact.
4. **Production planning.** Canva Craft proves that separating "plan the composition" from "render the pixels"
   improves the result, but its plan is internal and not a reviewable comparison.

No surveyed system combines all five properties that make a design record trustworthy:

- a requirement must carry an executable criterion;
- the feasible option set is enumerated by the tool, not by the author's memory;
- a rejection cites the criterion it fails and the observation that fails it;
- the selection is attributed to a human decision;
- the criteria and the selection are frozen before generation.

That combination is the opening for flowwright. The rest of this document designs it.

## Part 2 — Sources

All links were consulted while preparing this note (November 2026), through the full page or its search
abstract. Primary documentation and papers are preferred; two Canva links are secondary reporting because the
vendor page could not be retrieved.

- [S1] Aider, "Chat modes": <https://aider.chat/docs/usage/modes.html>
- [S2] Aider, "Separating code reasoning and editing" (architect/editor benchmark): <https://aider.chat/2024/09/26/architect.html>
- [S3] Cursor, "Plan Mode": <https://cursor.com/docs/agent/plan-mode>
- [S4] Claude Code, "Choose a permission mode" (plan mode section): <https://code.claude.com/docs/en/permission-modes#analyze-before-you-edit-with-plan-mode>
- [S5] Claude Help Center, "Claude Code cheatsheet" (plan mode is read-only): <https://support.claude.com/en/articles/14553413-claude-code-cheatsheet>
- [S6] Windsurf, "Cascade Modes": <https://docs.windsurf.com/windsurf/cascade/modes>
- [S7] Kiro, "Requirements-First": <https://kiro.dev/docs/specs/feature-specs/requirements-first/>
- [S8] Kiro, "Specs": <https://kiro.dev/docs/specs/>
- [S9] GitHub Blog, "Spec-driven development with AI" (Spec Kit phases, multiple plan variations): <https://github.blog/ai-and-ml/generative-ai/spec-driven-development-with-ai-get-started-with-a-new-open-source-toolkit/>
- [S10] Spec Kit documentation, quickstart: <https://github.github.io/spec-kit/quickstart.html>
- [S11] Hong et al., "MetaGPT: Meta Programming for A Multi-Agent Collaborative Framework": <https://arxiv.org/abs/2308.00352>
- [S12] MetaGPT documentation, introduction: <https://docs.deepwisdom.ai/main/en/guide/get_started/introduction.html>
- [S13] Qian et al., "ChatDev: Communicative Agents for Software Development": <https://arxiv.org/abs/2307.07924>
- [S14] Yao et al., "Tree of Thoughts: Deliberate Problem Solving with Large Language Models": <https://arxiv.org/abs/2305.10601>
- [S15] Cursor, "Worktrees" (`/best-of-n` section): <https://cursor.com/docs/configuration/worktrees#use-best-of-n-to-compare-multiple-models>
- [S16] Cursor, "Agent best practices" (multiple models, recommended result): <https://cursor.com/en/blog/agent-best-practices>
- [S17] UiPath, "Autopilot — RPA workflows": <https://docs.uipath.com/autopilot/other/latest/user-guide/build-rpa-workflows>
- [S18] Microsoft Learn, "Create your first cloud flow using Copilot": <https://learn.microsoft.com/en-us/power-automate/create-cloud-flow-using-copilot>
- [S19] Automation Anywhere, "Process Discovery": <https://www.automationanywhere.com/products/process-discovery>
- [S20] UiPath, "Task Mining — Introduction": <https://docs.uipath.com/task-mining/automation-cloud/latest/user-guide/introduction-as>
- [S21] UiPath, "Process Mining — Simulating automation potential": <https://docs.uipath.com/process-mining/automation-cloud/latest/user-guide/simulating-automation-potential>
- [S22] van der Aalst et al., "Replaying History on Process Models for Conformance Checking and Performance Analysis": <https://www.vdaalst.com/publications/p664.pdf>
- [S23] Unite.AI, "Canva Debuts Craft Image Model Built by Its In-House Research Lab": <https://www.unite.ai/canva-debuts-craft-image-model-built-by-its-in-house-research-lab/>
- [S24] CMSWire, "Canva Debuts In-House AI Image Model Craft": <https://www.cmswire.com/digital-experience/canva-debuts-inhouse-ai-image-model-craft/>
- [S25] Spec Kit documentation, home (cross-artifact analysis, quality checklists): <https://github.github.io/spec-kit/>

## Part 3 — What flowwright can borrow

### 3.0 What to borrow, and from where

| Source | Borrow | Do not copy |
|---|---|---|
| Aider architect | Separate "propose the solution" from "turn it into edits"; a written proposal is a real artifact | A single proposal; add candidate enumeration before the proposal is frozen |
| Claude Code, Cursor and Windsurf plan modes | Block the generating action until a plan is approved; make the plan editable and reviewable | Approval of one plan as proof that alternatives were compared |
| Kiro and Spec Kit | Requirements with executable acceptance criteria; phase gates between requirements, design and tasks | Acceptance criteria with no falsifier or negative case |
| Cursor `/best-of-n` and Tree of Thoughts | An explicit candidate set, with isolation and a comparison step | Selecting after the artifact exists (best-of-n) or by an opaque value function (ToT); record the criteria and the human decision instead |
| MetaGPT and ChatDev | Structured intermediate artifacts instead of free chat; each role consumes the previous artifact | Role-play as a substitute for a decision rule |
| Process and task discovery | Enumerate variants and score automation potential with evidence | A ranking of opportunities as a substitute for per-requirement design |
| Canva Craft | Separate planning from rendering; the plan is a distinct stage | An internal plan that nobody can review; make the plan an artifact with fields |

### 3.1 The current design layer, audited

The design record is documented in [design-record.md](design-record.md) and checked by
[check-design.js](../tools/verify/check-design.js). Its fields are `requirements`, `mapping`,
`lane` (`choice` + `reason`), `failure_paths`, `state_markers`, `rejected_alternatives`, and an optional
`decisions` array.

| Field | What the checker actually proves | Gap |
|---|---|---|
| `requirements[]` | `id` and `text` exist and are unique | A clause needs no observable criterion; prose is enough |
| `mapping[]` | Each clause maps to at least one node **or** acceptance id | `acceptance` may be empty; acceptance names are never resolved against `flow.acceptance.checks` |
| `lane` | `choice` is `pad`/`ps1`/`py` and `reason` is non-empty | One choice, no alternatives, no criterion, no evidence |
| `failure_paths[]` / `state_markers[]` | Entries are well formed; external nodes have a recorded failure path | No competing strategies are recorded |
| `rejected_alternatives[]` | Each entry has `option` and `reason` | Zero entries is valid; nothing ties an entry to a decision; the reason is free prose |
| `decisions[]` | When present, cited ids are `class=design` and `decided_by=user` | Optional; the selection itself is not attributed |
| — | — | No hash or lock. The generator runs the pregen tier, which now requires the record: a flow without `<name>.design.json` is blocked before anything is written, so the record has to predate the artifact |

Three consequences follow directly:

- a record with a single rejected option passes, even if that option is a strawman;
- a requirement mapped only to nodes passes, so "write a criterion" is optional;
- a rejection that says "simpler" passes, because no criterion or observation is required.

### 3.2 The design question, restated

Strengthening the design layer does not mean producing a longer plan. It means making the *option space*
explicit and making the choice legible:

> A requirement without a falsifiable criterion is a wish. A design without a rejected option is a preference.
> A selection without a decision rule is a guess.

The artifact should therefore be a **decision brief**, not a narrative. Its job is to answer five questions for
every real choice: what must be true, which options are feasible, what each option costs or risks, which rule
picks one, and who accepted that rule.

### 3.3 The model: requirement → criterion → axis → candidate → selection → freeze

```text
requirement
  └─ criterion (observable, executable, falsifiable)
       └─ decision axis (lane, trigger, data source, failure handling, state marker)
            └─ feasible candidates (enumerated by the tool, extended by the author)
                 └─ evidence per criterion
                      └─ selection rule + user decision
                           └─ freeze (hash)
                                └─ generate
                                     └─ acceptance run
```

The first arrow is the one that is missing today. Without a criterion there is no comparison function, so
"best" is undefined and a list of alternatives is theatre. The last arrow is the only real proof: the flow
runs and its acceptance checks pass.

The key inversion for checkability is this: **the checker enumerates the axes and the feasible candidate set;
the author cannot omit an option by not mentioning it.** Asking an author to prove that they considered
alternatives is unenforceable. Enumerating the alternatives in the tool, and requiring a verdict for each, is
enforceable.

### 3.4 Schema v2

The shape below is additive: `lane`, `failure_paths` and `state_markers` can remain as projections of the
selected decision points, so existing tooling keeps reading them. `rejected_alternatives` becomes a projection
of `decision_points[].candidates[]` where `verdict != selected`; keeping both as independent sources of truth
would recreate the drift this repository already fights.

```json
{
  "schema_version": 2,
  "flow": "business/flows/<name>.json",
  "requirements": [
    {
      "id": "R1",
      "text": "The target file exists and is not empty after the run",
      "criterion": {
        "statement": "target file exists with at least one byte",
        "acceptance": "target file exists",
        "falsifier": {
          "given": "the source file is readable",
          "when": "the copy step is skipped",
          "then": "the target file is absent",
          "case": "copy-skipped"
        }
      }
    }
  ],
  "open_questions": [],
  "design_criteria": [
    {
      "id": "C-runtime",
      "statement": "runtimes added by this design",
      "measure": "count of runtimes, 0 or 1",
      "direction": "minimize"
    }
  ],
  "decision_points": [
    {
      "id": "D1",
      "axis": "lane",
      "question": "Which lane carries a file-only copy?",
      "criteria": ["R1", "C-runtime"],
      "rule": "satisfy every requirement criterion, then minimise C-runtime",
      "decided_by": { "decision_id": "D-101" },
      "selected": "C-py",
      "candidates": [
        {
          "id": "C-py",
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
          "option": "PowerShell entry script",
          "lane": "ps1",
          "trigger": "manual",
          "systems": ["filesystem"],
          "sketch": ["copy-item source target"],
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
        },
        {
          "id": "C-pad",
          "option": "PAD flow",
          "lane": "pad",
          "trigger": "manual",
          "systems": ["filesystem"],
          "sketch": ["read text", "write text"],
          "evidence": [
            {
              "criterion": "R1",
              "observation": "file-only work has no desktop UI step to drive",
              "source": "docs/engine-selection.md#3"
            }
          ],
          "scores": { "R1": "pass", "C-runtime": 1 },
          "verdict": "rejected",
          "rejected_by": "C-runtime",
          "observation": "adds a designer and a deployment package, and removes no runtime"
        }
      ]
    }
  ],
  "selected_design": {
    "lane": "py",
    "trigger": "manual",
    "failure_handling": "early-exit",
    "state_marker": "none"
  },
  "decisions": [{ "decision_id": "D-101" }]
}
```

Rules for the fields that carry the mechanism:

- `criterion.acceptance` is the **name** of a check in `flow.acceptance.checks`; the six executable types are
  `fileExists`, `globNewerThan`, `pair`, `json`, `jsonl` and `logState` (`tools/pad-sync/build-acceptance.ps1`).
- `criterion.falsifier.case` is the id of a negative case in `business/tests/eval/<name>.cases.json`, which
  admission already requires. A criterion nobody can make fail is not a criterion.
- `design_criteria[]` declares the measurable, non-functional dimensions used to rank candidates: runtimes
  added, manual steps, new credentials, reversibility. A decision point may cite both requirement criteria and
  design criteria; a comparison in which every candidate scores the same on every cited criterion is rejected.
- A candidate is a concrete design, not a label: `lane`, `trigger`, `systems[]` and `sketch[]` are mandatory.
  "Do nothing" or "the current way" is admissible only with evidence.
- `evidence[]` is a triple of criterion, observation and source. The source must be a repository path, a
  documentation anchor, or a URL; a bare opinion is not evidence.
- `selected_design` is the composition of the winning candidate per axis, and must match the generated flow.
- `lane` is a projection of `selected_design.lane`. `failure_paths` and `state_markers` remain node-level
  records, and must agree with the selected `failure-handling` and `state-marker` options.

### 3.5 The checkable invariants

Five invariants replace "please compare alternatives". Each maps to checker codes and to a test that must fail
when the invariant is broken.

#### I1. No criterion, no requirement

| Code | Fires when | Exit |
|---|---|---|
| `REQUIREMENT_NO_CRITERION` | A `requirements[]` entry has no `criterion` object | 1 |
| `CRITERION_ACCEPTANCE_MISSING` | `criterion.acceptance` is empty | 1 |
| `CRITERION_ACCEPTANCE_UNKNOWN` | The named check is absent from `flow.acceptance.checks` | 1 |
| `CRITERION_UNFALSIFIED` | `falsifier.case` is missing, or the case does not exist, or it is not a negative case | 1 |
| `REQUIREMENT_UNMAPPED_TO_ACCEPTANCE` | A clause maps only to nodes and never to an acceptance id | 1 |
| `OPEN_QUESTION_BLOCKING` | An unresolved `open_questions[]` entry has `blocks: true` | 2 |

The last code is how "does not count as a requirement" is implemented without pretending the need disappeared:
the item leaves `requirements[]`, enters `open_questions[]`, and blocks admission until the user either supplies
a criterion or moves it to `non_goals[]` with a recorded decision.

#### I2. The feasible set is enumerated, not remembered

| Code | Fires when | Exit |
|---|---|---|
| `AXIS_UNANSWERED` | The flow exhibits a signal that requires an axis, and no `decision_points[]` entry covers it | 1 |
| `CANDIDATE_SET_TOO_SMALL` | No candidates are listed for an axis | 1 |
| `CANDIDATE_INCOMPLETE` | A candidate lacks `lane`, `trigger`, `systems[]`, `sketch[]` or `evidence[]` | 1 |
| `CANDIDATES_NOT_DISTINCT` | Two candidates have the same canonical fingerprint (same lane, trigger, systems and sketch) | 1 |

Three further codes were evaluated for I2 and are **not implemented**, because deciding them needs semantic
judgement a static checker cannot supply: `SINGLE_OPTION_UNPROVEN` (one option listed without evidence that the
others are infeasible), `CANDIDATE_STRAWMAN` (a rival whose sketch is not a valid design for its lane, or whose
only evidence is an opinion), and `AXIS_DUPLICATE` (two candidate groups claiming one axis — also
unrepresentable, since `axis` is a field and same-axis candidates merge into one group). What they were meant to
prevent stays covered by `CANDIDATE_SET_TOO_SMALL`, `CANDIDATES_NOT_DISTINCT`, `CANDIDATES_TOO_SIMILAR` and
`REJECTION_UNEVIDENCED` / `REJECTION_CRITERION_UNKNOWN`; the remainder is human review.

The derivation of the required axes is what makes omission detectable:

| Signal in `flow.json` | Required axis | Closed candidate vocabulary | Existing field absorbed |
|---|---|---|---|
| A node that drives a desktop UI, or a desktop system with no API | `lane` | The lanes allowed by the decision table in [engine-selection.md](engine-selection.md) | `lane` |
| A `{{config.<KEY>}}` placeholder | `data-source` | `file`, `sql`, or a declared API for that system | `node.inputs[].dir` |
| Any external call (`Outlook.*`, `Excel.*`, `SAP.*`, `FTP.*`, `Web.*`, `WebAutomation.*`, `Scripting.Run*`) | `failure-handling` | `branch`, `guard`, `early-exit` | `failure_paths[].kind` |
| Several output files plus cleanup of old files | `state-marker` | `run-timestamp-dir`, `state-ledger`, `idempotency-key`, `none` | `state_markers[].kind` |
| A trigger whose `kind` is not `manual` | `trigger` | `manual`, `schedule`, `file` (the feasible subset) | top-level `trigger.kind` |
| An irreversible side effect (`reversible=false`) | `side-effect-placement` | `guard` + confirmation, `guard` + DryRun, or out of scope | `failure_paths[]` with `kind=guard` |

The rule is **not** "always two candidates". It is: *enumerate the feasible set; when two or more are feasible,
compare at least two; when only one is feasible, prove the others infeasible.* This avoids manufacturing fake
alternatives just to satisfy a counter.

A minimal derivation looks like this:

```text
axes = []
if hasUiStep(flow) or hasDesktopSystem(flow):      axes.push("lane")
if configPlaceholders(flow).length > 0:           axes.push("data-source")
if externalNodes(flow).length > 0:                axes.push("failure-handling")
if writesManyFiles(flow) and cleansUp(flow):      axes.push("state-marker")
if flow.trigger.kind != "manual":                 axes.push("trigger")
if hasIrreversibleSideEffect(flow):               axes.push("side-effect-placement")

for axis in axes:
    feasible = enumerate(axis, flow)       # closed vocabulary + repo capability rules
    require decision_point(axis) whose candidates are a superset of feasible
```

`enumerate` is deliberately conservative. It knows what the repository can prove (lane rules, trigger shapes,
acceptance types, external-call patterns) and requires an `evidence.source` for anything it cannot decide. It
does not claim omniscience; it claims that the author cannot silently shrink the set.

#### I3. Rejections and selections are evidenced

| Code | Fires when | Exit |
|---|---|---|
| `NO_DISCRIMINATING_CRITERION` | Every candidate scores the same on every cited criterion, so the comparison cannot decide anything | 1 |
| `REJECTION_UNEVIDENCED` | A rejected candidate has no `rejected_by` or no `observation` | 1 |
| `REJECTION_CRITERION_UNKNOWN` | `rejected_by` names a criterion that is not in the decision point's `criteria[]` | 1 |
| `SELECTED_UNKNOWN` | `selected` does not match any candidate id | 1 |
| `SELECTION_RULE_MISSING` | A decision point has no `rule` | 1 |
| `SELECTION_CONTRADICTS_RULE` | The winner fails a hard criterion, or loses on the declared rule without a waiver | 1 |
| `WAIVER_MISSING` | A user overrides the rule and no `class=design` waiver decision is recorded | 1 |
| `DECISION_NOT_USER` | `decided_by.decision_id` is absent from the ledger, or is not `class=design` / `decided_by=user` | 2 |

This is the part that kills the "rejected because simpler" sentence. A rejection must name the criterion the
option fails and the observation that fails it. A sentence with no criterion and no observation is
`REJECTION_UNEVIDENCED`; one with both but no source is `EVIDENCE_SOURCE_MISSING`. The checker cannot prove the
observation is true, but it can prove that the claim is specific, tied to a criterion, and sourced.

#### I4. The selected design matches the generated flow

| Code | Fires when | Exit |
|---|---|---|
| `DESIGN_FLOW_MISMATCH` | `selected_design` disagrees with the flow's actual lane, trigger, data source, failure strategy or state marker | 1 |
| `EVIDENCE_SOURCE_MISSING` | An evidence entry names a repository path that does not exist, or cites no source | 1 |
| `MAPPING_NODE_UNKNOWN` | Existing check: a mapped node id is not in the flow | 1 |
| `FAILURE_PATH_UNRECORDED` | Existing check: an external node has no failure path | 1 |

This closes the loop between the design record and the artifact. A design that describes a different flow than
the one generated is not a design record; it is a parallel document.

#### I5. Design precedes generation

| Code | Fires when | Exit |
|---|---|---|
| `DESIGN_LOCK_MISSING` | The flow has a design record but no `.design.lock.json`, at admission | 2 |
| `DESIGN_HASH_STALE` | The recomputed hash of the normative fields differs from the lock, or from the `# design-lock:` line in the generated artifact | 2 |

`--freeze` computes a hash over `requirements` (including criteria), `design_criteria`, `decision_points`, and
`selected_design`, then writes `business/flows/<name>.design.lock.json`. The generator refuses to write an artifact unless the lock
exists and matches, and it emits `# design-lock: <hash>` into the generated artifact. `check-design --flow`
recomputes the hash and blocks on a mismatch.

This is flowwright's equivalent of plan mode's permission gate: the design step blocks the action instead of
merely being documented next to it. A record written after generation cannot produce a matching lock without
regenerating, at which point the design really does precede the artifact it describes.

### 3.6 Why the invariants are not "self-discipline"

Each invariant removes a degree of freedom from the author:

- I1 removes the freedom to call prose a requirement, because the criterion must resolve to an executable check
  and a negative case.
- I2 removes the freedom to forget an option, because the tool derives the axes and the feasible set from the
  flow.
- I3 removes the freedom to reject with a feeling, because a rejection must cite a criterion and an observation.
- I4 removes the freedom to write a design for a flow that does not exist, because the composition is compared
  with the artifact.
- I5 removes the freedom to write the design afterwards, because the generator will not run without a frozen
  lock.

The remaining freedom is real and should stay: the author may add candidates the tool did not think of, and the
user may override the rule — but the override becomes a recorded waiver, not a silent edit.

### 3.7 What "the most suitable implementation" means here

The user's framing is right: strengthening design is helping the user find the most suitable way to implement a
requirement. That only works if "suitable" is defined before the options are scored. The procedure is:

1. **AI expands.** Enumerate the feasible options per axis, including the ones the user did not name. Add the
   consequence of each: new runtime, new credential, new failure mode, new manual step, reversibility.
2. **AI evidences.** Fill the criterion matrix with observations and sources, not adjectives. Mark unknown cells
   as unknown; do not invent a score.
3. **AI recommends.** State which option wins under the declared rule, and what would have to change for another
   option to win.
4. **User decides.** Select one option per axis, or record a waiver that names the criterion being traded away.
5. **Tool freezes and arbitrates.** Check completeness, distinctness, evidence, consistency with the flow, and
   the time order.

The AI's value is in steps 1–3: widening the option space and making the trade-off legible. The user's value is
in step 4: choosing which trade-off is acceptable. The tool's value is in step 5: making both visible after the
fact.

### 3.8 A worked example on a public fixture

The public fixture [file-copy-text.design.json](../tests/eval/fixtures/file-copy-text.design.json) records the
lane choice `py` with one rejected alternative (`PAD`). Under v2 the same decision becomes a decision point:

| Candidate | Hard criterion R1 (`target file exists`) | Selection criterion C-runtime | Verdict |
|---|---|---|---|
| `C-py` | Satisfies it; no UI, no modal, no lock | 0 runtimes added | Selected |
| `C-ps1` | Satisfies it; no window or lock involved | 1 runtime added, none removed | Rejected by C-runtime |
| `C-pad` | Satisfies it; file-only work has no UI step | 1 runtime added, plus a deployment package | Rejected by C-runtime |

`NO_DISCRIMINATING_CRITERION` does not fire because C-runtime separates the candidates, even though all three
pass R1.
`CANDIDATES_NOT_DISTINCT` does not fire because the three candidates differ in lane. A fourth candidate that is
"py but with a different variable name" would fire it. A rejection that says only "PAD is heavier" without the
source and the observation would fire `REJECTION_UNEVIDENCED`.

### 3.9 Adoption plan

**Phase 1 — checker and schema (no generator change).**
Accept `schema_version: 2`; implement I1, the structural half of I2, I3 and I4 in `check-design.js`; leave
`AXIS_UNANSWERED` to Phase 3 because it needs the flow-derived axis list. Keep v1
records as a pre-generation warning (`DESIGN_V1_DEPRECATED`) and block them at admission after the migration
date. Convert `rejected_alternatives` into a read-only projection so there is one source of truth. Add one
failing fixture per check code to `check-design.test.js`; a rule without a failing fixture is not implemented.

**Phase 2 — freeze and generator gate.**
Add `--freeze` and `.design.lock.json`; make `flow-to-robin.js` call the design check before writing, refuse on
`DESIGN_LOCK_MISSING` / `DESIGN_HASH_STALE`, and emit the `# design-lock:` line. This is the phase that changes
the behaviour from "documented" to "blocking".

**Phase 3 — axis derivation and admission.**
Implement `--derive-axes` over the signals in section 3.5; require zero `AXIS_UNANSWERED` and zero blocking open
questions at admission. Update `skills/pad-flow-designer/SKILL.md` so the mandatory-answer table includes, for
each axis, "name the feasible options and the criterion that eliminates each". Do not auto-fill a decision; a
migration may only move existing text and must flag the gaps.

### 3.10 Limits

The proposal raises the cost of a fake comparison; it does not make thought provable.

- It cannot prove the criteria are the right ones, only that they are executable and falsifiable.
- It cannot prove the candidate set is exhaustive, only that it covers the repository's closed vocabulary.
- It cannot prove the user understood the trade-off, only that a named user accepted a named rule.
- It cannot prove the chosen design is best in reality, only that it is consistent, evidenced and accepted.

The real validation remains the acceptance run, the hold-out set, and production feedback. The design gate is a
floor, not a ceiling. Keep the rule set small and the codes stable; the failure mode to avoid is "checker
inflation", where every review adds a rule and eventually nobody can change a flow.

### 3.11 One-page answer

To make "at least two paths were compared" checkable rather than self-reported:

1. Every requirement must carry an executable criterion and a negative case; otherwise it is an open question,
   not a requirement.
2. The tool derives the decision axes from the flow and enumerates the feasible candidates for each axis; the
   author cannot omit an axis or shrink the feasible set silently.
3. When two or more candidates are feasible, at least two must be recorded, distinct and concrete; a rejection
   must cite the criterion it fails and the observation that fails it.
4. The winner must follow a declared rule and be attributed to a `class=design`, `decided_by=user` ledger row;
   an override is a recorded waiver.
5. Criteria and decisions are frozen before generation; the generator refuses a missing or stale lock.

That is the whole mechanism: **criteria first, options enumerated by the tool, rejections evidenced, selection
attributed, time order locked.**
