import React, { useEffect, useState } from 'react';
import { Box, Stack, Inline, Text, Heading, Lozenge, Spinner, SectionMessage, Link, DynamicTable, xcss } from '@forge/react';
import { invoke } from '@forge/bridge';
import { guardX, EVENT } from './shared';

export function Guardrails({ projectKey, rep }) {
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
