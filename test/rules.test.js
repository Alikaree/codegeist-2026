'use strict';
// Unit tests for the individual design-control rules in the trace engine.
const test = require('node:test');
const assert = require('node:assert');
const engine = require('../src/lib/engine');

const cfg = engine.normalizeConfig({});

function issue({ key = 'X-1', type = 'Task', labels = [], status = 'To Do', category = 'new', priority = 'Medium', links = [], subtasks = [] } = {}) {
  return {
    key,
    fields: {
      issuetype: { name: type },
      labels,
      status: { name: status, statusCategory: { key: category } },
      priority: { name: priority },
      issuelinks: links,
      subtasks,
    },
  };
}

test('classify: labels win, issue types work, and anything else is ignored', () => {
  assert.strictEqual(engine.classify(issue({ labels: ['Requirement'] }), cfg), engine.CLASS.REQ);
  assert.strictEqual(engine.classify(issue({ type: 'Hazard' }), cfg), engine.CLASS.RISK);
  assert.strictEqual(engine.classify(issue({ type: 'Test Case' }), cfg), engine.CLASS.TEST);
  assert.strictEqual(engine.classify(issue({ labels: ['frontend'] }), cfg), null);
  assert.strictEqual(engine.classify({ key: 'X-2' }, cfg), null);
});

test('testResult: failed label or status beats done, open tests are not run', () => {
  assert.strictEqual(engine.testResult(issue({ category: 'done', status: 'Done' }), cfg), 'passed');
  assert.strictEqual(engine.testResult(issue({ category: 'done', status: 'Done', labels: ['result-failed'] }), cfg), 'failed');
  assert.strictEqual(engine.testResult(issue({ status: 'Failed', category: 'indeterminate' }), cfg), 'failed');
  assert.strictEqual(engine.testResult(issue({ status: 'In Progress', category: 'indeterminate' }), cfg), 'not-run');
});

test('riskState follows the done status category', () => {
  assert.strictEqual(engine.riskState(issue({ category: 'done' })), 'controlled');
  assert.strictEqual(engine.riskState(issue({ category: 'indeterminate' })), 'open');
});

test('isSafety: safety labels or highest/blocker priority', () => {
  assert.strictEqual(engine.isSafety(issue({ labels: ['Safety-Critical'] }), cfg), true);
  assert.strictEqual(engine.isSafety(issue({ priority: 'Highest' }), cfg), true);
  assert.strictEqual(engine.isSafety(issue({ priority: 'Blocker' }), cfg), true);
  assert.strictEqual(engine.isSafety(issue({ priority: 'High' }), cfg), false);
});

test('linkedKeys: both link directions and subtasks, without duplicates', () => {
  const i = issue({
    links: [{ outwardIssue: { key: 'X-2' } }, { inwardIssue: { key: 'X-3' } }, { outwardIssue: { key: 'X-2' } }, {}],
    subtasks: [{ key: 'X-4' }],
  });
  assert.deepStrictEqual(engine.linkedKeys(i).sort(), ['X-2', 'X-3', 'X-4']);
  assert.deepStrictEqual(engine.linkedKeys({ fields: {} }), []);
});

test('normalizeConfig: unknown risk policy falls back to safety, lists are trimmed', () => {
  const c = engine.normalizeConfig({ riskRequiredFor: 'sometimes', safetyLabels: ' a , ,b ' });
  assert.strictEqual(c.riskRequiredFor, 'safety');
  assert.deepStrictEqual(c.safetyLabels, ['a', 'b']);
  assert.strictEqual(engine.normalizeConfig({ riskRequiredFor: 'all' }).riskRequiredFor, 'all');
});

test('evidenceHash is stable and changes when a test result changes', () => {
  const rows = [{ key: 'R-1', status: 'Done', trace: 'ready', tests: [{ key: 'T-1', result: 'passed', verifiedAt: '2026-12-01' }], risks: [{ key: 'H-1', state: 'controlled' }] }];
  const h1 = engine.evidenceHash(rows);
  assert.match(h1, /^[0-9a-f]{64}$/);
  assert.strictEqual(engine.evidenceHash(JSON.parse(JSON.stringify(rows))), h1);
  const changed = JSON.parse(JSON.stringify(rows));
  changed[0].tests[0].result = 'failed';
  assert.notStrictEqual(engine.evidenceHash(changed), h1);
});
