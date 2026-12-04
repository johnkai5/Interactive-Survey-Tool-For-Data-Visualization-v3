# Risk Register

This is the project's only risk register. It covers business, technical, and
team risks, ranked by likelihood times impact, each with one owner. Update it
at least once between repo checkpoints.

Last reviewed: 2026-12-03.

Scale: Likelihood (L) and Impact (I) are scored 1 (low) to 3 (high). Score is
L × I. Rank 1 is the highest score.

## Risks

| Rank | ID | Type | Risk | L | I | Score | Owner | Response |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | R2 | Technical | Secret handling is not ready for production. | 3 | 3 | 9 | Kai Johnson | Move every secret to untracked, per-environment configuration and set new values before anyone hosts real surveys. Details are kept out of this public file. |
| 2 | R1 | Business | The app is hosted only locally, with no live server planned, so participants can reach a survey only from the hosting machine or its local network. Local hosting as the target is not yet recorded as agreed by the partner. | 2 | 3 | 6 | Kai Johnson | Record the partner's agreement to local hosting in `docs/design.md` by 2027-01-15 (P2). Say in the README how participants reach a locally hosted survey. Revisit a live server if the partner needs remote participants. |
| 3 | R3 | Technical | Dependencies are out of date and `npm audit` reports known vulnerabilities, including critical ones. The Docker base image (`node:18`) is past end of life. | 3 | 2 | 6 | Kai Johnson | Upgrade in small, reviewed pull requests, one major version at a time, with CI passing after each. Tracked in issue #31. |
| 4 | R4 | Technical | The schema changes through `sync({ alter: true })` with no migrations or backups, so a model change can damage hosted data and a code rollback will not undo it. | 2 | 3 | 6 | Collin Vassallo | Back up both databases before each update. Move to migrations before real participant data exists. |
| 5 | R5 | Technical | Uploaded images live on the `visual-ui` container's disk, so they are lost when the container is rebuilt. | 2 | 3 | 6 | Norman Nomie | Mount a named volume for `visualization/ui/uploads/` in the Compose file, or move images into storage that persists. Size it for TIFF uploads, which can store 1 GB or more each. |
| 6 | R9 | Technical | The `main` ruleset requires a reviewed pull request but not a passing CI check, so a change with red CI can be merged and then run by whoever hosts the app. | 2 | 2 | 4 | Kai Johnson | Add the CI build as a required status check in the `main` ruleset. |
| 7 | R6 | Technical | CI only builds and runs Jest. It does not lint, enforce coverage, or audit dependencies, and coverage does not include the UI servers. | 2 | 2 | 4 | Kai Johnson | Add markdownlint, a coverage threshold, and `collectCoverageFrom` to CI, in separate reviewed pull requests. Tests running after the stack shuts down is tracked in issue #16. |
| 8 | R7 | Team | The team inherited the codebase and only one member worked on v2, so knowledge of the code is thin. | 2 | 2 | 4 | Kai Johnson | Keep `docs/design.md` and `AGENTS.md` current. Pair on the first change in each service. |
| 9 | R8 | Technical | Authentication has no token revocation on logout and no login rate limit. | 2 | 2 | 4 | Xiyuan Liang | Decide the authentication RFC (`documents/adr/Xiyuan-Liang-RFC-Draft.md`) before anyone hosts real surveys. |

## External Prerequisites

| ID | Prerequisite | Needed for | Asked of | Asked by | Date asked | Status |
| --- | --- | --- | --- | --- | --- | --- |
| P1 | Production host or account | A live server, if one is ever needed | Project partner | Kai Johnson | Not asked | Not needed while the target is local hosting |
| P2 | Partner agreement on local hosting as the target in `docs/design.md` and on the Definition of Shipped | R1; Definition of Shipped, winter week 3 | Project partner | Kai Johnson | Not yet asked; start by TODO | Open |
| P3 | Domain name and TLS certificate for the participant link | Public participant links on a live server | Host owner, if P1 is ever needed | Kai Johnson | Not asked | Not needed while the target is local hosting |
| P4 | Data handling or IRB requirements for participant responses, if any | Collecting real responses | Project partner | Kai Johnson | Not yet asked; start by TODO | Open |

## Plan for Staging and Rollback

See "Staging and rollback" under Deployment in [design.md](design.md). In
short: changes are exercised in CI and on developers' own local stacks before
merge, whoever hosts the app updates only to tagged commits, and rollback
checks out the previous tag and rebuilds after restoring the pre-update
database backup.
