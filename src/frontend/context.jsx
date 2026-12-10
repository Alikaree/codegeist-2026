import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Stack, Inline, Text, Lozenge, Button, Spinner, SectionMessage, Link, Icon, xcss, useProductContext,
} from '@forge/react';
import { invoke, rovo } from '@forge/bridge';

const AGENT = { type: 'forge', agentKey: 'traceready-auditor', agentName: 'TraceReady Auditor' };

const TRACE = {
  ready: { label: 'Trace OK', appearance: 'success' },
  'at-risk': { label: 'At risk', appearance: 'moved' },
  blocked: { label: 'Trace gap', appearance: 'removed' },
};
const RESULT = {
  passed: { label: 'Passed', appearance: 'success' },
  failed: { label: 'Failed', appearance: 'removed' },
  'not-run': { label: 'Not run', appearance: 'default' },
};
const CHECK_ICON = {
  pass: { glyph: 'check-circle', color: 'color.icon.success', label: 'Pass' },
  fail: { glyph: 'cross-circle', color: 'color.icon.danger', label: 'Fail' },
  warn: { glyph: 'warning', color: 'color.icon.warning', label: 'Warning' },
  na: { glyph: 'question-circle', color: 'color.icon.subtle', label: 'Not applicable' },
};

const card = xcss({ padding: 'space.100', borderRadius: 'border.radius', backgroundColor: 'color.background.neutral.subtle' });
const rowBox = xcss({ paddingBlock: 'space.050' });

const IssueLink = ({ k }) => <Link href={`/browse/${k}`}>{k}</Link>;

function CheckRow({ c }) {
  const ic = CHECK_ICON[c.status] || CHECK_ICON.na;
  return (
    <Box xcss={rowBox}>
      <Inline space="space.100" alignBlock="start">
        <Icon glyph={ic.glyph} label={ic.label} primaryColor={ic.color} size="small" />
        <Stack space="space.0">
          <Text weight="medium">{c.label}</Text>
          <Text size="small" color="color.text.subtle">{c.detail}</Text>
        </Stack>
      </Inline>
    </Box>
  );
}

function Evidence({ req }) {
  return (
    <Stack space="space.100">
      <Text weight="bold">Verification</Text>
      {req.tests.length === 0 && <Text color="color.text.danger">None linked</Text>}
      {req.tests.map((t) => (
        <Inline key={t.key} space="space.100" alignBlock="center" shouldWrap>
          <IssueLink k={t.key} />
          <Lozenge appearance={t.suspect ? 'moved' : RESULT[t.result].appearance}>{t.suspect ? 'Suspect' : RESULT[t.result].label}</Lozenge>
          <Text size="small" color="color.text.subtle" maxLines={1}>{t.summary}</Text>
        </Inline>
      ))}
      <Text weight="bold">Risk analysis</Text>
      {req.risks.length === 0 && <Text color={req.safety ? 'color.text.danger' : 'color.text.subtle'}>{req.safety ? 'Missing (safety-relevant)' : 'None linked'}</Text>}
      {req.risks.map((x) => (
        <Inline key={x.key} space="space.100" alignBlock="center" shouldWrap>
          <IssueLink k={x.key} />
          <Lozenge appearance={x.state === 'controlled' ? 'success' : 'moved'}>{x.state === 'controlled' ? 'Closed' : 'Open'}</Lozenge>
          <Text size="small" color="color.text.subtle" maxLines={1}>{x.summary}</Text>
        </Inline>
      ))}
    </Stack>
  );
}

function Impact({ impact }) {
  if (!impact) return null;
  const none = !impact.reverify.length && !impact.reassessRisks.length && !impact.alsoAffected.length;
  return (
    <Box xcss={card}>
      <Stack space="space.100">
        <Text weight="bold">If this issue changes</Text>
        {none && <Text>No linked evidence would need to be redone.</Text>}
        {impact.reverify.length > 0 && <Text>Re-run verification: {impact.reverify.map((t) => t.key).join(', ')}</Text>}
        {impact.reassessRisks.length > 0 && <Text>Re-assess risks: {impact.reassessRisks.map((t) => t.key).join(', ')}</Text>}
        {impact.alsoAffected.length > 0 && <Text>Review requirements: {impact.alsoAffected.map((a) => `${a.key} (via ${a.via})`).join(', ')}</Text>}
      </Stack>
    </Box>
  );
}

function RequirementView({ data, onAsk }) {
  const req = data.requirement;
  const t = TRACE[req.trace];
  const suspect = req.checks.find((c) => c.id === 'no-suspect' && c.status === 'warn');
  const [showImpact, setShowImpact] = useState(false);
  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Lozenge appearance={t.appearance} isBold>{t.label}</Lozenge>
        {req.safety && <Lozenge appearance="discovery">Safety-relevant</Lozenge>}
        {req.fixVersions.map((v) => <Lozenge key={v}>{v}</Lozenge>)}
      </Inline>
      {data.closeGate && data.closeGate.enabled && (
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Text size="small" weight="medium">Done gate</Text>
          <Lozenge appearance={data.closeGate.waived ? 'moved' : data.closeGate.allow ? 'success' : 'removed'}>
            {data.closeGate.waived ? 'Waiver' : data.closeGate.allow ? 'Can be closed' : 'Closing blocked'}
          </Lozenge>
          {!data.closeGate.allow && <Text size="small" color="color.text.subtle">{data.closeGate.reasons.join(', ')}</Text>}
        </Inline>
      )}
      {suspect && (
        <SectionMessage appearance="warning" title="Verification evidence is out of date">
          <Text>{suspect.hint}</Text>
        </SectionMessage>
      )}
      <Stack space="space.0">
        {req.checks.filter((c) => c.status !== 'na').map((c) => <CheckRow key={c.id} c={c} />)}
      </Stack>
      <Evidence req={req} />
      {showImpact && <Impact impact={data.impact} />}
      <Inline space="space.100" shouldWrap>
        <Button appearance="subtle" iconBefore="lightbulb" onClick={() => setShowImpact(!showImpact)}>{showImpact ? 'Hide change impact' : 'Change impact'}</Button>
        <Button appearance="primary" onClick={() => onAsk(`Explain the trace status of ${req.key} and what I must do before release.`)}>Ask TraceReady</Button>
      </Inline>
    </Stack>
  );
}

function DownstreamView({ data, onAsk }) {
  const self = data.self;
  const kind = data.class === 'verification' ? 'Verification' : 'Risk analysis';
  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center">
        <Lozenge appearance="new">{kind}</Lozenge>
        {self.result && <Lozenge appearance={RESULT[self.result].appearance}>{RESULT[self.result].label}</Lozenge>}
        {self.state && <Lozenge appearance={self.state === 'controlled' ? 'success' : 'moved'}>{self.state === 'controlled' ? 'Closed' : 'Open'}</Lozenge>}
      </Inline>
      <Text weight="bold">Traces to</Text>
      {data.upstream.length === 0 && (
        <SectionMessage appearance="warning" title="Not linked to any requirement">
          <Text>Link this item to the requirement it {data.class === 'verification' ? 'verifies' : 'protects'}, otherwise auditors will see it as untraced.</Text>
        </SectionMessage>
      )}
      {data.upstream.map((r) => (
        <Inline key={r.key} space="space.100" alignBlock="center" shouldWrap>
          <IssueLink k={r.key} />
          <Lozenge appearance={TRACE[r.trace].appearance}>{TRACE[r.trace].label}</Lozenge>
          <Text size="small" color="color.text.subtle" maxLines={1}>{r.summary}</Text>
        </Inline>
      ))}
      {data.impact && data.impact.alsoAffected.length > 0 && (
        <Text size="small">If this {data.class === 'verification' ? 'test' : 'risk'} changes, review {data.impact.alsoAffected.map((a) => a.key).join(', ')}.</Text>
      )}
      <Button appearance="primary" onClick={() => onAsk(`Which requirements depend on ${data.key} and are they ready for release?`)}>Ask TraceReady</Button>
    </Stack>
  );
}

function UnclassifiedView({ issueKey, onMarked }) {
  const [busy, setBusy] = useState(null);
  const mark = async (kind) => {
    setBusy(kind);
    await invoke('markIssue', { issueKey, kind });
    setBusy(null);
    onMarked();
  };
  return (
    <Stack space="space.150">
      <Text>This issue is not part of your design controls yet. Tell TraceReady what it is:</Text>
      <Inline space="space.100" shouldWrap>
        <Button isDisabled={!!busy} onClick={() => mark('requirement')}>{busy === 'requirement' ? 'Saving…' : 'Requirement'}</Button>
        <Button isDisabled={!!busy} onClick={() => mark('risk')}>{busy === 'risk' ? 'Saving…' : 'Risk'}</Button>
        <Button isDisabled={!!busy} onClick={() => mark('verification')}>{busy === 'verification' ? 'Saving…' : 'Verification'}</Button>
      </Inline>
      <Text size="small" color="color.text.subtle">This adds a label. Then link requirements to their risks and tests with normal Jira issue links.</Text>
    </Stack>
  );
}

function App() {
  const context = useProductContext();
  const issueKey = context && context.extension && context.extension.issue && context.extension.issue.key;
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!issueKey) return;
    setData(null);
    invoke('getIssueTrace', { issueKey }).then((res) => {
      if (res && res.ok) setData(res.data);
      else setError((res && res.error) || 'Unknown error');
    });
  }, [issueKey, tick]);

  const onAsk = async (prompt) => {
    try {
      await rovo.open({ ...AGENT, prompt });
    } catch (e) {
      setError('Rovo is not available on this site. Ask an admin to activate Rovo to chat with the TraceReady agent.');
    }
  };

  if (error) return <SectionMessage appearance="error" title="TraceReady"><Text>{error}</Text></SectionMessage>;
  if (!data) return <Inline alignInline="center"><Spinner label="Loading trace" /></Inline>;
  if (data.class === 'requirement') return <RequirementView data={data} onAsk={onAsk} />;
  if (data.class === 'verification' || data.class === 'risk') return <DownstreamView data={data} onAsk={onAsk} />;
  return <UnclassifiedView issueKey={issueKey} onMarked={() => setTick(tick + 1)} />;
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
