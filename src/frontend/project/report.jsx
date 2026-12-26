import React from 'react';
import { Box, Stack, Inline, Text, Heading, Lozenge, SectionMessage, DynamicTable, xcss } from '@forge/react';
import { TRACE, RESULT, cardX, IssueLink } from './shared';

export function Stat({ title, value, children }) {
  return (
    <Box xcss={cardX}>
      <Stack space="space.075">
        <Text size="small" color="color.text.subtle" weight="medium">{title}</Text>
        <Heading size="large">{value}</Heading>
        {children}
      </Stack>
    </Box>
  );
}

export function Matrix({ rep }) {
  const head = {
    cells: [
      { key: 'req', content: 'Requirement', isSortable: true },
      { key: 'summary', content: 'Description' },
      { key: 'risk', content: 'Risk analysis' },
      { key: 'ver', content: 'Verification' },
      { key: 'trace', content: 'Trace status', isSortable: true },
    ],
  };
  const order = { blocked: 0, 'at-risk': 1, ready: 2 };
  const rows = rep.requirements.map((r) => ({
    key: r.key,
    cells: [
      { key: r.key, content: <Inline space="space.075" alignBlock="center" shouldWrap><IssueLink k={r.key} />{r.safety ? <Lozenge appearance="discovery">Safety</Lozenge> : null}</Inline> },
      { key: 's', content: <Text>{r.summary}</Text> },
      {
        key: 'r',
        content: r.risks.length
          ? <Stack space="space.050">{r.risks.map((x) => <Inline key={x.key} space="space.050" alignBlock="center"><IssueLink k={x.key} /><Lozenge appearance={x.state === 'controlled' ? 'success' : 'moved'}>{x.state === 'controlled' ? 'Closed' : 'Open'}</Lozenge></Inline>)}</Stack>
          : (r.checks.find((c) => c.id === 'risk-assessed').status === 'fail' ? <Lozenge appearance="removed">Missing</Lozenge> : <Text color="color.text.subtlest">n/a</Text>),
      },
      {
        key: 'v',
        content: r.tests.length
          ? <Stack space="space.050">{r.tests.map((t) => <Inline key={t.key} space="space.050" alignBlock="center"><IssueLink k={t.key} /><Lozenge appearance={t.suspect ? 'moved' : RESULT[t.result].appearance}>{t.suspect ? 'Suspect' : RESULT[t.result].label}</Lozenge></Inline>)}</Stack>
          : <Lozenge appearance="removed">Missing</Lozenge>,
      },
      { key: order[r.trace], content: <Lozenge appearance={TRACE[r.trace].appearance} isBold>{TRACE[r.trace].label}</Lozenge> },
    ],
  }));
  return <DynamicTable head={head} rows={rows} rowsPerPage={25} emptyView="No requirements in scope" />;
}

export function Findings({ rep }) {
  if (!rep.gaps.length && !rep.orphans.length) {
    return <SectionMessage appearance="success" title="No open findings"><Text>This release is fully traced.</Text></SectionMessage>;
  }
  const head = { cells: [
    { key: 'sev', content: 'Severity' }, { key: 'req', content: 'Requirement' }, { key: 'f', content: 'Finding' }, { key: 'a', content: 'Required action' },
  ] };
  const rows = rep.gaps.map((g, i) => ({
    key: `${g.key}-${g.check}-${i}`,
    cells: [
      { key: 'sev', content: <Lozenge appearance={g.severity === 'blocker' ? 'removed' : 'moved'} isBold>{g.severity === 'blocker' ? 'Blocker' : 'Warning'}</Lozenge> },
      { key: 'req', content: <IssueLink k={g.key} /> },
      { key: 'f', content: <Stack space="space.025"><Text weight="medium">{g.label}</Text><Text size="small" color="color.text.subtle">{g.detail}</Text></Stack> },
      { key: 'a', content: <Text>{g.hint}</Text> },
    ],
  }));
  return (
    <Stack space="space.200">
      <DynamicTable head={head} rows={rows} rowsPerPage={25} />
      {rep.orphans.length > 0 && (
        <SectionMessage appearance="information" title={`${rep.orphans.length} untraced item(s)`}>
          <Text>These risks or tests are not linked to any requirement: {rep.orphans.map((o) => o.key).join(', ')}</Text>
        </SectionMessage>
      )}
    </Stack>
  );
}
