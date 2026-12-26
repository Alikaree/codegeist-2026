import React, { useEffect, useState } from 'react';
import { Stack, Inline, Text, Button, Spinner, SectionMessage, Link, Select, Modal, ModalHeader, ModalTitle, ModalBody, ModalFooter, Label } from '@forge/react';
import { invoke } from '@forge/bridge';
import { IssueLink } from './shared';

export function AuditModal({ projectKey, version, onClose }) {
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

export function TasksModal({ projectKey, version, blockers, onClose, onDone }) {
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
