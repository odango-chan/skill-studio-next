# G0.7–G0.8 Candidates (Not Implemented in This Round)

<!-- section-id: SEC-001 -->

## 1. Status Statement

| Item | Status | Note |
| --- | --- | --- |
| G0.7 GitHub Project | **NOT_RUN** | No Project, view or field created |
| G0.8 Automation | **NOT_RUN** | No scheduled, event-driven or project automation configured |

This round's authorization explicitly forbids creating or modifying GitHub Projects, project automation, scheduled/event-driven tasks and extra governance services, so this document only preserves candidates and the reason they were not executed.

<!-- section-id: SEC-002 -->

## 2. G0.7 Candidate: GitHub Project (not created)

Candidate uses (for later decision only, not executed):

- A single board tracking governance tasks `proposed → in_progress → review → done`.
- Issue fields carrying Scope / Write Scope / Base SHA / verification status, reducing duplication between PR and Issue.
- Alignment with skill output contracts: a human decides whether to register a `task-breakdown` Task Map.

Reason not executed: requires a separate Owner authorization, touches the external governance surface, and tensions with the "no extra governance platform" principle; Git-native Issue/PR capability must first be shown insufficient.

<!-- section-id: SEC-003 -->

## 3. G0.8 Candidate: Automation (not configured)

Candidate uses (for later decision only, not executed):

- Notes lifecycle reminders when a `proposed` note is not migrated in time.
- Enhanced report-only summary of skill structure checks on PRs (report only, never blocking).
- Scheduled drift reports for the bilingual manifest.

Reason not executed: scheduled/event-driven tasks need separate authorization; the current report-only CI covers the minimum checks; automation before real false-positive and human-review data would amplify noise.

<!-- section-id: SEC-004 -->

## 4. Preconditions to Re-evaluate

1. The Owner grants a new, explicitly scoped authorization for Project/automation.
2. Git Issue/PR plus report-only CI is shown insufficient for governance tracking with real pain-point evidence.
3. A rollback mechanism exists: any automation is off by default, auditable and switchable off in one step.

<!-- section-id: SEC-005 -->

## 5. Evidence

- No `gh project create`, `gh project edit` or `gh api graphql` project-mutation command was run this round.
- The repository has no workflow other than `.github/workflows/governance-check.yml`; that workflow only performs report-only checks and runs no project/event automation.
