'use strict';
const test = require('node:test');
const assert = require('node:assert');
const engine = require('../src/lib/engine');
const demo = require('../src/lib/demo-data');

function fakeIssues() {
  const keyOf = {};
  demo.ITEMS.forEach((it, i) => { keyOf[it.ref] = `PG-${i + 1}`; });
  const links = {};
  for (const [a, b] of demo.LINKS) {
    (links[a] = links[a] || []).push(b);
    (links[b] = links[b] || []).push(a);
  }
  const issues = demo.ITEMS.map((it) => ({
    key: keyOf[it.ref],
    fields: {
      summary: it.summary,
      labels: [demo.LABEL_FOR_KIND[it.kind], ...it.labels],
      issuetype: { name: 'Task' },
      status: it.done ? { name: 'Done', statusCategory: { key: 'done' } } : it.progress ? { name: 'In Progress', statusCategory: { key: 'indeterminate' } } : { name: 'To Do', statusCategory: { key: 'new' } },
      resolutiondate: it.done ? '2026-12-01T10:00:00.000+0000' : null,
      fixVersions: it.kind === 'requirement' ? [{ name: demo.VERSION }] : [],
      issuelinks: (links[it.ref] || []).map((r) => ({ type: { name: 'Relates' }, outwardIssue: { key: keyOf[r] } })),
    },
  }));
  const changes = new Map([[keyOf.R2, '2026-12-02T09:00:00.000+0000']]);
  return { issues, keyOf, changes };
}

test('demo dataset produces the intended audit findings', () => {
  const { issues, keyOf, changes } = fakeIssues();
  const rep = engine.buildReport(issues, { projectKey: 'PG', version: demo.VERSION, changes });
  const by = Object.fromEntries(rep.requirements.map((r) => [r.key, r]));
  assert.strictEqual(rep.total, 8);
  assert.strictEqual(by[keyOf.R1].trace, 'ready');
  assert.strictEqual(by[keyOf.R2].trace, 'at-risk', 'R2 changed after verification -> suspect');
  assert.ok(by[keyOf.R2].tests[0].suspect);
  assert.strictEqual(by[keyOf.R3].trace, 'ready');
  assert.strictEqual(by[keyOf.R4].trace, 'blocked', 'failed test');
  assert.strictEqual(by[keyOf.R5].trace, 'blocked', 'no verification');
  assert.strictEqual(by[keyOf.R6].trace, 'blocked', 'safety req without risk analysis');
  assert.strictEqual(by[keyOf.R7].trace, 'at-risk', 'not implemented, test not run');
  assert.strictEqual(by[keyOf.R8].trace, 'ready');
  assert.strictEqual(rep.gate, 'BLOCKED');
  assert.strictEqual(rep.score, 38);
  assert.strictEqual(rep.coverage.suspect, 1);
  assert.strictEqual(rep.coverage.testsFailed, 1);
  assert.strictEqual(rep.coverage.risksOpen, 1);
  assert.strictEqual(rep.blockers, 3);
  assert.ok(rep.gaps[0].severity === 'blocker');
  assert.strictEqual(rep.orphans.length, 0);
  assert.match(rep.evidenceHash, /^[0-9a-f]{64}$/);
});

test('change impact lists evidence to redo and shared requirements', () => {
  const { issues, keyOf } = fakeIssues();
  const imp = engine.changeImpact(keyOf.R2, issues, {});
  assert.deepStrictEqual(imp.reverify.map((t) => t.key), [keyOf.V2]);
  assert.deepStrictEqual(imp.reassessRisks.map((t) => t.key), [keyOf.H2]);
  const up = engine.changeImpact(keyOf.V1, issues, {});
  assert.deepStrictEqual(up.alsoAffected.map((x) => x.key), [keyOf.R1]);
});

test('trace for a test issue returns upstream requirements', () => {
  const { issues, keyOf } = fakeIssues();
  const t = engine.traceForIssue(keyOf.V4, issues, {});
  assert.strictEqual(t.class, 'verification');
  assert.strictEqual(t.self.result, 'failed');
  assert.strictEqual(t.upstream[0].key, keyOf.R4);
});

test('config from comma strings and issue-type classification', () => {
  const cfg = engine.normalizeConfig({ requirementLabels: 'req, shall', testTypes: 'Xray Test' });
  assert.deepStrictEqual(cfg.requirementLabels, ['req', 'shall']);
  const issue = { key: 'X-1', fields: { labels: [], issuetype: { name: 'Xray Test' } } };
  assert.strictEqual(engine.classify(issue, cfg), 'verification');
});

test('empty scope', () => {
  const rep = engine.buildReport([], { projectKey: 'PG' });
  assert.strictEqual(rep.gate, 'NO SCOPE');
  assert.strictEqual(rep.score, 0);
});

test('done gate: blocking gaps, strict safety, waiver', () => {
  const { issues, keyOf, changes } = fakeIssues();
  const rep = engine.buildReport(issues, { projectKey: 'PG', version: demo.VERSION, changes });
  const by = Object.fromEntries(rep.requirements.map((r) => [r.key, r]));
  const failed = engine.doneGate(by[keyOf.R4], {});
  assert.strictEqual(failed.allow, false);
  assert.ok(failed.reasons.some((c) => c.id === 'verification-passed'));
  assert.ok(!failed.reasons.some((c) => c.id === 'implemented'));
  const msg = engine.gateMessage(keyOf.R4, failed, {});
  assert.match(msg, /cannot be closed yet/);
  assert.ok(msg.length <= 900);
  // R2 is a safety requirement whose evidence is outdated
  assert.ok(by[keyOf.R2].safety);
  assert.strictEqual(engine.doneGate(by[keyOf.R2], {}).allow, false);
  assert.strictEqual(engine.doneGate(by[keyOf.R2], { gateStrictSafety: false }).allow, true);
  // a documented waiver lets the transition through
  const waived = engine.doneGate({ ...by[keyOf.R4], labels: [...by[keyOf.R4].labels, 'Trace-Waiver'] }, {});
  assert.strictEqual(waived.allow, true);
  assert.strictEqual(waived.waived, 'trace-waiver');
  assert.strictEqual(engine.doneGate(by[keyOf.R1], {}).allow, true);
  assert.strictEqual(engine.gateMessage(keyOf.R1, { allow: true }, {}), '');
});

test('content edits and outdated evidence', () => {
  assert.strictEqual(engine.contentEdits({ items: [{ field: 'labels' }, { fieldId: 'status' }] }).length, 0);
  assert.strictEqual(engine.contentEdits({ items: [{ field: 'Summary' }, { fieldId: 'description' }, { field: 'labels' }] }).length, 2);
  assert.strictEqual(engine.contentEdits(null).length, 0);
  const row = { tests: [
    { key: 'T1', result: 'passed', verifiedAt: '2026-12-01T00:00:00Z' },
    { key: 'T2', result: 'passed', verifiedAt: '2026-12-12T00:00:00Z' },
    { key: 'T3', result: 'failed', verifiedAt: null },
  ] };
  assert.deepStrictEqual(engine.evidenceOutdatedBy(row, '2026-12-10T00:00:00Z').map((t) => t.key), ['T1']);
});

test('config guardrail defaults and booleans', () => {
  const c = engine.normalizeConfig({ gateOnDone: 'false', waiverLabels: 'deviation, waiver' });
  assert.strictEqual(c.gateOnDone, false);
  assert.strictEqual(c.watchChanges, true);
  assert.deepStrictEqual(c.waiverLabels, ['deviation', 'waiver']);
});

test('evidence alert comments are valid ADF', () => {
  const alerts = require('../src/lib/alerts');
  const doc = alerts.requirementAlert({ key: 'PG-2', fields: ['summary'], tests: [{ key: 'PG-14', summary: 'Alarm test', verifiedAt: '2026-12-01T10:00:00Z' }], by: 'acc', versions: ['2.4.0'], baseUrl: 'https://x.atlassian.net', when: '2026-12-10T00:00:00Z' });
  assert.strictEqual(doc.type, 'doc');
  assert.strictEqual(doc.version, 1);
  const json = JSON.stringify(doc);
  assert.match(json, /https:\/\/x\.atlassian\.net\/browse\/PG-14/);
  assert.match(json, /release 2\.4\.0/);
  assert.match(json, /"type":"mention"/);
  const t = alerts.testAlert({ requirementKey: 'PG-2', verifiedAt: '2026-12-01T10:00:00Z', baseUrl: '', when: '2026-12-10T00:00:00Z' });
  assert.strictEqual(t.content[0].attrs.panelType, 'note');
  assert.ok(!JSON.stringify(t).includes('"link"'), 'no link mark without a base URL');
  const anon = alerts.requirementAlert({ key: 'PG-2', fields: [], tests: [{ key: 'PG-14' }], by: null, versions: [] });
  assert.ok(!JSON.stringify(anon).includes('mention'));
});
