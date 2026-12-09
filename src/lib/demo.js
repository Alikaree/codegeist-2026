'use strict';
/**
 * Loads the PulseGuard demo dataset into a Jira project so judges and new
 * users can see TraceReady working in under a minute.
 */
const { route } = require('@forge/api');
const { jira } = require('./jira');
const data = require('./demo-data');
const { setState, getState } = require('./config');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adf = (text) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

async function pickIssueType(r, projectKey) {
  let types = [];
  try {
    const meta = await jira(r, route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes?maxResults=${50}`);
    types = (meta && (meta.issueTypes || meta.values)) || [];
  } catch (e) {
    const p = await jira(r, route`/rest/api/3/project/${projectKey}`);
    types = (p && p.issueTypes) || [];
  }
  types = types.filter((t) => !t.subtask);
  const prefer = ['task', 'story', 'requirement'];
  for (const name of prefer) {
    const t = types.find((x) => String(x.name).toLowerCase() === name);
    if (t) return t;
  }
  return types.find((t) => !/epic/i.test(t.name)) || types[0];
}

async function ensureVersion(r, project) {
  try {
    const versions = await jira(r, route`/rest/api/3/project/${project.key}/versions`);
    const found = (versions || []).find((v) => v.name === data.VERSION);
    if (found) return found;
    return await jira(r, route`/rest/api/3/version`, { method: 'POST', body: { name: data.VERSION, projectId: Number(project.id), description: 'PulseGuard firmware 2.4.0 (TraceReady demo)' } });
  } catch (e) {
    return null; // releases disabled or no permission: demo still works without a version
  }
}

async function linkTypeName(r) {
  try {
    const t = await jira(r, route`/rest/api/3/issueLinkType`);
    const list = (t && t.issueLinkTypes) || [];
    const rel = list.find((x) => /relate/i.test(x.name));
    return (rel || list[0] || { name: 'Relates' }).name;
  } catch (e) {
    return 'Relates';
  }
}

async function transitionTo(r, key, category) {
  const t = await jira(r, route`/rest/api/3/issue/${key}/transitions`);
  const target = ((t && t.transitions) || []).find((x) => x.to && x.to.statusCategory && x.to.statusCategory.key === category);
  if (!target) return false;
  await jira(r, route`/rest/api/3/issue/${key}/transitions`, { method: 'POST', body: { transition: { id: target.id } } });
  return true;
}

async function bulkCreate(r, issueUpdates) {
  const res = await jira(r, route`/rest/api/3/issue/bulk`, { method: 'POST', body: { issueUpdates } });
  return res;
}

async function loadDemo(r, projectKey) {
  const prev = await getState(`demo:${projectKey}`);
  if (prev && prev.keys && Object.keys(prev.keys).length) {
    return { alreadyLoaded: true, ...prev };
  }
  const project = await jira(r, route`/rest/api/3/project/${projectKey}`);
  const [type, version, linkName] = await Promise.all([pickIssueType(r, projectKey), ensureVersion(r, project), linkTypeName(r)]);
  if (!type) throw new Error('No usable issue type found in this project.');

  const fieldsFor = (it, withVersion) => {
    const f = {
      project: { id: String(project.id) },
      issuetype: { id: String(type.id) },
      summary: it.summary,
      description: adf(it.text),
      labels: [data.LABEL_FOR_KIND[it.kind], ...it.labels, 'pulseguard-demo'],
    };
    if (withVersion && version && it.kind === 'requirement') f.fixVersions = [{ id: String(version.id) }];
    return f;
  };

  let created = await bulkCreate(r, data.ITEMS.map((it) => ({ fields: fieldsFor(it, true) })));
  if ((!created.issues || created.issues.length < data.ITEMS.length) && created.errors && created.errors.length) {
    // most likely fixVersions is not on the create screen: retry the failed ones without it
    const failed = new Set(created.errors.map((e) => e.failedElementNumber));
    const retryItems = data.ITEMS.filter((_, i) => failed.has(i));
    const again = await bulkCreate(r, retryItems.map((it) => ({ fields: fieldsFor(it, false) })));
    const okIssues = [];
    let j = 0;
    data.ITEMS.forEach((_, i) => {
      if (failed.has(i)) okIssues.push((again.issues || [])[j++]);
      else okIssues.push(created.issues.shift());
    });
    created = { issues: okIssues };
  }
  const keys = {};
  data.ITEMS.forEach((it, i) => { const iss = (created.issues || [])[i]; if (iss) keys[it.ref] = iss.key; });
  if (Object.keys(keys).length < data.ITEMS.length) throw new Error('Could not create all demo issues. Check that you can create issues in this project.');

  // Trace links
  await Promise.all(data.LINKS.map(([a, b]) => jira(r, route`/rest/api/3/issueLink`, {
    method: 'POST',
    body: { type: { name: linkName }, inwardIssue: { key: keys[a] }, outwardIssue: { key: keys[b] } },
  })));

  // Workflow state: done items, risk in progress
  await Promise.all(data.ITEMS.map(async (it) => {
    try {
      if (it.done) await transitionTo(r, keys[it.ref], 'done');
      else if (it.progress) await transitionTo(r, keys[it.ref], 'indeterminate');
    } catch (e) { /* workflow without a matching transition: leave as is */ }
  }));

  // Requirement edited after verification -> suspect evidence
  await sleep(1500);
  const edit = data.POST_VERIFICATION_EDIT;
  await jira(r, route`/rest/api/3/issue/${keys[edit.ref]}`, { method: 'PUT', body: { fields: { description: adf(edit.text) } } });

  const state = { keys, version: version ? version.name : null, loadedAt: new Date().toISOString(), projectKey };
  await setState(`demo:${projectKey}`, state);
  return state;
}

module.exports = { loadDemo };
