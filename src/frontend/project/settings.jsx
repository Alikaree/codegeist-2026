import React, { useEffect, useState } from 'react';
import { Stack, Inline, Text, Heading, Lozenge, Button, Spinner, Textfield, Label, RadioGroup, Toggle } from '@forge/react';
import { invoke } from '@forge/bridge';

export function Settings({ projectKey }) {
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
