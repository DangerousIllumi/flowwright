# Design v2 migration checklist

> The three-phase adoption plan from [design-first-alternatives-research.md](design-first-alternatives-research.md)
> section 3.9 ("Adoption plan"), laid out as a working table: for every step, the phase it belongs to, the files
> to change, one acceptance command, and the check codes to inspect when the step fails.
>
> This document **transports** section 3.9. It adds no conclusion of its own. Where each column comes from:
>
> - **Phase and step** — section 3.9, unchanged in meaning.
> - **Check codes** — the code tables of section 3.5 (invariants I1-I5) in the same note. The v1 field codes
>   (`REJECTED_*`) and `DESIGN_FREEZE_INVALID` are the codes the checker already emits in
>   [`tools/verify/check-design.js`](../tools/verify/check-design.js).
> - **Files and commands** — the tools that exist in this repository today.
>
> The per-field v1 → v2 mapping is in [design-record.md](design-record.md) section 8. This checklist covers the
> phase sequence, not the field mapping.

## How to read the table

| Column | Meaning |
|---|---|
| Phase | The phase the step belongs to, named as section 3.9 names it. |
| Step | The action, kept as section 3.9 states it. |
| Files to change | The files the step touches. |
| Acceptance command | The one command that shows the step is done. Exit 0 passes, 1 is a violation, 2 is blocked. |
| Check codes to inspect on failure | The codes to look for in that command's output when it does not pass. |

The three phases run in order. Section 3.9 calls Phase 2 "the phase that changes the behaviour from
'documented' to 'blocking'".

## The three phases

| Phase | Step | Files to change | Acceptance command | Check codes to inspect on failure |
|---|---|---|---|---|
| 1 — checker and schema (no generator change) | Accept `schema_version: 2` | `tools/verify/check-design.js`, `business/flows/<name>.design.json` | `node tools\verify\check-design.js business\flows\<name>.design.json --flow business\flows\<name>.json` | `DESIGN_V1_DEPRECATED` |
| 1 | Implement I1 (no criterion, no requirement) in `check-design.js` | `tools/verify/check-design.js` | `node tools\verify\check-design.js business\flows\<name>.design.json --flow business\flows\<name>.json` | `REQUIREMENT_NO_CRITERION`, `CRITERION_ACCEPTANCE_MISSING`, `CRITERION_ACCEPTANCE_UNKNOWN`, `CRITERION_UNFALSIFIED`, `REQUIREMENT_UNMAPPED_TO_ACCEPTANCE`, `OPEN_QUESTION_BLOCKING` |
| 1 | Implement the structural half of I2 (the feasible set is enumerated, not remembered) | `tools/verify/check-design.js` | `node tools\verify\check-design.js business\flows\<name>.design.json --flow business\flows\<name>.json` | `CANDIDATE_SET_TOO_SMALL`, `CANDIDATE_INCOMPLETE`, `CANDIDATES_NOT_DISTINCT`, `CANDIDATES_TOO_SIMILAR` |
| 1 | Implement I3 (rejections and selections are evidenced) | `tools/verify/check-design.js` | `node tools\verify\check-design.js business\flows\<name>.design.json --flow business\flows\<name>.json` | `NO_DISCRIMINATING_CRITERION`, `REJECTION_UNEVIDENCED`, `REJECTION_CRITERION_UNKNOWN`, `SELECTED_UNKNOWN`, `SELECTION_RULE_MISSING`, `SELECTION_CONTRADICTS_RULE`, `WAIVER_MISSING`, `DECISION_NOT_USER` |
| 1 | Implement I4 (the selected design matches the generated flow) | `tools/verify/check-design.js` | `node tools\verify\check-design.js business\flows\<name>.design.json --flow business\flows\<name>.json` | `DESIGN_FLOW_MISMATCH`, `EVIDENCE_SOURCE_MISSING`, `MAPPING_NODE_UNKNOWN`, `FAILURE_PATH_UNRECORDED` |
| 1 | Leave `AXIS_UNANSWERED` to Phase 3, because it needs the flow-derived axis list | `tools/verify/check-design.js` | `node tools\verify\check-design.js business\flows\<name>.design.json --flow business\flows\<name>.json` | `AXIS_UNANSWERED` |
| 1 | Keep v1 records as a pre-generation warning (`DESIGN_V1_DEPRECATED`) and block them at admission after the migration date | `tools/verify/check-design.js` | `.\tools\verify\run-gates.ps1 -Tier pregen -FlowFile business\flows\<name>.json` and `.\tools\verify\run-gates.ps1 -Tier admit -FlowFile business\flows\<name>.json` | `DESIGN_V1_DEPRECATED` |
| 1 | Convert `rejected_alternatives` into a read-only projection so there is one source of truth | `tools/verify/check-design.js`, `business/flows/<name>.design.json` | `node tools\verify\check-design.js business\flows\<name>.design.json --flow business\flows\<name>.json` | `REJECTION_UNEVIDENCED`, `REJECTION_CRITERION_UNKNOWN`, `REJECTED_ALTERNATIVES_INVALID`, `REJECTED_ALTERNATIVE_INVALID`, `REJECTED_OPTION_MISSING`, `REJECTED_REASON_MISSING` |
| 1 | Add one failing fixture per check code to `check-design.test.js`; a rule without a failing fixture is not implemented | `tools/verify/check-design.test.js` | `node --test tools\verify\check-design.test.js` | the code each new fixture must fail with: the I1-I4 code lists above |
| 2 — freeze and generator gate | Add `--freeze` and `.design.lock.json` | `tools/verify/check-design.js`, `business/flows/<name>.design.lock.json` | `node tools\verify\check-design.js --flow business\flows\<name>.json --freeze` | `DESIGN_FREEZE_INVALID`, `DESIGN_LOCK_MISSING`, `DESIGN_HASH_STALE` |
| 2 | Make `flow-to-robin.js` call the design check before writing, and refuse on `DESIGN_LOCK_MISSING` / `DESIGN_HASH_STALE` | `tools/pad-robin/flow-to-robin.js` | `node tools\pad-robin\flow-to-robin.js business\flows\<name>.json out.robin` | `DESIGN_LOCK_MISSING`, `DESIGN_HASH_STALE` |
| 2 | Emit the `# design-lock:` line | `tools/pad-robin/flow-to-robin.js` | `node tools\pad-robin\flow-to-robin.js business\flows\<name>.json out.robin`, then look for the `# design-lock: <hash>` line in `out.robin` | `DESIGN_HASH_STALE` |
| 3 — axis derivation and admission | Implement `--derive-axes` over the signals in section 3.5 | `tools/verify/check-design.js` | `node tools\verify\check-design.js --flow business\flows\<name>.json --derive-axes` | `AXIS_UNANSWERED`, `CANDIDATE_SET_TOO_SMALL` |
| 3 | Require zero `AXIS_UNANSWERED` and zero blocking open questions at admission | `tools/verify/check-design.js`, `tools/verify/run-gates.ps1` | `.\tools\verify\run-gates.ps1 -Tier admit -FlowFile business\flows\<name>.json` | `AXIS_UNANSWERED`, `OPEN_QUESTION_BLOCKING` |
| 3 | Update `skills/pad-flow-designer/SKILL.md` so the mandatory-answer table includes, for each axis, "name the feasible options and the criterion that eliminates each" | `skills/pad-flow-designer/SKILL.md` | `Invoke-Pester tests\policy-docs.Tests.ps1` | none: a documentation step, so no design checker code fires |
| 3 | Do not auto-fill a decision; a migration may only move existing text and must flag the gaps | `business/flows/<name>.design.json` | `node tools\verify\check-design.js business\flows\<name>.design.json --flow business\flows\<name>.json --freeze` | `OPEN_QUESTION_BLOCKING`, `DECISION_NOT_USER`, `WAIVER_MISSING`, `REJECTION_UNEVIDENCED` |

## The commands in the table

| Command | What it does |
|---|---|
| `node tools\verify\check-design.js <design.json> --flow <flow.json>` | Validates a design record against its flow. Exit 0 pass, 1 violation, 2 blocked. |
| `node tools\verify\check-design.js --flow <flow.json> --require` | Requires the record and its frozen lock: a missing record or lock exits 2 instead of skipping. Both gate tiers call the checker this way. |
| `node tools\verify\check-design.js --flow <flow.json> --freeze` | Writes `business/flows/<name>.design.lock.json` with the hash over the normative fields. |
| `node tools\verify\check-design.js --flow <flow.json> --derive-axes` | Prints the axes the flow exhibits, each with `answered`; `--require` turns an unanswered axis into exit 2. |
| `node --test tools\verify\check-design.test.js` | The unit tests that carry the failing fixtures. |
| `node tools\pad-robin\flow-to-robin.js <flow.json> out.robin` | The generator. It runs the pre-generation tier before it writes anything. |
| `.\tools\verify\run-gates.ps1 -Tier pregen -FlowFile <flow.json>` | The pre-generation tier. It runs the design check with `--require`, so a missing design record blocks with exit 2 — the generator runs this tier itself and therefore never writes an artifact ahead of its record. |
| `.\tools\verify\run-gates.ps1 -Tier admit -FlowFile <flow.json>` | The admission tier. The design record is checked with `--require`, so a missing record blocks with exit 2. |
| `Invoke-Pester tests\policy-docs.Tests.ps1` | The documentation consistency tests that read the design SKILL. |

Both were described as end-state when this checklist was written; both now exist and the commands run as written:
`--derive-axes` prints the derived axes, and the generator prepends `# design-lock: <hash>` (or
`# design-lock: none` when no lock applies) to the artifact it writes.

## Codes evaluated and not implemented

Three codes from the section 3.5 tables were evaluated and are **not implemented**, because deciding them needs
semantic judgement the checker cannot supply:

| Code | Why it is not implemented |
|---|---|
| `SINGLE_OPTION_UNPROVEN` | Would have to decide whether the options that are not listed are truly infeasible |
| `CANDIDATE_STRAWMAN` | Would have to decide whether a sketch is a valid design for its lane, and whether evidence is an opinion |
| `AXIS_DUPLICATE` | Unrepresentable: `axis` is a field on each candidate, so same-axis entries form one group |

What they were meant to prevent stays covered mechanically by `CANDIDATE_SET_TOO_SMALL`,
`CANDIDATES_NOT_DISTINCT`, `CANDIDATES_TOO_SIMILAR`, and `REJECTION_UNEVIDENCED` / `REJECTION_CRITERION_UNKNOWN`;
the remainder is human review. Do not list them as acceptance codes — a step cannot fail with a code the checker
never emits.

Two more codes in the table fire only in admission mode, not in the plain check:

- `OPEN_QUESTION_BLOCKING` is a warning before generation and blocks only at admission (`--require`).
- `DESIGN_LOCK_MISSING` and `DESIGN_HASH_STALE` are checked only when the admission flag is set.

## Sources

- [design-first-alternatives-research.md](design-first-alternatives-research.md) section 3.9 — the phases and steps
- [design-first-alternatives-research.md](design-first-alternatives-research.md) section 3.5 — the invariant codes
  (I1 `REQUIREMENT_NO_CRITERION` and friends, I2, I3, I4, I5)
- [design-record.md](design-record.md) sections 7, 8 and 9 — the freeze lock, the v1 → v2 field mapping, and the
  code list
- [../tools/verify/check-design.js](../tools/verify/check-design.js) — the checker that emits the codes above
