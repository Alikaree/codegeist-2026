import React, { useState } from 'react';
import { Stack, Text, Button, SectionMessage, EmptyState, Label } from '@forge/react';
import { invoke } from '@forge/bridge';

export function Empty({ projectKey, onLoaded }) {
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
