'use strict';
/* Smoke test of the Forge-facing layers with a mocked Jira / Confluence. */
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const demo = require('../src/lib/demo-data');

const keyOf = {};
demo.ITEMS.forEach((it, i) => { keyOf[it.ref] = `PG-${i + 1}`; });
const links = {};
for (const [a, b] of demo.LINKS) { (links[a] = links[a] || []).push(b); (links[b] = links[b] || []).push(a); }
const issues = demo.ITEMS.map((it, i) => ({
  id: String(10000 + i),
  key: keyOf[it.ref],
  fields: {
    summary: it.summary,
    labels: [demo.LABEL_FOR_KIND[it.kind], ...it.labels],
    issuetype: { name: 'Task' },
    status: it.done ? { name: 'Done', statusCategory: { key: 'done' } } : { name: 'To Do', statusCategory: { key: 'new' } },
    resolutiondate: it.done ? '2026-12-01T10:00:00.000+0000' : null,
    fixVersions: it.kind === 'requirement' ? [{ name: '2.4.0' }] : [],
    issuelinks: (links[it.ref] || []).map((r) => ({ type: { name: 'Relates' }, outwardIssue: { key: keyOf[r] } })),
  },
}));

const calls = [];
const store = new Map();
function respond(status, body) {
  return { status, ok: status < 400, statusText: String(status), text: async () => (body === undefined ? '' : JSON.stringify(body)) };
}
const requestJira = async (path, opts) => {
  calls.push([opts.method, path]);
  const body = opts.body ? JSON.parse(opts.body) : null;
  if (path.startsWith('/rest/api/3/search/jql')) {
    const m = /key in \(([^)]*)\)/.exec(body.jql);
    if (m) { const want = m[1].split(',').map((s) => s.replace(/"/g, '')); return respond(200, { issues: issues.filter((i) => want.includes(i.key)) }); }
    return respond(200, { issues });
  }
  if (path.startsWith('/rest/api/3/changelog/bulkfetch')) {
    return respond(200, { issueChangeLogs: [{ issueId: '10001', changeHistories: [{ created: 1796811934000, items: [{ field: 'description', fieldId: 'description' }] }] }] });
  }
  if (path.startsWith('/rest/api/3/serverInfo')) return respond(200, { baseUrl: 'https://demo.atlassian.net' });
  if (/\/rest\/api\/3\/project\/PG\/versions/.test(path)) return respond(200, [{ id: '1', name: '2.4.0', released: false }]);
  if (/\/rest\/api\/3\/project\/PG$/.test(path)) return respond(200, { id: '100', key: 'PG', name: 'PulseGuard', issueTypes: [{ id: '3', name: 'Task', subtask: false }] });
  if (path === '/rest/api/3/issue' && opts.method === 'POST') return respond(201, { id: '20000', key: `PG-${100 + calls.length}` });
  if (path === '/rest/api/3/issueLink') return respond(201);
  return respond(404, { errorMessages: [`no mock for ${path}`] });
};
const requestConfluence = async (path, opts) => {
  calls.push([opts.method, path]);
  if (path.startsWith('/wiki/api/v2/spaces')) return respond(200, { results: [{ id: '55', key: 'QMS', name: 'Quality', type: 'global', status: 'current' }] });
  if (path.startsWith('/wiki/api/v2/pages')) {
    const b = JSON.parse(opts.body);
    assert.ok(b.body.value.includes('Traceability matrix'));
    return respond(200, { id: '999', title: b.title, _links: { base: 'https://demo.atlassian.net/wiki', webui: '/spaces/QMS/pages/999' } });
  }
  return respond(404, {});
};
const route = (strings, ...vals) => strings.reduce((acc, s, i) => acc + s + (i < vals.length ? encodeURIComponent(vals[i]) : ''), '');
const apiMock = { route, asUser: () => ({ requestJira, requestConfluence }), asApp: () => ({ requestJira, requestConfluence }) };
const kvsMock = { kvs: { get: async (k) => store.get(k), set: async (k, v) => { store.set(k, v); } } };

const origLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === '@forge/api') return apiMock;
  if (request === '@forge/kvs') return kvsMock;
  return origLoad.call(this, request, ...rest);
};

const actions = require('../src/actions');
const service = require('../src/lib/service');

test('get-release-readiness action', async () => {
  const out = await actions.getReleaseReadiness({ projectKey: 'pg', version: '2.4.0' });
  assert.ifError(out.error);
  assert.strictEqual(out.releaseGate, 'BLOCKED');
  assert.strictEqual(out.readinessScorePercent, 38);
  assert.strictEqual(out.blockers.length, 3);
  assert.strictEqual(out.coverage.suspect, 1);
  const w = out.warnings.find((g) => g.requirement === 'PG-2');
  assert.match(w.finding, /changed on 2026-12-/);
  assert.ok(out.matrix[0].url.startsWith('https://demo.atlassian.net/browse/'));
});

test('context fallback and trace action', async () => {
  const out = await actions.getRequirementTrace({ context: { jira: { issueKey: 'PG-4', projectKey: 'PG' } } });
  assert.ifError(out.error);
  assert.strictEqual(out.role, 'requirement');
  assert.strictEqual(out.traceStatus, 'blocked');
  const t = await actions.getRequirementTrace({ issueKey: 'PG-16' });
  assert.strictEqual(t.role, 'verification');
});

test('impact action', async () => {
  const out = await actions.analyzeChangeImpact({ issueKey: 'PG-2' });
  assert.deepStrictEqual(out.verificationToRerun.map((x) => x.key), ['PG-14']);
});

test('audit pack + remediation tasks', async () => {
  const out = await actions.createAuditPack({ projectKey: 'PG', version: '2.4.0', spaceKey: 'QMS' });
  assert.ifError(out.error);
  assert.strictEqual(out.pageUrl, 'https://demo.atlassian.net/wiki/spaces/QMS/pages/999');
  const t = await actions.createRemediationTasks({ projectKey: 'PG', version: '2.4.0' });
  assert.ifError(t.error);
  assert.strictEqual(t.created.length, 4); // 3 blockers + 1 suspect
});

test('missing inputs produce guidance, not crashes', async () => {
  const out = await actions.getReleaseReadiness({});
  assert.match(out.error, /project key/i);
});
