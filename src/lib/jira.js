'use strict';
/**
 * Thin Jira REST layer (Forge @forge/api). All calls run as the current
 * user when a user is present, so TraceReady never shows data the user
 * could not see in Jira itself.
 */
const api = require('@forge/api');
const { route } = api;

const FIELDS = ['summary', 'status', 'labels', 'issuelinks', 'subtasks', 'fixVersions', 'issuetype', 'priority', 'resolutiondate', 'statuscategorychangedate', 'updated', 'assignee'];
const MAX_ISSUES = 1000;

function requester(asApp) {
  if (asApp) return api.asApp();
  try {
    return api.asUser();
  } catch (e) {
    return api.asApp();
  }
}

async function jira(r, path, opts = {}) {
  const res = await r.requestJira(path, {
    method: opts.method || 'GET',
    headers: { Accept: 'application/json', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
    ...(opts.body ? { body: JSON.stringify(opts.body) } : {}),
  });
  if (res.status === 204) return null;
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = { raw: text }; }
  if (!res.ok) {
    const msg = (data && (data.errorMessages || []).join('; ')) || (data && data.errors && JSON.stringify(data.errors)) || text || res.statusText;
    const err = new Error(`Jira ${res.status}: ${msg}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

const quote = (s) => `"${String(s).replace(/(["\\])/g, '\\$1')}"`;

async function searchAll(r, jql, limit = MAX_ISSUES) {
  const issues = [];
  let nextPageToken;
  do {
    const body = { jql, fields: FIELDS, maxResults: 100 };
    if (nextPageToken) body.nextPageToken = nextPageToken;
    const page = await jira(r, route`/rest/api/3/search/jql`, { method: 'POST', body });
    issues.push(...((page && page.issues) || []));
    nextPageToken = page && page.nextPageToken;
  } while (nextPageToken && issues.length < limit);
  return issues;
}

async function fetchByKeys(r, keys) {
  const out = [];
  const list = [...new Set(keys)];
  for (let i = 0; i < list.length; i += 100) {
    const chunk = list.slice(i, i + 100);
    const jql = `key in (${chunk.map(quote).join(',')})`;
    try {
      out.push(...(await searchAll(r, jql, 100)));
    } catch (e) {
      // a key may have been deleted or be invisible to the user; fall back to one by one
      for (const k of chunk) {
        try { out.push(await jira(r, route`/rest/api/3/issue/${k}?fields=${FIELDS.join(',')}`)); } catch (e2) { /* skip */ }
      }
    }
  }
  return out;
}

function linkedKeysOf(issue) {
  const out = [];
  for (const l of (issue.fields && issue.fields.issuelinks) || []) {
    const o = l.inwardIssue || l.outwardIssue;
    if (o && o.key) out.push(o.key);
  }
  return out;
}

/** Load all issues of a project plus any linked issues that live elsewhere. */
async function loadProjectScope(r, projectKey) {
  const issues = await searchAll(r, `project = ${quote(projectKey)} ORDER BY key ASC`);
  const have = new Set(issues.map((i) => i.key));
  const missing = new Set();
  for (const i of issues) for (const k of linkedKeysOf(i)) if (!have.has(k)) missing.add(k);
  if (missing.size) issues.push(...(await fetchByKeys(r, [...missing])));
  return { issues, truncated: issues.length >= MAX_ISSUES };
}

/** Load one issue, its neighbours, and its neighbours' neighbours (enough for trace + impact). */
async function loadIssueNeighbourhood(r, issueKey) {
  const [me] = await fetchByKeys(r, [issueKey]);
  if (!me) return [];
  const first = await fetchByKeys(r, linkedKeysOf(me));
  const have = new Set([me.key, ...first.map((i) => i.key)]);
  const secondKeys = [];
  for (const i of first) for (const k of linkedKeysOf(i)) if (!have.has(k)) secondKeys.push(k);
  const second = secondKeys.length ? await fetchByKeys(r, secondKeys.slice(0, 200)) : [];
  return [me, ...first, ...second];
}

const CONTENT_FIELDS = ['summary', 'description'];

/**
 * Latest change to requirement content (summary/description) per issue.
 * Uses the bulk changelog API, falls back to per-issue changelog.
 * @returns Map key -> ISO timestamp
 */
async function contentChanges(r, issues) {
  const result = new Map();
  if (!issues.length) return result;
  const idToKey = new Map(issues.map((i) => [String(i.id), i.key]));
  const toIso = (v) => {
    if (v == null || v === '') return null;
    if (typeof v === 'number' || /^\d+$/.test(String(v))) {
      const n = Number(v);
      return new Date(n < 1e12 ? n * 1000 : n).toISOString();
    }
    const d = new Date(v);
    return isNaN(d.getTime()) ? null : d.toISOString();
  };
  const record = (key, raw) => {
    const created = toIso(raw);
    if (!key || !created) return;
    const prev = result.get(key);
    if (!prev || new Date(created) > new Date(prev)) result.set(key, created);
  };
  const isContent = (it) => CONTENT_FIELDS.includes(it.fieldId || '') || CONTENT_FIELDS.includes(String(it.field || '').toLowerCase()) || /acceptance/i.test(it.field || '');
  try {
    const ids = issues.map((i) => String(i.id)).filter(Boolean);
    for (let i = 0; i < ids.length; i += 1000) {
      let nextPageToken;
      do {
        const body = { issueIdsOrKeys: ids.slice(i, i + 1000), fieldIds: CONTENT_FIELDS, maxResults: 1000 };
        if (nextPageToken) body.nextPageToken = nextPageToken;
        const page = await jira(r, route`/rest/api/3/changelog/bulkfetch`, { method: 'POST', body });
        for (const log of (page && page.issueChangeLogs) || []) {
          const key = idToKey.get(String(log.issueId));
          for (const h of log.changeHistories || []) if ((h.items || []).some(isContent)) record(key, h.created);
        }
        nextPageToken = page && page.nextPageToken;
      } while (nextPageToken);
    }
  } catch (e) {
    await Promise.all(issues.slice(0, 60).map(async (iss) => {
      try {
        const page = await jira(r, route`/rest/api/3/issue/${iss.key}/changelog?maxResults=100`);
        for (const h of (page && page.values) || []) if ((h.items || []).some(isContent)) record(iss.key, h.created);
      } catch (e2) { /* ignore */ }
    }));
  }
  return result;
}

async function listVersions(r, projectKey) {
  const v = await jira(r, route`/rest/api/3/project/${projectKey}/versions`);
  return (v || []).map((x) => ({ id: x.id, name: x.name, released: !!x.released, archived: !!x.archived, releaseDate: x.releaseDate || null }));
}

async function serverBaseUrl(r) {
  try {
    const info = await jira(r, route`/rest/api/3/serverInfo`);
    return (info && info.baseUrl) || '';
  } catch (e) {
    return '';
  }
}

async function getProject(r, projectKey) {
  return jira(r, route`/rest/api/3/project/${projectKey}`);
}

/** Status category key ('new', 'indeterminate', 'done') of a workflow status id. */
async function statusCategory(r, statusId) {
  if (!statusId) return null;
  const st = await jira(r, route`/rest/api/3/status/${String(statusId)}`);
  return (st && st.statusCategory && String(st.statusCategory.key || '').toLowerCase()) || null;
}

async function addComment(r, issueKey, adf) {
  return jira(r, route`/rest/api/3/issue/${issueKey}/comment`, { method: 'POST', body: { body: adf } });
}

async function addLabels(r, issueKey, labels) {
  return jira(r, route`/rest/api/3/issue/${issueKey}`, { method: 'PUT', body: { update: { labels: labels.map((l) => ({ add: l })) } } });
}

module.exports = {
  requester, jira, searchAll, fetchByKeys, loadProjectScope, loadIssueNeighbourhood, contentChanges,
  listVersions, serverBaseUrl, getProject, addLabels, statusCategory, addComment, quote, route,
};
