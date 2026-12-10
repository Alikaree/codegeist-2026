'use strict';
/**
 * TraceReady trace engine.
 * Pure functions only (no Forge imports) so the logic is unit-testable.
 *
 * Model: every Jira issue is classified as a requirement, a risk (hazard
 * analysis item) or a verification (test case) by label or issue type.
 * Trace links are ordinary Jira issue links of any type. For each
 * requirement in a release we evaluate design-control checks inspired by
 * IEC 62304, ISO 14971 and FDA 21 CFR 820.30.
 */
const crypto = require('crypto');

const DEFAULT_CONFIG = Object.freeze({
  requirementLabels: ['requirement', 'req'],
  riskLabels: ['risk', 'hazard'],
  testLabels: ['verification', 'test-case', 'test'],
  requirementTypes: ['Requirement'],
  riskTypes: ['Risk', 'Hazard'],
  testTypes: ['Test', 'Test Case'],
  safetyLabels: ['safety', 'safety-critical'],
  failedLabels: ['result-failed', 'failed'],
  riskRequiredFor: 'safety', // 'safety' | 'all' | 'none'
  // Guardrails
  gateOnDone: true,          // workflow validator blocks closing a requirement with blocking gaps
  gateStrictSafety: true,    // ...and a safety requirement with outdated evidence or open risk controls
  waiverLabels: ['trace-waiver'], // documented deviation: lets the transition through
  watchChanges: true,        // comment when a verified requirement's text changes
});

const CLASS = { REQ: 'requirement', RISK: 'risk', TEST: 'verification' };
const STATUS = { READY: 'ready', AT_RISK: 'at-risk', BLOCKED: 'blocked' };
const GATE = { READY: 'READY', AT_RISK: 'AT RISK', BLOCKED: 'BLOCKED', EMPTY: 'NO SCOPE' };

const lc = (s) => String(s || '').trim().toLowerCase();
const lcSet = (arr) => new Set((arr || []).map(lc).filter(Boolean));

function normalizeConfig(cfg) {
  const c = { ...DEFAULT_CONFIG, ...(cfg || {}) };
  for (const k of ['requirementLabels', 'riskLabels', 'testLabels', 'requirementTypes', 'riskTypes', 'testTypes', 'safetyLabels', 'failedLabels', 'waiverLabels']) {
    if (typeof c[k] === 'string') c[k] = c[k].split(',');
    c[k] = (c[k] || []).map((s) => String(s).trim()).filter(Boolean);
  }
  if (!['safety', 'all', 'none'].includes(c.riskRequiredFor)) c.riskRequiredFor = 'safety';
  for (const k of ['gateOnDone', 'gateStrictSafety', 'watchChanges']) c[k] = !(c[k] === false || c[k] === 'false');
  return c;
}

function labelsOf(issue) {
  return lcSet(issue && issue.fields && issue.fields.labels);
}

function classify(issue, cfg) {
  if (!issue || !issue.fields) return null;
  const labels = labelsOf(issue);
  const type = lc(issue.fields.issuetype && issue.fields.issuetype.name);
  const has = (set) => [...set].some((l) => labels.has(l));
  if (has(lcSet(cfg.requirementLabels)) || lcSet(cfg.requirementTypes).has(type)) return CLASS.REQ;
  if (has(lcSet(cfg.riskLabels)) || lcSet(cfg.riskTypes).has(type)) return CLASS.RISK;
  if (has(lcSet(cfg.testLabels)) || lcSet(cfg.testTypes).has(type)) return CLASS.TEST;
  return null;
}

function statusName(issue) {
  return (issue.fields.status && issue.fields.status.name) || 'Unknown';
}
function statusCategory(issue) {
  const s = issue.fields.status;
  return lc(s && s.statusCategory && s.statusCategory.key);
}
function isDone(issue) {
  return statusCategory(issue) === 'done';
}

function testResult(issue, cfg) {
  const labels = labelsOf(issue);
  if ([...lcSet(cfg.failedLabels)].some((l) => labels.has(l)) || /fail/i.test(statusName(issue))) return 'failed';
  if (isDone(issue)) return 'passed';
  return 'not-run';
}

function riskState(issue) {
  return isDone(issue) ? 'controlled' : 'open';
}

function verifiedAt(issue) {
  return issue.fields.resolutiondate || issue.fields.statuscategorychangedate || null;
}

function isSafety(issue, cfg) {
  const labels = labelsOf(issue);
  if ([...lcSet(cfg.safetyLabels)].some((l) => labels.has(l))) return true;
  const p = lc(issue.fields.priority && issue.fields.priority.name);
  return p === 'highest' || p === 'blocker';
}

function linkedKeys(issue) {
  const out = [];
  for (const l of (issue.fields && issue.fields.issuelinks) || []) {
    const other = l.inwardIssue || l.outwardIssue;
    if (other && other.key) out.push(other.key);
  }
  for (const st of (issue.fields && issue.fields.subtasks) || []) if (st.key) out.push(st.key);
  return [...new Set(out)];
}

function brief(issue, cls, cfg) {
  const b = {
    key: issue.key,
    summary: issue.fields.summary || '',
    status: statusName(issue),
    statusCategory: statusCategory(issue),
    type: issue.fields.issuetype ? issue.fields.issuetype.name : '',
    class: cls,
  };
  if (cls === CLASS.TEST) {
    b.result = testResult(issue, cfg);
    b.verifiedAt = b.result === 'passed' ? verifiedAt(issue) : null;
  }
  if (cls === CLASS.RISK) b.state = riskState(issue);
  return b;
}

const fmtDate = (iso) => (iso ? String(iso).slice(0, 10) : '');

/**
 * Evaluate one requirement.
 * @param req Jira issue (requirement)
 * @param byKey Map key -> {issue, cls}
 * @param cfg normalized config
 * @param lastChange ISO timestamp of the latest change to the requirement's content (summary/description) or null
 */
function evaluateRequirement(req, byKey, cfg, lastChange) {
  const links = linkedKeys(req).map((k) => byKey.get(k)).filter(Boolean);
  const tests = links.filter((x) => x.cls === CLASS.TEST).map((x) => brief(x.issue, CLASS.TEST, cfg));
  const risks = links.filter((x) => x.cls === CLASS.RISK).map((x) => brief(x.issue, CLASS.RISK, cfg));
  const safety = isSafety(req, cfg);
  const riskRequired = cfg.riskRequiredFor === 'all' || (cfg.riskRequiredFor === 'safety' && safety);
  const checks = [];
  const add = (id, label, status, detail, hint) => checks.push({ id, label, status, detail, hint: hint || '' });

  // 1. Implemented
  add('implemented', 'Implemented', isDone(req) ? 'pass' : 'warn',
    isDone(req) ? `Status: ${statusName(req)}` : `Status is "${statusName(req)}", not done`,
    isDone(req) ? '' : `Finish implementation of ${req.key} or move it out of this release.`);

  // 2. Verification linked
  add('verification-linked', 'Verification linked', tests.length ? 'pass' : 'fail',
    tests.length ? `${tests.length} verification item(s): ${tests.map((t) => t.key).join(', ')}` : 'No verification (test case) is linked',
    tests.length ? '' : `Link a verification test case to ${req.key} (label it "${cfg.testLabels[0] || 'verification'}").`);

  // 3. Verification passed
  if (tests.length) {
    const failed = tests.filter((t) => t.result === 'failed');
    const notRun = tests.filter((t) => t.result === 'not-run');
    if (failed.length) add('verification-passed', 'Verification passed', 'fail', `Failed: ${failed.map((t) => t.key).join(', ')}`, `Fix the defect and re-run ${failed.map((t) => t.key).join(', ')}.`);
    else if (notRun.length) add('verification-passed', 'Verification passed', 'warn', `Not executed: ${notRun.map((t) => t.key).join(', ')}`, `Execute ${notRun.map((t) => t.key).join(', ')} and record the result.`);
    else add('verification-passed', 'Verification passed', 'pass', `All ${tests.length} passed`);
  } else {
    add('verification-passed', 'Verification passed', 'na', 'Nothing to run yet');
  }

  // 4. Risk assessed
  if (risks.length) add('risk-assessed', 'Risk analysis linked', 'pass', `${risks.length} risk item(s): ${risks.map((r) => r.key).join(', ')}`);
  else if (riskRequired) add('risk-assessed', 'Risk analysis linked', 'fail', safety ? 'Safety-relevant requirement has no linked risk analysis' : 'No linked risk analysis', `Link a hazard / risk analysis item to ${req.key} (ISO 14971).`);
  else add('risk-assessed', 'Risk analysis linked', 'na', 'Not required for non-safety requirement');

  // 5. Risk controls closed
  if (risks.length) {
    const open = risks.filter((r) => r.state !== 'controlled');
    add('risk-controlled', 'Risk controls closed', open.length ? 'warn' : 'pass',
      open.length ? `Open: ${open.map((r) => r.key).join(', ')}` : 'All risk controls closed',
      open.length ? `Close the risk controls for ${open.map((r) => r.key).join(', ')} and record residual risk.` : '');
  } else {
    add('risk-controlled', 'Risk controls closed', 'na', 'No linked risks');
  }

  // 6. Suspect links (requirement changed after it was verified)
  const passed = tests.filter((t) => t.result === 'passed' && t.verifiedAt);
  const suspect = lastChange ? passed.filter((t) => new Date(lastChange) > new Date(t.verifiedAt)) : [];
  for (const t of tests) t.suspect = suspect.some((s) => s.key === t.key);
  if (suspect.length) {
    add('no-suspect', 'Evidence still valid', 'warn',
      `${req.key} changed on ${fmtDate(lastChange)} after ${suspect.map((t) => `${t.key} passed (${fmtDate(t.verifiedAt)})`).join(', ')}`,
      `Re-run ${suspect.map((t) => t.key).join(', ')}: the requirement text changed after it was verified.`);
  } else {
    add('no-suspect', 'Evidence still valid', passed.length ? 'pass' : 'na', passed.length ? 'No changes since verification' : 'No passed verification yet');
  }

  const status = checks.some((c) => c.status === 'fail') ? STATUS.BLOCKED
    : checks.some((c) => c.status === 'warn') ? STATUS.AT_RISK : STATUS.READY;

  return {
    key: req.key,
    summary: req.fields.summary || '',
    status: statusName(req),
    safety,
    labels: (req.fields.labels || []).slice(),
    fixVersions: ((req.fields.fixVersions) || []).map((v) => v.name),
    lastChange: lastChange || null,
    tests,
    risks,
    checks,
    trace: status,
  };
}

function indexIssues(issues, cfg) {
  const byKey = new Map();
  for (const issue of issues) {
    if (!issue || !issue.key || byKey.has(issue.key)) continue;
    byKey.set(issue.key, { issue, cls: classify(issue, cfg) });
  }
  return byKey;
}

function gapsFrom(rows) {
  const gaps = [];
  for (const r of rows) {
    for (const c of r.checks) {
      if (c.status === 'fail' || c.status === 'warn') {
        gaps.push({ key: r.key, summary: r.summary, check: c.id, label: c.label, severity: c.status === 'fail' ? 'blocker' : 'warning', detail: c.detail, hint: c.hint });
      }
    }
  }
  gaps.sort((a, b) => (a.severity === b.severity ? a.key.localeCompare(b.key, undefined, { numeric: true }) : a.severity === 'blocker' ? -1 : 1));
  return gaps;
}

function evidenceHash(rows) {
  const canon = rows.map((r) => ({
    k: r.key, s: r.status, t: r.trace,
    v: r.tests.map((t) => [t.key, t.result, t.verifiedAt || '']),
    r: r.risks.map((x) => [x.key, x.state]),
  }));
  return crypto.createHash('sha256').update(JSON.stringify(canon)).digest('hex');
}

/**
 * Build a release readiness report.
 * @param issues all issues in scope (requirements + linked items)
 * @param opts {projectKey, version, config, changes: Map key->ISO, now}
 */
function buildReport(issues, opts) {
  const cfg = normalizeConfig(opts && opts.config);
  const byKey = indexIssues(issues, cfg);
  const version = (opts && opts.version) || null;
  const changes = (opts && opts.changes) || new Map();

  let reqs = [...byKey.values()].filter((x) => x.cls === CLASS.REQ).map((x) => x.issue);
  if (version) reqs = reqs.filter((r) => ((r.fields.fixVersions) || []).some((v) => v.name === version));
  reqs.sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }));

  const rows = reqs.map((r) => evaluateRequirement(r, byKey, cfg, changes.get(r.key) || null));
  const count = (s) => rows.filter((r) => r.trace === s).length;
  const ready = count(STATUS.READY);
  const atRisk = count(STATUS.AT_RISK);
  const blocked = count(STATUS.BLOCKED);
  const total = rows.length;

  const allTests = new Map();
  const allRisks = new Map();
  for (const r of rows) {
    for (const t of r.tests) allTests.set(t.key, t);
    for (const x of r.risks) allRisks.set(x.key, x);
  }
  const tests = [...allTests.values()];
  const risks = [...allRisks.values()];

  // Items that are not traced to any requirement in the whole project scope
  const reqLinked = new Set();
  for (const x of byKey.values()) if (x.cls === CLASS.REQ) for (const k of linkedKeys(x.issue)) reqLinked.add(k);
  for (const x of byKey.values()) if (x.cls === CLASS.TEST || x.cls === CLASS.RISK) for (const k of linkedKeys(x.issue)) { const o = byKey.get(k); if (o && o.cls === CLASS.REQ) reqLinked.add(x.issue.key); }
  const orphans = [...byKey.values()]
    .filter((x) => (x.cls === CLASS.TEST || x.cls === CLASS.RISK) && !reqLinked.has(x.issue.key))
    .filter((x) => !opts || !opts.projectKey || x.issue.key.startsWith(`${opts.projectKey}-`))
    .map((x) => ({ key: x.issue.key, summary: x.issue.fields.summary, class: x.cls }));

  const gate = total === 0 ? GATE.EMPTY : blocked ? GATE.BLOCKED : atRisk ? GATE.AT_RISK : GATE.READY;
  const gaps = gapsFrom(rows);

  return {
    projectKey: (opts && opts.projectKey) || null,
    version,
    generatedAt: (opts && opts.now) || new Date().toISOString(),
    gate,
    score: total ? Math.round((ready / total) * 100) : 0,
    total, ready, atRisk, blocked,
    coverage: {
      verificationLinked: total ? Math.round((rows.filter((r) => r.tests.length).length / total) * 100) : 0,
      testsPassed: tests.filter((t) => t.result === 'passed').length,
      testsFailed: tests.filter((t) => t.result === 'failed').length,
      testsNotRun: tests.filter((t) => t.result === 'not-run').length,
      testsTotal: tests.length,
      risksControlled: risks.filter((x) => x.state === 'controlled').length,
      risksOpen: risks.filter((x) => x.state !== 'controlled').length,
      risksTotal: risks.length,
      suspect: rows.reduce((n, r) => n + r.tests.filter((t) => t.suspect).length, 0),
    },
    requirements: rows,
    gaps,
    blockers: gaps.filter((g) => g.severity === 'blocker').length,
    warnings: gaps.filter((g) => g.severity === 'warning').length,
    orphans,
    evidenceHash: evidenceHash(rows),
    config: cfg,
  };
}

/**
 * Trace view for a single issue (any class).
 */
function traceForIssue(issueKey, issues, opts) {
  const cfg = normalizeConfig(opts && opts.config);
  const byKey = indexIssues(issues, cfg);
  const me = byKey.get(issueKey);
  if (!me) return { key: issueKey, class: null, found: false };
  const changes = (opts && opts.changes) || new Map();
  if (me.cls === CLASS.REQ) {
    return { key: issueKey, found: true, class: CLASS.REQ, requirement: evaluateRequirement(me.issue, byKey, cfg, changes.get(issueKey) || null) };
  }
  // Upstream requirements for a test / risk / unclassified issue
  const upstream = linkedKeys(me.issue).map((k) => byKey.get(k)).filter((x) => x && x.cls === CLASS.REQ)
    .map((x) => evaluateRequirement(x.issue, byKey, cfg, changes.get(x.issue.key) || null));
  const self = brief(me.issue, me.cls, cfg);
  return { key: issueKey, found: true, class: me.cls, self, upstream };
}

/**
 * Change impact analysis: if `issueKey` changes, which evidence must be redone?
 */
function changeImpact(issueKey, issues, opts) {
  const cfg = normalizeConfig(opts && opts.config);
  const byKey = indexIssues(issues, cfg);
  const me = byKey.get(issueKey);
  if (!me) return { key: issueKey, found: false };
  const neighbours = (k) => (byKey.get(k) ? linkedKeys(byKey.get(k).issue) : []);
  const out = { key: issueKey, found: true, class: me.cls, summary: me.issue.fields.summary, reverify: [], reassessRisks: [], alsoAffected: [] };
  const seen = new Set([issueKey]);
  if (me.cls === CLASS.REQ) {
    for (const k of neighbours(issueKey)) {
      const x = byKey.get(k);
      if (!x) continue;
      if (x.cls === CLASS.TEST) out.reverify.push(brief(x.issue, CLASS.TEST, cfg));
      if (x.cls === CLASS.RISK) out.reassessRisks.push(brief(x.issue, CLASS.RISK, cfg));
    }
    // other requirements sharing that evidence
    for (const t of [...out.reverify, ...out.reassessRisks]) {
      for (const k of neighbours(t.key)) {
        const x = byKey.get(k);
        if (x && x.cls === CLASS.REQ && !seen.has(k)) { seen.add(k); out.alsoAffected.push({ key: k, summary: x.issue.fields.summary, via: t.key }); }
      }
    }
  } else {
    // a test or risk changed: every requirement relying on it needs review
    for (const k of neighbours(issueKey)) {
      const x = byKey.get(k);
      if (x && x.cls === CLASS.REQ && !seen.has(k)) { seen.add(k); out.alsoAffected.push({ key: k, summary: x.issue.fields.summary, via: issueKey }); }
    }
  }
  out.effort = out.reverify.length + out.reassessRisks.length;
  return out;
}

/**
 * Design-control gate for closing a requirement (used by the workflow validator).
 * Blocks when a check fails (no verification, failed verification, missing risk
 * analysis). For safety requirements it also blocks on outdated evidence and
 * open risk controls, unless strict mode is off. A waiver label lets the
 * transition through as a documented deviation.
 * @param row evaluateRequirement() result
 * @param cfg normalized config
 */
function doneGate(row, cfg) {
  const c = normalizeConfig(cfg);
  const labels = lcSet(row.labels);
  const waiver = c.waiverLabels.find((l) => labels.has(lc(l)));
  if (waiver) return { allow: true, waived: waiver, reasons: [] };
  const reasons = row.checks.filter((x) => x.status === 'fail' && x.id !== 'implemented');
  if (row.safety && c.gateStrictSafety) {
    for (const id of ['no-suspect', 'risk-controlled']) {
      const x = row.checks.find((k) => k.id === id && k.status === 'warn');
      if (x) reasons.push(x);
    }
  }
  return { allow: reasons.length === 0, waived: null, reasons };
}

function gateMessage(key, decision, cfg) {
  if (!decision || decision.allow) return '';
  const c = normalizeConfig(cfg);
  const items = decision.reasons.slice(0, 3).map((x) => `${x.label}: ${x.detail}.${x.hint ? ` ${x.hint}` : ''}`);
  const more = decision.reasons.length > 3 ? ` (+${decision.reasons.length - 3} more)` : '';
  const waiver = c.waiverLabels[0] ? ` For a documented deviation, add the label "${c.waiverLabels[0]}".` : '';
  return `TraceReady: ${key} cannot be closed yet. ${items.join(' ')}${more}${waiver}`.slice(0, 900);
}

/** Changelog items that change requirement content (summary or description). */
function contentEdits(changelog) {
  const items = (changelog && changelog.items) || [];
  return items.filter((it) => ['summary', 'description'].includes(lc(it.fieldId || it.field)));
}

/** Verified evidence that becomes outdated when a requirement changes at `when`. */
function evidenceOutdatedBy(row, when) {
  const t = when ? new Date(when).getTime() : Date.now();
  return (row.tests || []).filter((x) => x.result === 'passed' && (!x.verifiedAt || new Date(x.verifiedAt).getTime() < t));
}

module.exports = {
  DEFAULT_CONFIG, CLASS, STATUS, GATE,
  normalizeConfig, classify, testResult, riskState, isSafety, linkedKeys,
  evaluateRequirement, buildReport, traceForIssue, changeImpact, evidenceHash, fmtDate,
  doneGate, gateMessage, contentEdits, evidenceOutdatedBy,
};
