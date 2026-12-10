'use strict';
/**
 * Rovo actions (also exposed as MCP tools through the rovo:mcp module).
 * Inputs come from an LLM: validate them and fall back to the page context.
 */
const service = require('./lib/service');
const J = require('./lib/jira');

const KEY_RE = /^[A-Z][A-Z0-9_]+-\d+$/;
const PROJECT_RE = /^[A-Z][A-Z0-9_]+$/;

function ctxOf(payload) {
  const c = (payload && payload.context) || {};
  const j = c.jira || c.extension || c;
  const issueKey = j.issueKey || (j.issue && j.issue.key) || null;
  const projectKey = j.projectKey || (j.project && j.project.key) || (issueKey ? issueKey.split('-')[0] : null);
  return { issueKey, projectKey };
}

function projectFrom(payload) {
  const raw = String((payload && (payload.projectKey || payload.project)) || '').trim().toUpperCase();
  if (raw && PROJECT_RE.test(raw)) return raw;
  if (raw && KEY_RE.test(raw)) return raw.split('-')[0];
  const ctx = ctxOf(payload);
  return ctx.projectKey ? String(ctx.projectKey).toUpperCase() : null;
}

function issueFrom(payload) {
  const raw = String((payload && (payload.issueKey || payload.issue)) || '').trim().toUpperCase();
  if (raw && KEY_RE.test(raw)) return raw;
  const ctx = ctxOf(payload);
  return ctx.issueKey ? String(ctx.issueKey).toUpperCase() : null;
}

const versionFrom = (payload) => {
  const v = String((payload && (payload.version || payload.release)) || '').trim();
  return v && !/^(all|any|none|latest)$/i.test(v) ? v : null;
};

async function baseUrl() {
  try { return await J.serverBaseUrl(J.requester()); } catch (e) { return ''; }
}

function fail(message) {
  return { error: message };
}

function compactReq(r, base) {
  return {
    key: r.key,
    url: base ? `${base}/browse/${r.key}` : undefined,
    summary: r.summary,
    traceStatus: r.trace,
    safetyRelevant: r.safety,
    verification: r.tests.map((t) => `${t.key} ${t.suspect ? 'SUSPECT' : t.result}`),
    risks: r.risks.map((x) => `${x.key} ${x.state}`),
    problems: r.checks.filter((c) => c.status === 'fail' || c.status === 'warn').map((c) => `${c.label}: ${c.detail}`),
  };
}

async function getReleaseReadiness(payload) {
  const projectKey = projectFrom(payload);
  if (!projectKey) return fail('Missing project key. Ask the user which Jira project (for example "PG") to check.');
  const version = versionFrom(payload);
  try {
    const [rep, base] = await Promise.all([service.report(projectKey, version), baseUrl()]);
    if (!rep.total) {
      const versions = await service.versions(projectKey).catch(() => []);
      return {
        projectKey, version, gate: rep.gate,
        message: `No requirements found${version ? ` for release ${version}` : ''}. Requirements are issues labelled "${rep.config.requirementLabels[0]}" (or of type Requirement).`,
        availableReleases: versions.map((v) => v.name),
      };
    }
    return {
      projectKey, version: version || 'all requirements', generatedAt: rep.generatedAt,
      releaseGate: rep.gate,
      readinessScorePercent: rep.score,
      requirements: { total: rep.total, ready: rep.ready, atRisk: rep.atRisk, blocked: rep.blocked },
      coverage: rep.coverage,
      blockers: rep.gaps.filter((g) => g.severity === 'blocker').slice(0, 15).map((g) => ({ requirement: g.key, finding: `${g.label}: ${g.detail}`, action: g.hint })),
      warnings: rep.gaps.filter((g) => g.severity === 'warning').slice(0, 15).map((g) => ({ requirement: g.key, finding: `${g.label}: ${g.detail}`, action: g.hint })),
      untracedItems: rep.orphans.slice(0, 10),
      matrix: rep.requirements.slice(0, 40).map((r) => compactReq(r, base)),
      evidenceFingerprint: rep.evidenceHash.slice(0, 16),
      note: rep.truncated ? 'Project has more than 1000 issues; only the first 1000 were analysed.' : undefined,
    };
  } catch (e) {
    return fail(`Could not analyse ${projectKey}: ${e.message}`);
  }
}

async function getRequirementTrace(payload) {
  const issueKey = issueFrom(payload);
  if (!issueKey) return fail('Missing issue key (for example PG-2). Ask the user which issue to trace.');
  try {
    const [t, base] = await Promise.all([service.issueTrace(issueKey), baseUrl()]);
    if (!t.found) return fail(`Issue ${issueKey} was not found or you do not have access to it.`);
    if (t.class === 'requirement') {
      return {
        issueKey, role: 'requirement', ...compactReq(t.requirement, base),
        checks: t.requirement.checks.map((c) => ({ check: c.label, result: c.status, detail: c.detail, action: c.hint || undefined })),
        doneGate: t.closeGate ? {
          enabled: t.closeGate.enabled,
          canBeClosed: t.closeGate.allow,
          waiver: t.closeGate.waived || undefined,
          blockingChecks: t.closeGate.reasons,
        } : undefined,
      };
    }
    return {
      issueKey,
      role: t.class || 'unclassified',
      item: t.self,
      tracesTo: t.upstream.map((r) => compactReq(r, base)),
      message: t.class ? undefined : 'This issue is not labelled as requirement, risk or verification, so TraceReady does not track it.',
    };
  } catch (e) {
    return fail(`Could not trace ${issueKey}: ${e.message}`);
  }
}

async function analyzeChangeImpact(payload) {
  const issueKey = issueFrom(payload);
  if (!issueKey) return fail('Missing issue key. Ask the user which requirement, risk or test is going to change.');
  try {
    const imp = await service.impact(issueKey);
    if (!imp.found) return fail(`Issue ${issueKey} was not found or you do not have access to it.`);
    return {
      issueKey, role: imp.class || 'unclassified', summary: imp.summary,
      verificationToRerun: imp.reverify.map((t) => ({ key: t.key, summary: t.summary, currentResult: t.result })),
      risksToReassess: imp.reassessRisks.map((x) => ({ key: x.key, summary: x.summary, state: x.state })),
      otherRequirementsAffected: imp.alsoAffected,
      totalEvidenceItemsToRedo: imp.effort,
    };
  } catch (e) {
    return fail(`Could not analyse impact for ${issueKey}: ${e.message}`);
  }
}

async function createAuditPack(payload, context) {
  const projectKey = projectFrom(payload);
  if (!projectKey) return fail('Missing project key. Ask the user which Jira project the audit pack is for.');
  try {
    const res = await service.createAuditPack(projectKey, versionFrom(payload), payload && (payload.spaceKey || payload.space), { userName: 'TraceReady agent' });
    return { created: true, pageTitle: res.page.title, pageUrl: res.page.url, confluenceSpace: res.page.space, releaseGate: res.gate, readinessScorePercent: res.score, blockers: res.blockers, warnings: res.warnings, evidenceFingerprint: res.evidenceHash.slice(0, 16) };
  } catch (e) {
    return fail(`Audit pack not created: ${e.message}`);
  }
}

async function createRemediationTasks(payload) {
  const projectKey = projectFrom(payload);
  if (!projectKey) return fail('Missing project key.');
  try {
    const res = await service.createRemediationTasks(projectKey, versionFrom(payload), payload && payload.maxTasks);
    const base = await baseUrl();
    return { ...res, created: res.created.map((c) => ({ ...c, url: base ? `${base}/browse/${c.key}` : undefined })) };
  } catch (e) {
    return fail(`Tasks not created: ${e.message}`);
  }
}

module.exports = { getReleaseReadiness, getRequirementTrace, analyzeChangeImpact, createAuditPack, createRemediationTasks };
