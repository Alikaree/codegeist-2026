'use strict';
const J = require('./jira');
const engine = require('./engine');
const { getConfig } = require('./config');
const audit = require('./auditpack');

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

module.exports = { report, issueTrace, impact, versions, createAuditPack, createRemediationTasks, markIssue, projectOf, cleanKey, listSpaces: async () => audit.listSpaces(J.requester()) };
