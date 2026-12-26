# TraceReady

**Audit-ready releases for regulated software, inside Jira and Confluence.**
Built with Atlassian Forge for Codegeist 2026 (Apps for Specialized Industries).

## For Codegeist judges

| | |
| --- | --- |
| **Demo video** | [Watch on YouTube (3 minutes)](https://youtu.be/cFvIBtxELZY) |
| **Install TraceReady** | INSTALL_LINK |
| **Forge app ID** | `ari:cloud:ecosystem::app/18fa29e2-df6b-4154-ad89-65c47b39714b` |
| **Category** | Apps for Specialized Industries (medical-device, automotive and industrial software) |
| **Bonus prizes** | Best Rovo Agent (TraceReady Auditor), Best MCP App (`rovo:mcp` tools) |
| **Built during the submission period** | Yes. First commit on 8 December 2026; see the commit history. |

![Release gate on the TraceReady project page](docs/screenshots/project-page.png)

### Testing instructions (about 5 minutes)

1. Open the install link above, pick your Jira site and approve the scopes. Install on Confluence too for the audit pack.
2. In any Jira project, open **TraceReady** in the project sidebar and click **Load PulseGuard demo data**. It creates release 2.4.0 with 8 requirements, 4 hazards and 7 tests.
3. The release gate shows **BLOCKED** with the readiness score, the trace matrix and one finding per gap.
4. Open any requirement issue from the demo, for example the battery-warning requirement, and expand the **Trace** panel on the right.
5. Open Rovo chat, pick **TraceReady Auditor** and ask *"Is 2.4.0 ready to ship?"*.
6. Back on the project page, click **Generate audit pack** and open the Confluence page it links to.
7. Optional: add the **TraceReady design-control gate** to the Done transition (see below), then try to move a requirement with a failed test to Done.

### Screenshots

| Jira issue panel | Rovo agent | Confluence audit pack |
| --- | --- | --- |
| ![Trace panel on a requirement](docs/screenshots/issue-panel.png) | ![TraceReady Auditor in Rovo chat](docs/screenshots/rovo-agent.png) | ![Audit pack page in Confluence](docs/screenshots/audit-pack.png) |

Medical-device, automotive and industrial software teams must prove, for every release, that each requirement is linked to its risk analysis and to passing verification. Without that proof (IEC 62304, ISO 14971, FDA 21 CFR 820.30) the release cannot ship. Most teams rebuild this evidence by hand in spreadsheets the week before an audit, and the spreadsheet is out of date the moment someone edits a requirement.

TraceReady reads the trace from the Jira issues and links your team already has and answers one question at any moment: **can we ship this release, and if not, what exactly is missing?**

## What it does

| Where | What you get |
| --- | --- |
| **Jira issue panel** (right sidebar) | Every requirement shows its trace verdict on the collapsed panel (*Trace OK*, *At risk*, *Trace gap*). Expanded: each design-control check, the linked tests and risks, and a change-impact preview. |
| **Jira project page** | Release gate (READY, AT RISK, BLOCKED), readiness score, coverage numbers, a live traceability matrix and a findings list with the required action for each gap. |
| **Rovo agent: TraceReady Auditor** | Ask "Is 2.4.0 ready to ship?", "Why is PG-4 blocked?", "What must be re-verified if we change PG-2?". The agent calls TraceReady actions for facts and never guesses. |
| **Confluence audit pack** | One click (or one sentence to the agent) writes a frozen audit page: release decision, trace matrix, findings, sign-off table, and a SHA-256 fingerprint of the evidence. |
| **Fix tasks** | Creates one Jira task per blocking gap, linked to the requirement, without duplicates. |
| **MCP tools** | The read actions are also exposed through a `rovo:mcp` module, so Rovo Studio agents and external AI clients can query release readiness. |
| **Design-control gate** (workflow validator) | Jira refuses to move a requirement to Done while its verification is missing or failed, or a safety requirement has no risk analysis. In strict mode safety requirements also need current evidence and closed risk controls. The label `trace-waiver` records a documented deviation. |
| **Evidence watch** (trigger) | When someone edits the text of a requirement that already passed verification, TraceReady comments on the requirement and on each affected test: re-run needed. |
| **Guardrails tab** | Shows whether the gate and the watch are on, which requirements the gate would refuse to close today, and recent guardrail activity. |

### Checks per requirement

1. **Implemented**: the requirement is in a done status.
2. **Verification linked**: at least one test case is linked.
3. **Verification passed**: no linked test failed or was left unexecuted.
4. **Risk analysis linked**: required for safety-relevant requirements (label `safety` or Highest priority; configurable).
5. **Risk controls closed**: linked hazard items are done.
6. **Evidence still valid (suspect links)**: the requirement text has not changed since the test passed. TraceReady reads the Jira changelog, so editing a requirement after verification immediately flags the old test result as suspect.

### Turning on the design-control gate

Once per workflow, a Jira admin adds the rule: **Project settings → Workflows → edit → select the transition into Done → Rules → Add rule → TraceReady design-control gate**. The gate only acts on transitions into a Done-category status and on issues TraceReady classifies as requirements, and it fails open if Jira cannot be reached. The evidence watch needs no setup; both can be switched off per project in **TraceReady → Settings**.

## How it works

- Issues are classified by label (`requirement`, `risk`, `verification`) or issue type (`Requirement`, `Test`, Xray `Test`...). Both are configurable per project.
- Trace links are ordinary Jira issue links of any type, across projects.
- All Jira and Confluence calls run **as the current user**, so nobody sees data they could not already see.
- No external services and no egress: all data stays on Atlassian (Forge hosted functions and Forge storage).

```
Jira issues + links + changelog ──► trace engine ──► issue panel / project page
                                         │
                                         ├──► Rovo actions ──► TraceReady Auditor agent
                                         ├──► rovo:mcp tools ──► Rovo Studio / MCP clients
                                         └──► Confluence audit pack page
```

## Try it in two minutes

1. Install the app on a site with Jira (and Confluence + Rovo for the full experience).
2. Open any Jira project, choose **TraceReady** in the project sidebar and click **Load PulseGuard demo data**. This creates firmware release 2.4.0 of a wearable ECG patch: 8 requirements, 4 hazards and 7 tests with typical audit findings.
3. The gate shows **BLOCKED, 38%**: a failed test, a requirement without verification, a safety requirement without risk analysis, a requirement edited after its test passed, and an unexecuted test.
4. Open any requirement issue and look at the **Trace** panel on the right.
5. Click **Ask TraceReady agent**, or open Rovo chat and pick *TraceReady Auditor*.
6. Click **Generate audit pack** to write the Confluence page.

## Development

```bash
npm install
npm test             # trace engine + action tests (node:test, mocked Jira)
forge deploy
forge install
```

Code layout:

- `src/lib/engine.js`: pure trace engine (unit tested)
- `src/lib/jira.js`, `src/lib/auditpack.js`: Jira and Confluence REST layers
- `src/lib/service.js`: use cases shared by the UI resolvers and the Rovo actions
- `src/actions.js`: Rovo actions / MCP tools
- `src/frontend/*.jsx`: UI Kit issue panel and project page
- `resource/agent/prompt.txt`: agent instructions

## License

MIT
