---
name: github-issue-handoff
description: Use for complex cross-agent engineering work that needs a self-contained GitHub Issue, a short start prompt, and interruption recovery
maturity: complete
version: 0.1.0
protocol: stage1
locale: en
pair: SKILL.md
---

<!-- section-id: SEC-001 -->
## 1. Purpose

This Skill turns complex engineering work into a **self-contained GitHub Issue task contract** and a concise start/resume prompt that can be handed across agents and sessions. It addresses oversized prompts, lost chat context, recipients that cannot access design documents, and delivery state that would otherwise have to be reconstructed from an old conversation.

Core model:

- **Issue = task contract**: the durable source for goal, scope, constraints, acceptance criteria, verification requirements and action boundaries.
- **PR = implementation and evidence**: code changes, commits, tests, CI, review findings and delivery status.
- **Chat = coordination entry point**: clarification, decisions, authorization and short handoff prompts; not the only durable task record.
- **Live GitHub state = current facts**: branch, Head, PR, commits, CI and discussion state must be fetched again rather than copied from an old report.

The Issue must be self-contained. A receiving agent must not need the original chat, a private Notion page, Google Docs, a user's local files or an inaccessible connector to understand required task constraints. External documents may be linked as supplementary context, but necessary constraints must be extracted into the Issue with authorization.

This Skill defines a handoff workflow. It does not replace design review, task decomposition, code review, independent acceptance or project governance.

<!-- section-id: SEC-002 -->
## 2. When to Use / When Not to Use

### Use an Issue-backed handoff

Prefer a self-contained GitHub Issue when any of these conditions apply:

- work spans multiple modules, directories, workflows or repositories;
- there are multiple findings, remediation rounds or an explicit acceptance matrix;
- the task is too long to fit reliably in one prompt;
- DSH, Codex, Gemini or different sessions must hand work off;
- the recipient cannot access the original design documents or current chat;
- work may be interrupted and must resume from GitHub facts;
- scope, constraints, evidence and remaining work need a durable record.

### Do not force an Issue

- Small, one-off work with complete context: handle directly in chat.
- Medium work: use a full prompt with background and acceptance criteria.
- Discussion, brainstorming or an unclear goal: clarify first; do not register prematurely.
- An existing Issue already covers the task: reuse it instead of creating a duplicate.
- The receiving agent cannot access GitHub: do not send a link-only prompt. Provide a complete contract copy through an accessible channel or resolve access first.
- The user explicitly says not to create an Issue: follow that instruction.

Do not turn every task into an Issue merely to use this Skill. Issue count is not a quality metric.

<!-- section-id: SEC-003 -->
## 3. Inputs

| Input | Required | Description | Missing-input handling |
| --- | --- | --- | --- |
| `goal` | yes | User-authorized goal and expected outcome | BLOCKED_EXTERNAL_INPUT |
| `task_complexity` | yes | small / medium / complex with rationale | Clarify or handle directly |
| `repository` | required for GitHub Issue | owner/repo | BLOCKED_EXTERNAL_INPUT |
| `baseline` | yes for code work | branch, base SHA, head SHA and worktree state; for a new task, record current main | BLOCKED_EXTERNAL_INPUT |
| `existing_issue_pr` | yes | Related Issue / PR numbers, or explicitly none | BLOCKED_EXTERNAL_INPUT |
| `scope` | yes | In-scope, out-of-scope and affected paths/behaviors | BLOCKED_EXTERNAL_INPUT |
| `acceptance` | yes | Observable, decidable acceptance criteria and verification methods | BLOCKED_EXTERNAL_INPUT |
| `constraints` | yes | Design invariants, compatibility, platform and safety boundaries | BLOCKED_EXTERNAL_INPUT |
| `authorization` | yes | Allowed remote writes, repository/branch scope and prohibited actions | REFUSED for unauthorized writes |
| `recipient` | yes | Receiving agent/person and its actual tool, repository and Issue access | BLOCKED_EXTERNAL_INPUT |

Also collect known dependencies, confirmed facts, hypotheses to verify, test environments, evidence requirements, final report format and the portions of source material that may be extracted into GitHub.

<!-- section-id: SEC-004 -->
## 4. Preconditions

Before creating or handing off work, verify each item:

1. The user has authorized the goal, and the task stays within that scope.
2. The repository, default branch, target branch, Base/Head, worktree and existing PR have been checked. Code-task baselines must not be inferred from old chat.
3. Existing Issues in the same repository have been searched to avoid duplicates. Reuse an Issue when it already covers the goal.
4. The recipient's ability to read the target repository, Issue and required PR is confirmed. Do not assume all agents have the same connectors.
5. Required design constraints, terminology, state enums, acceptance criteria and action boundaries are included in the Issue body; an external document link alone is insufficient.
6. Confirmed facts, inferences, hypotheses and unexecuted items are clearly distinguished. Do not present a hypothesis as a reproduced finding.
7. The Issue body contains no private Notion URL, private page ID, credential, local absolute path or unauthorized internal material.
8. Drafting a contract is distinguished from creating/updating a GitHub Issue. Remote writes require explicit authorization for the corresponding action.
9. If a PR already exists, the Issue/PR relationship is clear. If no PR exists, PR creation is not implied by Issue-creation authorization.

If a critical input is missing, produce a draft or BLOCKED result; do not fill gaps by guessing.

<!-- section-id: SEC-005 -->
## 5. Procedure

### A. Choose the task carrier

1. Classify the task as small, medium or complex using section 2.
2. Handle small work in chat; use a complete prompt for medium work; recommend an Issue-backed handoff for complex work.
3. Check for an existing Issue and prefer reuse. Split or create a new Issue only when the goal, acceptance criteria or authorization scope is genuinely different.
4. If the recipient cannot access GitHub, do not send a pointer-only prompt. Provide the complete task contract through an accessible channel and record its source/version, or stop the handoff.

### B. Build the self-contained task contract

5. Read live repository and GitHub facts. Record repository, branch, base/head SHA, current PR, relevant commits and known CI state, with a capture time.
6. Summarize Context / Problem: why the work is needed, current behavior, impact and desired outcome.
7. State the Goal as an observable result; avoid untestable wording such as "polish this" or "fix it properly".
8. Classify each Finding as CONFIRMED, HYPOTHESIS or OPEN_QUESTION and include evidence locations. Never write a hypothesis as a reproduced defect.
9. Define Scope / Non-goals: allowed paths and behaviors, plus explicit exclusions.
10. Include Constraints: design invariants, platform requirements, compatibility boundaries, data-retention rules and GitHub governance limits required for implementation.
11. List Dependencies / Sequencing: prerequisites, external dependencies, blockers and permitted parallel work.
12. Create an Acceptance Matrix. Each item has a unique ID, expected result, verification method and evidence form. Distinguish code checks, automated tests, real-host validation and release validation.
13. Define Deliverables / Report: commits, diff, test output, CI, risks, unfinished items and final report format.
14. Define Authorization: allowed remote actions, target repository/branch/PR, and prohibited merge, Ready, Approve, Tag, Release, Deploy or Issue-closing actions.

### C. Check self-containment

15. A recipient without the original chat or external document access must be able to answer from the Issue body alone: what to do, why, where to change, what not to change, how acceptance is judged, how to verify and which actions are prohibited.
16. If a required constraint exists only in an external link, extract it into the Issue with authorization. Do not disclose material whose sharing permission is uncertain; mark it as missing input.
17. Public accessible documents may be linked as supplementary references, but must not be necessary to understand the core task.
18. If the Issue is long, reorganize headings, tables and appendices. Do not shorten it by removing safety constraints, acceptance criteria or permission boundaries.

### D. Create or update the Issue

19. Drafting and remote writing are separate. Call GitHub write actions only after the user explicitly authorizes Issue creation.
20. Before creating, search for duplicates again and verify repository, title, body and intended relationship.
21. When updating an existing Issue, preserve useful discussion and valid information; change only authorized fields or body sections. Authorization to create an Issue does not automatically authorize editing, closing, labeling, assigning or changing milestones.
22. After writing, fetch the Issue again and verify number, title, body completeness, repository and state. If the write fails, report the failure; never claim it was created.
23. The Issue is the task contract. Link an existing PR clearly where applicable. Do not automatically create a branch or PR.

### E. Generate a short start prompt

24. Include only the repository, Issue number/link, existing branch/PR if applicable, an instruction to read the full Issue and relevant discussion, live-baseline refresh requirements, action boundaries and final-report requirements.
25. State that the Issue defines task scope and acceptance, while live GitHub state defines the current branch/head/PR/CI facts.
26. Do not copy the entire Issue into the prompt, but do not omit the locator information needed by the agent.
27. Never send a link-only prompt to a recipient that cannot read the Issue. Provide a complete contract copy or stop.

### F. Recover after interruption

28. On resume, re-read the full Issue and comments, linked PR, target branch, main/base, Head, commits, diff, checks/CI and recent discussion.
29. Classify each acceptance item as IMPLEMENTED, VERIFIED, BLOCKED, FAILED, NOT_RUN or PENDING_REVIEW.
30. Compare live remote facts with the previous report. Old prompts, chat summaries, agent claims and cached memory are not substitutes for current verification.
31. Continue from unfinished items. Do not repeat completed work, overwrite newer commits or silently change the Issue contract.
32. If the Issue conflicts with live code or PR state, record the difference and stop affected writes. Obtain authorization before changing the task contract and updating the Issue.
33. If the recipient's GitHub access, tools or permissions have changed, verify the available scope again; do not assume previous access still works.

<!-- section-id: SEC-006 -->
## 6. Output Contract

Emit a concise handoff record after each use. Status values:

- `DRAFT_ONLY`: contract drafted but not written to GitHub;
- `ISSUE_CREATED`: Issue created and re-fetched for verification;
- `ISSUE_UPDATED`: existing Issue updated within authorization and re-fetched;
- `HANDOFF_READY`: recipient access confirmed and short prompt generated;
- `BLOCKED_EXTERNAL_INPUT`: baseline, authorization, access or acceptance data is missing;
- `REFUSED`: request exceeds authorization, would disclose private material or requires a prohibited action.

~~~yaml
issue_handoff:
  status: DRAFT_ONLY
  task:
    goal: "<observable goal>"
    complexity: complex
    confirmed_findings: []
    hypotheses: []
    open_questions: []
  repository:
    full_name: "<owner/repo>"
    branch: "<branch | NOT_PROVIDED>"
    base_sha: "<sha | NOT_PROVIDED>"
    head_sha: "<sha | NOT_PROVIDED>"
    pull_request: "<number/url | none>"
    captured_at: "<ISO-8601>"
  issue:
    action: draft | create | update | reuse | none
    number: "<number | NOT_CREATED>"
    url: "<url | NOT_CREATED>"
    verified_after_write: false
  recipient:
    agent: "<agent>"
    github_issue_access: confirmed | denied | unknown
    handoff_mode: issue_pointer | full_contract_copy | blocked
  authorization:
    issue_write: granted | not_granted
    other_remote_writes: separately_authorized | not_authorized
  acceptance_matrix:
    - id: AC-01
      status: PENDING
      verification: "<command or method>"
      evidence: "<required evidence>"
  prompt: "<short handoff prompt or NOT_GENERATED>"
  side_effects:
    issue_created: false
    issue_updated: false
    branch_created: false
    pull_request_created: false
  remaining_blockers: []
~~~

The record must distinguish an Issue being created from a prompt being delivered. Planned actions must never be reported as completed remote side effects.

<!-- section-id: SEC-007 -->
## 7. Authorization

### Allowed actions

- Read public or authorized GitHub repositories, Issues, PRs, commits, checks and discussions.
- Draft Issue bodies and short start prompts.
- Create an Issue after the user explicitly authorizes Issue creation.
- Update specified fields or body sections of an existing Issue after explicit authorization.
- Add a comment or link an existing PR only when the user explicitly authorizes that action.

### Actions requiring separate authorization

Do not infer any of the following from authorization to create an Issue or implement a task:

- create/edit/close an Issue; add labels, assignees or milestones;
- create branches, commits or PRs; change PR descriptions or state;
- mark Draft Ready, request review, approve or merge;
- tag, release, publish or deploy;
- modify GitHub Projects, automation, scheduled tasks, repository permissions or branch protection.

If the user authorized drafting only, perform no remote write. Authorization must cover the target repository and action; ask when ambiguous instead of expanding it.

Never write private Notion/Google Docs pages, page IDs, credentials or local user paths into a public Issue. Extract only necessary constraints that are approved for sharing and properly redacted.

<!-- section-id: SEC-008 -->
## 8. Failure & Stop

| Condition | Status | Required action |
| --- | --- | --- |
| Goal or acceptance is unclear | BLOCKED_EXTERNAL_INPUT | List only the key missing inputs; do not create an Issue |
| Repository or live baseline is missing | BLOCKED_EXTERNAL_INPUT | Stop the code handoff until current facts are available |
| An existing Issue already covers the task | BLOCKED_EXTERNAL_INPUT or reuse | Do not create a duplicate; confirm reuse |
| Issue-write authorization is absent | DRAFT_ONLY | Output a draft with no remote side effect |
| Recipient lacks GitHub access | BLOCKED_EXTERNAL_INPUT | Do not send a pointer-only prompt; provide a full copy or stop |
| Private material, credentials or local paths would enter a public Issue | REFUSED | Remove sensitive content; do not disclose or echo secrets |
| Issue conflicts with live repository facts | BLOCKED_EXTERNAL_INPUT | Record the conflict; do not overwrite new commits or silently rewrite the contract |
| GitHub write fails or cannot be re-fetched | BLOCKED_EXTERNAL_INPUT | Report failure/unverified state; do not claim success |
| User revokes authorization or scope expands | REFUSED | Stop affected remote writes immediately |
| An unauthorized PR/merge/release action is requested | REFUSED | Refuse that action; preserve already-authorized work |

Every failure path must accurately report side effects that have already occurred. Do not claim "no side effects" if an Issue was successfully created or updated earlier; state the actual write result and stop subsequent unauthorized actions.

<!-- section-id: SEC-009 -->
## 9. References

Read on demand; do not load every reference by default:

- [Issue contract template](references/issue-contract-template.md): structure for a self-contained Issue body;
- [Short start/resume prompt template](references/handoff-prompt-template.md): concise prompt pointing to the Issue;
- [Interruption recovery protocol](references/recovery-protocol.md): resume from live GitHub state;
- [Acceptance report template](references/acceptance-report-template.md): implementation evidence and acceptance matrix;
- [Root AGENTS.md](../../../AGENTS.md): repository authorization and action boundaries;
- [Git Skills catalog](../../../docs/governance/skills.md): Skill file contract and layered verification.

<!-- section-id: SEC-010 -->
## 10. Verification

After each use, record the actual result for each item:

- [ ] Task complexity and rationale for choosing Issue-backed handoff;
- [ ] Repository, branch, Base/Head, PR and capture time recorded;
- [ ] Duplicate Issues searched, or search limitation disclosed;
- [ ] CONFIRMED, HYPOTHESIS and OPEN_QUESTION distinguished;
- [ ] Issue body includes Goal, Scope, Non-goals, Constraints, Acceptance, Verification, Deliverables and Authorization;
- [ ] No dependency on private documents, chats or local files inaccessible to the recipient;
- [ ] Recipient's GitHub access confirmed; no pointer-only prompt sent when access is unknown;
- [ ] Each remote write has explicit authorization;
- [ ] Written Issue re-fetched and verified; otherwise status remains DRAFT_ONLY;
- [ ] Short prompt includes repository, Issue locator, full-read instruction, baseline refresh, boundaries and report requirements;
- [ ] Interruption recovery re-reads Issue, PR, branch/head, commits, diff and CI;
- [ ] Acceptance report distinguishes PASS, FAIL, BLOCKED, NOT_RUN and pending review;
- [ ] `loaded_context` lists the Skill, References, Issue, PR and repository files actually read;
- [ ] V1/V2 structural checks are not presented as V3/V4 DSH/Codex/Gemini behavior evidence.

Passing structural checks proves only that the files, sections and bilingual pair satisfy repository conventions. Actual agent loading, cross-host behavior and a real-task drill require separate evidence; mark them NOT_RUN when not performed.
