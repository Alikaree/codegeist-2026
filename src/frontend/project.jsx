import React, { useEffect, useState, useCallback } from 'react';
import ForgeReconciler, {
  Box, Stack, Inline, Text, Heading, Lozenge, Button, Spinner, SectionMessage, Link, Select,
  DynamicTable, Tabs, TabList, Tab, TabPanel, ProgressBar, DonutChart, EmptyState, Modal, ModalTransition,
  ModalHeader, ModalTitle, ModalBody, ModalFooter, Textfield, Label, RadioGroup, Toggle, xcss, useProductContext,
} from '@forge/react';
import { invoke, rovo } from '@forge/bridge';

const AGENT = { type: 'forge', agentKey: 'traceready-auditor', agentName: 'TraceReady Auditor' };
const ALL = '__all__';

const GATE = {
  READY: { appearance: 'success', text: 'Every requirement in scope is implemented, verified, risk-assessed and its evidence is current.' },
  'AT RISK': { appearance: 'moved', text: 'No hard blockers, but some evidence is missing, outdated or not yet executed.' },
  BLOCKED: { appearance: 'removed', text: 'At least one requirement has a blocking design-control gap. Do not ship.' },
  'NO SCOPE': { appearance: 'default', text: 'No requirements found for this selection.' },
};
const TRACE = {
  ready: { label: 'Ready', appearance: 'success' },
  'at-risk': { label: 'At risk', appearance: 'moved' },
  blocked: { label: 'Blocked', appearance: 'removed' },
};
const RESULT = {
  passed: { label: 'Passed', appearance: 'success' },
  failed: { label: 'Failed', appearance: 'removed' },
  'not-run': { label: 'Not run', appearance: 'default' },
};

const cardX = xcss({
  padding: 'space.200', borderRadius: 'border.radius', borderWidth: 'border.width', borderStyle: 'solid',
  borderColor: 'color.border', backgroundColor: 'color.background.neutral.subtle', flexGrow: 1, minWidth: '190px',
});
const heroX = xcss({ padding: 'space.200', borderRadius: 'border.radius', backgroundColor: 'color.background.neutral', flexGrow: 1 });
const guardX = xcss({ padding: 'space.200', borderRadius: 'border.radius', backgroundColor: 'color.background.neutral.subtle', flexGrow: 1, flexBasis: '0', minWidth: '280px' });

const IssueLink = ({ k }) => <Link href={`/browse/${k}`} openNewTab>{k}</Link>;

function Stat({ title, value, children }) {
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

function Matrix({ rep }) {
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

function Findings({ rep }) {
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

function Settings({ projectKey }) {
  const [cfg, setCfg] = useState(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => { invoke('getConfig', { projectKey }).then((r) => r.ok && setCfg(r.data)); }, [projectKey]);
  if (!cfg) return <Spinner label="Loading settings" />;
  const field = (name, label, help) => (
    <Stack space="space.050">
      <Label labelFor={name}>{label}</Label>
      <Textfield id={name} name={name} defaultValue={Array.isArray(cfg[name]) ? cfg[name].join(', ') : String(cfg[name] || '')} onChange={(e) => setCfg({ ...cfg, [name]: e.target.value })} />
      <Text size="small" color="color.text.subtle">{help}</Text>
    </Stack>
  );
  const save = async () => {
    const r = await invoke('saveConfig', { projectKey, config: cfg });
    if (r.ok) { setCfg(r.data); setSaved(true); setTimeout(() => setSaved(false), 2500); }
  };
  return (
    <Stack space="space.200">
      <Text>TraceReady classifies issues by label or issue type. Comma-separated, case-insensitive. Works with Xray "Test" issues out of the box.</Text>
      {field('requirementLabels', 'Requirement labels', 'Issues with any of these labels are requirements.')}
      {field('riskLabels', 'Risk / hazard labels', 'Hazard analysis items (ISO 14971).')}
      {field('testLabels', 'Verification labels', 'Test cases or verification protocols.')}
      {field('requirementTypes', 'Requirement issue types', 'Optional, for projects with a dedicated issue type.')}
      {field('testTypes', 'Verification issue types', 'For example: Test, Test Case, Xray Test.')}
      {field('safetyLabels', 'Safety labels', 'Requirements with these labels (or Highest priority) must link to a risk analysis.')}
      {field('failedLabels', 'Failed-result labels', 'A test with one of these labels, or a status containing "fail", counts as failed.')}
      <Stack space="space.050">
        <Label labelFor="riskRequiredFor">Risk analysis required for</Label>
        <RadioGroup
          name="riskRequiredFor"
          value={cfg.riskRequiredFor}
          onChange={(e) => setCfg({ ...cfg, riskRequiredFor: e.target.value })}
          options={[
            { name: 'riskRequiredFor', value: 'safety', label: 'Safety-relevant requirements only' },
            { name: 'riskRequiredFor', value: 'all', label: 'Every requirement' },
            { name: 'riskRequiredFor', value: 'none', label: 'Never (risk links optional)' },
          ]}
        />
      </Stack>
      <Heading size="small">Release guardrails</Heading>
      <Inline space="space.100" alignBlock="center">
        <Toggle id="gateOnDone" isChecked={cfg.gateOnDone} onChange={() => setCfg({ ...cfg, gateOnDone: !cfg.gateOnDone })} />
        <Label labelFor="gateOnDone">Design-control gate: block closing a requirement with open trace gaps</Label>
      </Inline>
      <Inline space="space.100" alignBlock="center">
        <Toggle id="gateStrictSafety" isChecked={cfg.gateStrictSafety} onChange={() => setCfg({ ...cfg, gateStrictSafety: !cfg.gateStrictSafety })} />
        <Label labelFor="gateStrictSafety">Strict for safety requirements: also require current evidence and closed risk controls</Label>
      </Inline>
      <Inline space="space.100" alignBlock="center">
        <Toggle id="watchChanges" isChecked={cfg.watchChanges} onChange={() => setCfg({ ...cfg, watchChanges: !cfg.watchChanges })} />
        <Label labelFor="watchChanges">Evidence watch: comment when a verified requirement's text changes</Label>
      </Inline>
      {field('waiverLabels', 'Waiver labels', 'A requirement with one of these labels may be closed despite gaps (documented deviation).')}
      <Inline space="space.100" alignBlock="center">
        <Button appearance="primary" onClick={save}>Save settings</Button>
        {saved && <Lozenge appearance="success">Saved</Lozenge>}
      </Inline>
    </Stack>
  );
}

const EVENT = {
  blocked: { label: 'Close blocked', appearance: 'removed' },
  allowed: { label: 'Closed', appearance: 'success' },
  waived: { label: 'Waiver', appearance: 'moved' },
  evidence: { label: 'Evidence alert', appearance: 'moved' },
};

function Guardrails({ projectKey, rep }) {
  const [events, setEvents] = useState(null);
  useEffect(() => { invoke('getEvents', { projectKey }).then((r) => setEvents(r.ok ? r.data : [])); }, [projectKey]);
  const cfg = rep.config || {};
  const wouldBlock = rep.requirements.filter((r) => r.closeBlocked);
  return (
    <Stack space="space.250">
      <Text>TraceReady does not only report gaps, it keeps them from reaching a release. Two guardrails run inside Jira:</Text>
      <Inline space="space.200" shouldWrap>
        <Box xcss={guardX}>
          <Stack space="space.100">
            <Inline space="space.100" alignBlock="center">
              <Text weight="bold">Design-control gate</Text>
              <Lozenge appearance={cfg.gateOnDone ? 'success' : 'default'}>{cfg.gateOnDone ? 'On' : 'Off'}</Lozenge>
            </Inline>
            <Text size="small">A workflow validator. Moving a requirement to Done is refused while verification is missing or failed, or a safety requirement has no risk analysis{cfg.gateStrictSafety ? ', outdated evidence or open risk controls' : ''}. The label "{(cfg.waiverLabels || ['trace-waiver'])[0]}" records a documented deviation.</Text>
            <Text size="small" weight="medium">{wouldBlock.length ? `Today it would refuse to close: ${wouldBlock.map((r) => r.key).join(', ')}` : 'Every requirement in scope could be closed today.'}</Text>
          </Stack>
        </Box>
        <Box xcss={guardX}>
          <Stack space="space.100">
            <Inline space="space.100" alignBlock="center">
              <Text weight="bold">Evidence watch</Text>
              <Lozenge appearance={cfg.watchChanges ? 'success' : 'default'}>{cfg.watchChanges ? 'On' : 'Off'}</Lozenge>
            </Inline>
            <Text size="small">When someone edits the text of a requirement that has already passed verification, TraceReady comments on the requirement and on each affected test: re-run needed. No spreadsheet can catch this moment.</Text>
          </Stack>
        </Box>
      </Inline>
      <SectionMessage appearance="information" title="Turn on the gate in your workflow">
        <Text>Jira admin, once per workflow: Project settings → Workflows → edit the workflow → select the transition into Done → Rules → Add rule → "TraceReady design-control gate". Evidence watch needs no setup.</Text>
      </SectionMessage>
      <Stack space="space.100">
        <Heading size="small">Recent guardrail activity</Heading>
        {events === null && <Spinner label="Loading activity" />}
        {events && events.length === 0 && <Text color="color.text.subtle">Nothing yet. Try closing a blocked requirement, or edit the text of a verified one.</Text>}
        {events && events.length > 0 && (
          <DynamicTable
            head={{ cells: [{ key: 'when', content: 'When' }, { key: 'what', content: 'Event' }, { key: 'key', content: 'Issue' }, { key: 'detail', content: 'Detail' }] }}
            rows={events.slice(0, 15).map((e, i) => ({
              key: `ev-${i}`,
              cells: [
                { key: 'when', content: <Text size="small">{e.at.replace('T', ' ').slice(0, 16)} UTC</Text> },
                { key: 'what', content: <Lozenge appearance={(EVENT[e.type] || EVENT.evidence).appearance}>{(EVENT[e.type] || EVENT.evidence).label}</Lozenge> },
                { key: 'key', content: <Link href={`/browse/${e.key}`}>{e.key}</Link> },
                { key: 'detail', content: <Text size="small">{e.detail}</Text> },
              ],
            }))}
          />
        )}
      </Stack>
    </Stack>
  );
}

function AuditModal({ projectKey, version, onClose }) {
  const [spaces, setSpaces] = useState(null);
  const [space, setSpace] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    invoke('getSpaces', {}).then((r) => {
      if (r.ok) {
        setSpaces(r.data);
        const pick = r.data.find((s) => /\b(qms|quality|regulatory|compliance|dhf|audit)\b/i.test(`${s.key} ${s.name}`)) || r.data[0];
        if (pick) setSpace({ label: `${pick.name} (${pick.key})`, value: pick.key });
      }
      else setError(r.error);
    });
  }, []);
  const run = async () => {
    setBusy(true); setError(null);
    const r = await invoke('createAuditPack', { projectKey, version, space: space && space.value });
    setBusy(false);
    if (r.ok) setResult(r.data); else setError(r.error);
  };
  return (
    <Modal onClose={onClose} width="medium">
      <ModalHeader><ModalTitle>Generate audit pack</ModalTitle></ModalHeader>
      <ModalBody>
        <Stack space="space.200">
          <Text>Creates a Confluence page with the release decision, traceability matrix, open findings and a sign-off table, fingerprinted with a SHA-256 hash of the evidence.</Text>
          {spaces === null && !error && <Spinner label="Loading spaces" />}
          {spaces && spaces.length === 0 && <SectionMessage appearance="warning"><Text>No Confluence spaces available. Install Confluence on this site or ask for access to a space.</Text></SectionMessage>}
          {spaces && spaces.length > 0 && (
            <Stack space="space.050">
              <Label labelFor="space">Confluence space</Label>
              <Select inputId="space" options={spaces.map((s) => ({ label: `${s.name} (${s.key})`, value: s.key }))} value={space} onChange={setSpace} />
            </Stack>
          )}
          {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
          {result && (
            <SectionMessage appearance="success" title="Audit pack created">
              <Stack space="space.050">
                <Link href={result.page.url} openNewTab>{result.page.title}</Link>
                <Text size="small">Gate {result.gate}, {result.score}% ready. Fingerprint {result.evidenceHash.slice(0, 16)}…</Text>
              </Stack>
            </SectionMessage>
          )}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button appearance="subtle" onClick={onClose}>Close</Button>
        {!result && <Button appearance="primary" isDisabled={busy || !space} onClick={run}>{busy ? 'Generating…' : 'Generate page'}</Button>}
      </ModalFooter>
    </Modal>
  );
}

function TasksModal({ projectKey, version, blockers, onClose, onDone }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const run = async () => {
    setBusy(true);
    const r = await invoke('createRemediationTasks', { projectKey, version, maxTasks: 10 });
    setBusy(false);
    if (r.ok) { setResult(r.data); onDone(); } else setError(r.error);
  };
  return (
    <Modal onClose={onClose} width="small">
      <ModalHeader><ModalTitle>Create fix tasks</ModalTitle></ModalHeader>
      <ModalBody>
        <Stack space="space.150">
          <Text>Creates one Jira task (label "traceready-gap") per blocking finding and outdated evidence, linked to its requirement. Existing open tasks are not duplicated.</Text>
          <Text weight="medium">{blockers} finding(s) qualify.</Text>
          {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
          {result && (
            <SectionMessage appearance="success" title={`${result.created.length} task(s) created`}>
              <Stack space="space.050">
                {result.created.map((c) => <Inline key={c.key} space="space.050"><IssueLink k={c.key} /><Text size="small">{c.summary}</Text></Inline>)}
                {result.skipped.length > 0 && <Text size="small">Already tracked: {result.skipped.join(', ')}</Text>}
              </Stack>
            </SectionMessage>
          )}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button appearance="subtle" onClick={onClose}>Close</Button>
        {!result && <Button appearance="primary" isDisabled={busy} onClick={run}>{busy ? 'Creating…' : 'Create tasks'}</Button>}
      </ModalFooter>
    </Modal>
  );
}

function Empty({ projectKey, onLoaded }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const load = async () => {
    setBusy(true); setError(null);
    const r = await invoke('loadDemo', { projectKey });
    setBusy(false);
    if (r.ok) onLoaded(r.data); else setError(r.error);
  };
  return (
    <Stack space="space.200">
      <EmptyState
        header="No requirements traced yet"
        description="Label issues as requirement, risk or verification and link them with ordinary Jira links. Or load the PulseGuard demo: firmware 2.4.0 of a wearable ECG patch, with 8 requirements, 4 hazards and 7 tests, including the classic audit findings."
        primaryAction={<Button appearance="primary" isDisabled={busy} onClick={load}>{busy ? 'Loading demo (about 15 s)…' : 'Load PulseGuard demo data'}</Button>}
      />
      {error && <SectionMessage appearance="error" title="Demo data could not be loaded"><Text>{error}</Text></SectionMessage>}
    </Stack>
  );
}

function App() {
  const context = useProductContext();
  const projectKey = context && context.extension && context.extension.project && context.extension.project.key;
  const [versions, setVersions] = useState([]);
  const [version, setVersion] = useState(null);
  const [rep, setRep] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [modal, setModal] = useState(null);

  const load = useCallback(async (v) => {
    setLoading(true); setError(null);
    const r = await invoke('getReport', { projectKey, version: v && v !== ALL ? v : null });
    setLoading(false);
    if (r.ok) setRep(r.data); else setError(r.error);
  }, [projectKey]);

  const init = useCallback(async () => {
    const vr = await invoke('getVersions', { projectKey });
    const list = vr.ok ? vr.data.filter((v) => !v.archived) : [];
    setVersions(list);
    const pick = list.find((v) => !v.released) || list[list.length - 1];
    const v = pick ? pick.name : ALL;
    setVersion(v);
    await load(v);
  }, [projectKey, load]);

  useEffect(() => { if (projectKey) init(); }, [projectKey]);

  const ask = async () => {
    const v = version && version !== ALL ? ` release ${version}` : '';
    try { await rovo.open({ ...AGENT, prompt: `Is${v} of project ${projectKey} ready to ship? List blockers and what to do first.` }); }
    catch (e) { setError('Rovo is not available on this site. Ask an admin to activate Rovo to use the TraceReady agent.'); }
  };

  if (!projectKey || (!rep && !error)) return <Inline alignInline="center"><Spinner size="large" label="Analysing traceability" /></Inline>;

  const versionOptions = [...versions.map((v) => ({ label: v.released ? `${v.name} (released)` : v.name, value: v.name })), { label: 'All requirements', value: ALL }];
  const selected = versionOptions.find((o) => o.value === version) || null;
  const g = rep ? GATE[rep.gate] : GATE['NO SCOPE'];
  const v = version && version !== ALL ? version : null;

  return (
    <Stack space="space.300">
      <Inline spread="space-between" alignBlock="center" shouldWrap>
        <Stack space="space.050">
          <Heading size="large">Release readiness</Heading>
          <Text color="color.text.subtle">Design controls for regulated software: requirement → risk → verification, checked live from Jira.</Text>
        </Stack>
        <Inline space="space.100" alignBlock="center">
          <Box xcss={xcss({ minWidth: '220px' })}>
            <Select inputId="release" options={versionOptions} value={selected} onChange={(o) => { setVersion(o.value); load(o.value); }} />
          </Box>
          <Button iconBefore="refresh" onClick={() => load(version)} isDisabled={loading}>Refresh</Button>
        </Inline>
      </Inline>

      {error && <SectionMessage appearance="error" title="Something went wrong"><Text>{error}</Text></SectionMessage>}

      {rep && rep.total === 0 && <Empty projectKey={projectKey} onLoaded={() => init()} />}

      {rep && rep.total > 0 && (
        <Stack space="space.300">
          <Inline space="space.200" shouldWrap>
            <Box xcss={heroX}>
              <Stack space="space.100">
                <Text size="small" color="color.text.subtle" weight="medium">RELEASE GATE {v ? `· ${v}` : ''}</Text>
                <Inline space="space.150" alignBlock="center">
                  <Lozenge appearance={g.appearance} isBold maxWidth={300}>{rep.gate}</Lozenge>
                  <Heading size="xlarge">{rep.score}%</Heading>
                  <Text color="color.text.subtle">fully traced</Text>
                </Inline>
                <ProgressBar value={rep.score / 100} appearance={rep.gate === 'READY' ? 'success' : 'default'} ariaLabel="Readiness" />
                <Text size="small">{g.text}</Text>
                <Inline space="space.100" shouldWrap>
                  <Button appearance="primary" iconBefore="page" onClick={() => setModal('audit')}>Generate audit pack</Button>
                  <Button iconBefore="task" isDisabled={!rep.blockers && !rep.coverage.suspect} onClick={() => setModal('tasks')}>Create fix tasks</Button>
                  <Button iconBefore="lightbulb" onClick={ask}>Ask TraceReady agent</Button>
                </Inline>
              </Stack>
            </Box>
            <Box xcss={xcss({ minWidth: '260px' })}>
              <DonutChart
                data={[
                  { label: 'Ready', value: rep.ready, type: 'Ready' },
                  { label: 'At risk', value: rep.atRisk, type: 'At risk' },
                  { label: 'Blocked', value: rep.blocked, type: 'Blocked' },
                ]}
                colorAccessor="type"
                labelAccessor="label"
                valueAccessor="value"
                title="Requirements by trace status"
                colorPalette={[
                  { key: 'Ready', value: '#22A06B' },
                  { key: 'At risk', value: '#E2B203' },
                  { key: 'Blocked', value: '#E34935' },
                ]}
                hideMenu
                showMarkLabels
                height={240}
                width={280}
              />
            </Box>
          </Inline>

          <Inline space="space.200" shouldWrap>
            <Stat title="REQUIREMENTS" value={rep.total}>
              <Inline space="space.050" shouldWrap>
                <Lozenge appearance="success">{rep.ready} ready</Lozenge>
                <Lozenge appearance="moved">{rep.atRisk} at risk</Lozenge>
                <Lozenge appearance="removed">{rep.blocked} blocked</Lozenge>
              </Inline>
            </Stat>
            <Stat title="VERIFICATION COVERAGE" value={`${rep.coverage.verificationLinked}%`}>
              <Text size="small">{rep.coverage.testsPassed} passed · {rep.coverage.testsFailed} failed · {rep.coverage.testsNotRun} not run</Text>
            </Stat>
            <Stat title="RISK CONTROLS CLOSED" value={`${rep.coverage.risksControlled}/${rep.coverage.risksTotal}`}>
              <Text size="small">{rep.coverage.risksOpen} open risk control(s)</Text>
            </Stat>
            <Stat title="SUSPECT EVIDENCE" value={rep.coverage.suspect}>
              <Text size="small">Tests older than the requirement text</Text>
            </Stat>
          </Inline>

          <Tabs id="tr-tabs">
            <TabList>
              <Tab>Traceability matrix</Tab>
              <Tab>{`Findings (${rep.gaps.length})`}</Tab>
              <Tab>Guardrails</Tab>
              <Tab>Settings</Tab>
            </TabList>
            <TabPanel><Box xcss={xcss({ paddingBlockStart: 'space.200', width: '100%' })}><Matrix rep={rep} /></Box></TabPanel>
            <TabPanel><Box xcss={xcss({ paddingBlockStart: 'space.200', width: '100%' })}><Findings rep={rep} /></Box></TabPanel>
            <TabPanel><Box xcss={xcss({ paddingBlockStart: 'space.200', width: '100%' })}><Guardrails projectKey={projectKey} rep={rep} /></Box></TabPanel>
            <TabPanel><Box xcss={xcss({ paddingBlockStart: 'space.200', width: '100%' })}><Settings projectKey={projectKey} /></Box></TabPanel>
          </Tabs>
          <Text size="small" color="color.text.subtlest">Generated {rep.generatedAt.replace('T', ' ').slice(0, 19)} UTC · {rep.issueCount} issues scanned · evidence fingerprint {rep.evidenceHash.slice(0, 16)}</Text>
        </Stack>
      )}

      <ModalTransition>
        {modal === 'audit' && <AuditModal projectKey={projectKey} version={v} onClose={() => setModal(null)} />}
        {modal === 'tasks' && <TasksModal projectKey={projectKey} version={v} blockers={rep ? rep.blockers + rep.coverage.suspect : 0} onClose={() => setModal(null)} onDone={() => load(version)} />}
      </ModalTransition>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
