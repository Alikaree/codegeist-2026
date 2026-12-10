'use strict';
const J = require('./jira');
const engine = require('./engine');
const { getConfig, getState, setState } = require('./config');
const audit = require('./auditpack');
const alerts = require('./alerts');

const projectOf = (issueKey) => String(issueKey || '').split('-')[0].toUpperCase();
const cleanKey = (s) => String(s || '').trim().toUpperCase();

async function report(projectKey, version, opts = {}) {
  const r = J.requester(opts.asApp);
  const key = cleanKey(projectKey);
  const cfg = await getConfig(key);
  const { issues, truncated } = await J.loadProjectScope(r, key);
  const byClass = issues.filter((i) => engine.classify(i, cfg) === engine.CLASS.REQ);
  const changes = await J.contentChanges(r, byClass);
  const rep = engine.buildReport(issues, { projectKey: key, version: version || null, config: cfg, changes });
  for (const row of rep.requirements) row.closeBlocked = cfg.gateOnDone && !engine.doneGate(row, cfg).allow;
  rep.truncated = truncated;
  rep.issueCount = issues.length;
  return rep;
}

async function issueTrace(issueKey, opts = {}) {
  const r = J.requester(opts.asApp);
  const key = cleanKey(issueKey);
  const cfg = await getConfig(projectOf(key));
  const issues = await J.loadIssueNeighbourhood(r, key);
  const reqs = issues.filter((i) => engine.classify(i, cfg) === engine.CLASS.REQ);
  const changes = await J.contentChanges(r, reqs);
  const trace = engine.traceForIssue(key, issues, { config: cfg, changes });
  trace.impact = engine.changeImpact(key, issues, { config: cfg });
  if (trace.class === engine.CLASS.REQ) {
    const g = engine.doneGate(trace.requirement, cfg);
    trace.closeGate = { enabled: cfg.gateOnDone, allow: g.allow, waived: g.waived, reasons: g.reasons.map((x) => x.label) };
  }
  return trace;
}

async function impact(issueKey, opts = {}) {
  const r = J.requester(opts.asApp);
  const key = cleanKey(issueKey);
  const cfg = await getConfig(projectOf(key));
  const issues = await J.loadIssueNeighbourhood(r, key);
  return engine.changeImpact(key, issues, { config: cfg });
}

async function versions(projectKey) {
  const r = J.requester();
  return J.listVersions(r, cleanKey(projectKey));
}

async function createAuditPack(projectKey, version, space, opts = {}) {
  const r = J.requester(opts.asApp);
  const rep = await report(projectKey, version, opts);
  if (!rep.total) throw new Error(`No requirements found in ${cleanKey(projectKey)}${version ? ` for release ${version}` : ''}. Label issues "requirement" or load the demo data first.`);
  const [baseUrl, project] = await Promise.all([J.serverBaseUrl(r), J.getProject(r, rep.projectKey).catch(() => null)]);
  const page = await audit.publishAuditPack(r, rep, { space, baseUrl, projectName: project ? project.name : rep.projectKey, generatedBy: opts.userName || 'TraceReady' });
  if (page.url && !/^https?:/i.test(page.url) && baseUrl) page.url = `${baseUrl}/wiki${page.url}`;
  return { page, gate: rep.gate, score: rep.score, blockers: rep.blockers, warnings: rep.warnings, evidenceHash: rep.evidenceHash };
}

/**
 * Create one follow-up Jira task per blocking finding (idempotent: skips
 * findings that already have an open TraceReady task).
 */
async function createRemediationTasks(projectKey, version, maxTasks = 10, opts = {}) {
  const r = J.requester(opts.asApp);
  const rep = await report(projectKey, version, opts);
  const key = rep.projectKey;
  const existing = await J.searchAll(r, `project = ${J.quote(key)} AND labels = "traceready-gap" AND statusCategory != Done`, 200);
  const already = new Set(existing.map((i) => i.fields.summary));
  const targets = rep.gaps.filter((g) => g.severity === 'blocker' || g.check === 'no-suspect').slice(0, Math.max(1, Math.min(20, Number(maxTasks) || 10)));
  const project = await J.getProject(r, key);
  const type = ((project && project.issueTypes) || []).find((t) => !t.subtask && /^task$/i.test(t.name)) || ((project && project.issueTypes) || []).find((t) => !t.subtask && !/epic/i.test(t.name));
  if (!type) throw new Error('No issue type available to create tasks.');
  const created = [];
  const skipped = [];
  for (const g of targets) {
    const summary = `[TraceReady] ${g.label} – ${g.key}`;
    if (already.has(summary)) { skipped.push(g.key); continue; }
    const res = await J.jira(r, J.route`/rest/api/3/issue`, {
      method: 'POST',
      body: {
        fields: {
          project: { id: String(project.id) },
          issuetype: { id: String(type.id) },
          summary,
          labels: ['traceready-gap'],
          description: { type: 'doc', version: 1, content: [
            { type: 'paragraph', content: [{ type: 'text', text: `Finding: ${g.detail}` }] },
            { type: 'paragraph', content: [{ type: 'text', text: `Required action: ${g.hint}` }] },
            { type: 'paragraph', content: [{ type: 'text', text: `Created by TraceReady for release ${rep.version || '(all)'}.` }] },
          ] },
        },
      },
    });
    try {
      await J.jira(r, J.route`/rest/api/3/issueLink`, { method: 'POST', body: { type: { name: 'Relates' }, inwardIssue: { key: res.key }, outwardIssue: { key: g.key } } });
    } catch (e) { /* link type may be renamed; task still created */ }
    created.push({ key: res.key, for: g.key, summary });
  }
  return { created, skipped, remainingFindings: rep.gaps.length - created.length };
}

async function markIssue(issueKey, kind) {
  const r = J.requester();
  const cfg = await getConfig(projectOf(issueKey));
  const label = kind === 'requirement' ? cfg.requirementLabels[0] : kind === 'risk' ? cfg.riskLabels[0] : cfg.testLabels[0];
  if (!label) throw new Error('No label configured for this kind.');
  await J.addLabels(r, cleanKey(issueKey), [label]);
  return { ok: true, label };
}

/**
 * Workflow validator: may this requirement move to the target status?
 * Only transitions into a Done-category status are gated. Fails open on
 * errors so a Jira outage never blocks the team's work.
 */
async function checkTransition(issueKey, toStatusId) {
  const r = J.requester(true);
  const key = cleanKey(issueKey);
  const cfg = await getConfig(projectOf(key));
  if (!cfg.gateOnDone) return { allow: true, skipped: 'disabled' };
  if (toStatusId) {
    const cat = await J.statusCategory(r, toStatusId).catch(() => null);
    if (cat && cat !== 'done') return { allow: true, skipped: 'not-done' };
  }
  const trace = await issueTrace(key, { asApp: true });
  if (!trace.found || trace.class !== engine.CLASS.REQ) return { allow: true, skipped: 'not-requirement' };
  const decision = engine.doneGate(trace.requirement, cfg);
  const result = { ...decision, message: engine.gateMessage(key, decision, cfg) };
  await logEvent(projectOf(key), {
    type: decision.allow ? (decision.waived ? 'waived' : 'allowed') : 'blocked',
    key,
    detail: decision.allow ? (decision.waived ? `Closed with waiver label "${decision.waived}"` : 'Closed: design controls complete')
      : decision.reasons.map((x) => x.label).join(', '),
  });
  return result;
}

/** Recent guardrail events per project (blocked closes, evidence alerts), newest first. */
async function logEvent(projectKey, ev) {
  try {
    const k = `events:${String(projectKey).toUpperCase()}`;
    const list = (await getState(k)) || [];
    list.unshift({ at: new Date().toISOString(), ...ev });
    await setState(k, list.slice(0, 25));
  } catch (e) { /* logging must never break the caller */ }
}

async function events(projectKey) {
  return (await getState(`events:${cleanKey(projectKey)}`)) || [];
}

/**
 * Trigger: a requirement's summary or description changed. If it had passed
 * verification, comment on the requirement and on each affected test so the
 * team re-runs them. Debounced per requirement (one alert per 10 minutes).
 */
async function onIssueUpdated(event) {
  const issue = (event && event.issue) || {};
  const key = cleanKey(issue.key);
  const edits = engine.contentEdits(event && event.changelog);
  if (!key || !edits.length) return { skipped: 'no-content-change' };
  const cfg = await getConfig(projectOf(key));
  if (!cfg.watchChanges) return { skipped: 'disabled' };
  const trace = await issueTrace(key, { asApp: true });
  if (!trace.found || trace.class !== engine.CLASS.REQ) return { skipped: 'not-requirement' };
  const when = event.timestamp ? new Date(Number(event.timestamp) || event.timestamp).toISOString() : new Date().toISOString();
  const outdated = engine.evidenceOutdatedBy(trace.requirement, when);
  if (!outdated.length) return { skipped: 'no-verified-evidence' };
  const stateKey = `alert:${key}`;
  const prev = await getState(stateKey);
  if (prev && Date.now() - new Date(prev.at).getTime() < 10 * 60 * 1000) return { skipped: 'debounced' };
  await setState(stateKey, { at: new Date().toISOString(), tests: outdated.map((t) => t.key) });
  const r = J.requester(true);
  const baseUrl = await J.serverBaseUrl(r);
  const fields = [...new Set(edits.map((e) => String(e.fieldId || e.field).toLowerCase()))];
  await J.addComment(r, key, alerts.requirementAlert({
    key, fields, tests: outdated, by: event.atlassianId || null, versions: trace.requirement.fixVersions, baseUrl, when,
  }));
  for (const t of outdated.slice(0, 10)) {
    try {
      await J.addComment(r, t.key, alerts.testAlert({ requirementKey: key, verifiedAt: t.verifiedAt, baseUrl, when }));
    } catch (e) { /* test may live in a project the app cannot comment in */ }
  }
  await logEvent(projectOf(key), { type: 'evidence', key, detail: `Text changed after ${outdated.map((t) => t.key).join(', ')} passed: re-run needed` });
  return { alerted: outdated.map((t) => t.key) };
}

module.exports = {
  report, issueTrace, impact, versions, createAuditPack, createRemediationTasks, markIssue, projectOf, cleanKey,
  checkTransition, onIssueUpdated, events, logEvent,
  listSpaces: async () => audit.listSpaces(J.requester()),
};
