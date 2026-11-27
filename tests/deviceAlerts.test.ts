import { expect, it } from 'vitest';
import { activeSentinelNotices, parseExactJson, readSentinelNotices } from '@coco/protocol';

const event = { device_id: 'synthetic-device', event_id: 'synthetic-event', rule_id: 'CONTROL_OFFLINE', summary: 'Synthetic device is offline',
  severity: 'CRITICAL', status: 'ACTIVE', first_seen_at: 10, last_seen_at: 12, resolved_at: null, occurrence_count: 1 };
const feed = (events: unknown[]) => ({ schema_version: 1, state: 'READY', generated_at: 15, retained_only: true, events });
const read = (value: unknown) => readSentinelNotices(parseExactJson(JSON.stringify(value)));

it('shows critical active facts before warnings without treating resolved or acknowledged events as current faults', () => {
  const value = read(feed([{ ...event, event_id: 'warning', severity: 'warning', last_seen_at: 14 }, { ...event, read: true },
    { ...event, event_id: 'resolved', status: 'RESOLVED', resolved_at: 14 }]));
  expect(activeSentinelNotices(value).map(item => item.event_id)).toEqual(['synthetic-event', 'warning']);
  expect(activeSentinelNotices(value)).toHaveLength(2);
  expect(read({ ...feed([]), state: 'NO_STORAGE' }).state).toBe('NO_STORAGE');
  expect(() => read({ ...feed([event]), state: 'NO_STORAGE' })).toThrow();
});

it('rejects duplicate, oversized and inexact event facts rather than manufacturing a healthy empty feed', () => {
  for (const events of [[event, event], Array(101).fill(event), [{ ...event, occurrence_count: 1.5 }],
    [{ ...event, summary: 'x'.repeat(1001) }], [{ ...event, severity: 'EXECUTION_AUTHORIZED' }]]) {
    expect(() => read(feed(events))).toThrow();
  }
});
