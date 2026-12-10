'use strict';
/**
 * Evidence alerts: Jira comments (Atlassian Document Format) posted when a
 * verified requirement changes. Pure functions, unit-tested.
 */
const { fmtDate } = require('./engine');

const text = (t, marks) => (marks ? { type: 'text', text: t, marks } : { type: 'text', text: t });
const strong = (t) => text(t, [{ type: 'strong' }]);
const link = (t, href) => (href ? text(t, [{ type: 'link', attrs: { href } }]) : text(t));
const para = (...content) => ({ type: 'paragraph', content: content.filter(Boolean) });
const bullets = (items) => ({ type: 'bulletList', content: items.map((c) => ({ type: 'listItem', content: [para(...c)] })) });
const browse = (baseUrl, key) => (baseUrl ? `${baseUrl}/browse/${key}` : null);

/**
 * Comment for the requirement whose text changed.
 * @param a {key, fields: ['summary'|'description'], tests: [{key, summary, verifiedAt}], by, versions, baseUrl, when}
 */
function requirementAlert(a) {
  const what = (a.fields || []).length ? a.fields.join(' and ') : 'text';
  const intro = [
    strong('TraceReady: verification evidence is out of date. '),
    text(`The requirement ${what} changed${a.when ? ` on ${fmtDate(a.when)}` : ''} after these tests passed, so they no longer prove the current text:`),
  ];
  const items = a.tests.map((t) => [
    link(t.key, browse(a.baseUrl, t.key)),
    text(` ${t.summary || ''}`.trimEnd()),
    text(t.verifiedAt ? ` (passed ${fmtDate(t.verifiedAt)})` : ' (passed)'),
  ]);
  const release = (a.versions || []).length ? ` before release ${a.versions.join(', ')}` : ' before release';
  const by = a.by
    ? para(text('Changed by '), { type: 'mention', attrs: { id: a.by } }, text('.'))
    : null;
  return {
    type: 'doc',
    version: 1,
    content: [
      { type: 'panel', attrs: { panelType: 'warning' }, content: [para(...intro), bullets(items)] },
      para(strong('Next step: '), text(`re-run ${a.tests.map((t) => t.key).join(', ')}${release}, or record why the change does not affect them.`)),
      by,
    ].filter(Boolean),
  };
}

/** Comment for each test whose evidence became outdated. */
function testAlert(a) {
  return {
    type: 'doc',
    version: 1,
    content: [
      {
        type: 'panel',
        attrs: { panelType: 'note' },
        content: [para(
          strong('TraceReady: re-run needed. '),
          text('Requirement '),
          link(a.requirementKey, browse(a.baseUrl, a.requirementKey)),
          text(` changed${a.when ? ` on ${fmtDate(a.when)}` : ''} after this test passed${a.verifiedAt ? ` (${fmtDate(a.verifiedAt)})` : ''}. `),
          text('Until it is executed again against the new text, the release gate counts this result as outdated evidence.'),
        )],
      },
    ],
  };
}

module.exports = { requirementAlert, testAlert };
