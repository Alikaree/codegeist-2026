import React from 'react';
import { Link, xcss } from '@forge/react';

export const AGENT = { type: 'forge', agentKey: 'traceready-auditor', agentName: 'TraceReady Auditor' };
export const ALL = '__all__';

export const GATE = {
  READY: { appearance: 'success', text: 'Every requirement in scope is implemented, verified, risk-assessed and its evidence is current.' },
  'AT RISK': { appearance: 'moved', text: 'No hard blockers, but some evidence is missing, outdated or not yet executed.' },
  BLOCKED: { appearance: 'removed', text: 'At least one requirement has a blocking design-control gap. Do not ship.' },
  'NO SCOPE': { appearance: 'default', text: 'No requirements found for this selection.' },
};
export const TRACE = {
  ready: { label: 'Ready', appearance: 'success' },
  'at-risk': { label: 'At risk', appearance: 'moved' },
  blocked: { label: 'Blocked', appearance: 'removed' },
};
export const RESULT = {
  passed: { label: 'Passed', appearance: 'success' },
  failed: { label: 'Failed', appearance: 'removed' },
  'not-run': { label: 'Not run', appearance: 'default' },
};

export const cardX = xcss({
  padding: 'space.200', borderRadius: 'border.radius', borderWidth: 'border.width', borderStyle: 'solid',
  borderColor: 'color.border', backgroundColor: 'color.background.neutral.subtle', flexGrow: 1, minWidth: '190px',
});
export const heroX = xcss({ padding: 'space.200', borderRadius: 'border.radius', backgroundColor: 'color.background.neutral', flexGrow: 1 });
export const guardX = xcss({ padding: 'space.200', borderRadius: 'border.radius', backgroundColor: 'color.background.neutral.subtle', flexGrow: 1, flexBasis: '0', minWidth: '280px' });

export const IssueLink = ({ k }) => <Link href={`/browse/${k}`} openNewTab>{k}</Link>;


export const EVENT = {
  blocked: { label: 'Close blocked', appearance: 'removed' },
  allowed: { label: 'Closed', appearance: 'success' },
  waived: { label: 'Waiver', appearance: 'moved' },
  evidence: { label: 'Evidence alert', appearance: 'moved' },
};
