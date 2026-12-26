import React, { useEffect, useState, useCallback } from 'react';
import ForgeReconciler, { Box, Stack, Inline, Text, Heading, Lozenge, Button, Spinner, SectionMessage, Select, Tabs, TabList, Tab, TabPanel, ProgressBar, DonutChart, ModalTransition, xcss, useProductContext } from '@forge/react';
import { invoke, rovo } from '@forge/bridge';
import { ALL, GATE, heroX } from './project/shared';
import { Stat, Matrix, Findings } from './project/report';
import { Settings } from './project/settings';
import { Guardrails } from './project/guardrails';
import { AuditModal, TasksModal } from './project/modals';
import { Empty } from './project/empty';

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
