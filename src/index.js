'use strict';
const Resolver = require('@forge/resolver').default || require('@forge/resolver');
const service = require('./lib/service');
const { getConfig, saveConfig, getState } = require('./lib/config');
const { loadDemo } = require('./lib/demo');
const J = require('./lib/jira');
const actions = require('./actions');

const resolver = new Resolver();

const projectKeyOf = (req) => {
  const ext = (req.context && req.context.extension) || {};
  return (req.payload && req.payload.projectKey) || (ext.project && ext.project.key) || (ext.issue && ext.issue.key && ext.issue.key.split('-')[0]);
};

const wrap = (fn) => async (req) => {
  try {
    return { ok: true, data: await fn(req) };
  } catch (e) {
    console.error('TraceReady resolver error', e && e.stack ? e.stack : e);
    return { ok: false, error: e.message || String(e) };
  }
};

resolver.define('getReport', wrap(async (req) => service.report(projectKeyOf(req), req.payload.version || null)));
resolver.define('getVersions', wrap(async (req) => service.versions(projectKeyOf(req))));
resolver.define('getIssueTrace', wrap(async (req) => service.issueTrace(req.payload.issueKey || req.context.extension.issue.key)));
resolver.define('getSpaces', wrap(async () => service.listSpaces()));
resolver.define('createAuditPack', wrap(async (req) => {
  const name = req.context && req.context.accountId ? await userName(req.context.accountId) : null;
  return service.createAuditPack(projectKeyOf(req), req.payload.version || null, req.payload.space || null, { userName: name || 'TraceReady' });
}));
resolver.define('createRemediationTasks', wrap(async (req) => service.createRemediationTasks(projectKeyOf(req), req.payload.version || null, req.payload.maxTasks || 10)));
resolver.define('loadDemo', wrap(async (req) => loadDemo(J.requester(), projectKeyOf(req))));
resolver.define('getDemoState', wrap(async (req) => getState(`demo:${projectKeyOf(req)}`)));
resolver.define('getConfig', wrap(async (req) => getConfig(projectKeyOf(req))));
resolver.define('saveConfig', wrap(async (req) => saveConfig(projectKeyOf(req), req.payload.config || {})));
resolver.define('markIssue', wrap(async (req) => service.markIssue(req.payload.issueKey, req.payload.kind)));
resolver.define('getBaseUrl', wrap(async () => J.serverBaseUrl(J.requester())));
resolver.define('getEvents', wrap(async (req) => service.events(projectKeyOf(req))));

async function userName(accountId) {
  try {
    const u = await J.jira(J.requester(), J.route`/rest/api/3/user?accountId=${accountId}`);
    return u && u.displayName;
  } catch (e) {
    return null;
  }
}

exports.handler = resolver.getDefinitions();

/**
 * jira:issueContext dynamic status: shows the trace verdict on the collapsed
 * panel so problems are visible on every requirement without a click.
 */
exports.dynamicProps = async (payload) => {
  try {
    const key = payload && payload.extension && payload.extension.issue && payload.extension.issue.key;
    if (!key) return {};
    const t = await service.issueTrace(key, { asApp: true });
    if (!t.found || !t.class) return { status: { type: 'lozenge', value: { label: 'Not traced', type: 'default' } } };
    if (t.class === 'requirement') {
      const s = t.requirement.trace;
      if (s === 'ready') return { status: { type: 'lozenge', value: { label: 'Trace OK', type: 'success' } } };
      if (s === 'at-risk') return { status: { type: 'lozenge', value: { label: 'At risk', type: 'moved' } } };
      return { status: { type: 'lozenge', value: { label: 'Trace gap', type: 'removed' } } };
    }
    const n = t.upstream.length;
    if (!n) return { status: { type: 'lozenge', value: { label: 'Untraced', type: 'moved' } } };
    return { status: { type: 'badge', value: { label: String(n) } } };
  } catch (e) {
    console.error('dynamicProps error', e && e.message);
    return {};
  }
};

/**
 * jira:workflowValidator: blocks closing a requirement with open design-control
 * gaps. Fails open, so an error never stops the team's workflow.
 */
exports.validateDoneTransition = async (args) => {
  try {
    const key = args && args.issue && args.issue.key;
    const to = args && args.transition && args.transition.to && args.transition.to.id;
    if (!key) return { result: true };
    const d = await service.checkTransition(key, to);
    return d.allow ? { result: true } : { result: false, errorMessage: d.message };
  } catch (e) {
    console.error('TraceReady validator error', e && e.stack ? e.stack : e);
    return { result: true };
  }
};

/** trigger avi:jira:updated:issue: alert when verified requirement text changes. */
exports.onIssueUpdated = async (event) => {
  try {
    const res = await service.onIssueUpdated(event);
    if (res && res.alerted) console.log('TraceReady evidence alert', event.issue && event.issue.key, res.alerted.join(','));
    return res;
  } catch (e) {
    console.error('TraceReady trigger error', e && e.stack ? e.stack : e);
    return { error: e.message };
  }
};

// Rovo actions / MCP tools
exports.getReleaseReadiness = actions.getReleaseReadiness;
exports.getRequirementTrace = actions.getRequirementTrace;
exports.analyzeChangeImpact = actions.analyzeChangeImpact;
exports.createAuditPack = actions.createAuditPack;
exports.createRemediationTasks = actions.createRemediationTasks;
