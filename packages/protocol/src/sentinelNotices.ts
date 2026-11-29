import { isValidDeviceId, type SentinelNoticeFeed, type SentinelRuleNotice } from './types';

const fail = (): never => { throw new Error('Invalid Sentinel notice feed'); };
const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : fail();
const text = (value: unknown, max: number) =>
  typeof value === 'string' && value.length > 0 && Array.from(value).length <= max
    && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ud800-\udfff]/u.test(value) ? value : fail();
const stamp = (value: unknown): number => {
  const number = typeof value === 'bigint' ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) && number >= 0 && number <= 253402300799 ? number : fail();
};

export function readSentinelNotices(value: unknown): SentinelNoticeFeed {
  const feed = record(value);
  if (feed.schema_version !== 1n || !['READY', 'NO_STORAGE'].includes(feed.state as string)
    || feed.retained_only !== true || !Array.isArray(feed.events) || feed.events.length > 100
    || (feed.state === 'NO_STORAGE' && feed.events.length !== 0)) return fail();
  const ids = new Set<string>();
  return { schema_version: 1, state: feed.state as 'READY' | 'NO_STORAGE', generated_at: stamp(feed.generated_at), retained_only: true,
    events: feed.events.map(value => {
      const event = record(value);
      if (!isValidDeviceId(event.device_id) || !['ACTIVE', 'RESOLVED'].includes(event.status as string)
        || typeof event.occurrence_count !== 'bigint' || event.occurrence_count < 1n || event.occurrence_count > BigInt(Number.MAX_SAFE_INTEGER)
        || typeof event.severity !== 'string' || !['WARNING', 'CRITICAL'].includes(event.severity.toUpperCase())) return fail();
      const id = text(event.event_id, 128), key = JSON.stringify([event.device_id, id]);
      if (ids.has(key)) return fail();
      ids.add(key);
      return { device_id: event.device_id, event_id: id, rule_id: text(event.rule_id, 128), summary: text(event.summary, 1000),
        severity: event.severity.toUpperCase(), status: event.status as 'ACTIVE' | 'RESOLVED',
        first_seen_at: stamp(event.first_seen_at), last_seen_at: stamp(event.last_seen_at),
        resolved_at: event.resolved_at === null ? null : stamp(event.resolved_at), occurrence_count: Number(event.occurrence_count) };
    }) };
}

/** Active facts in this retained window, independent of account read receipts. */
export function activeSentinelNotices(feed: SentinelNoticeFeed): SentinelRuleNotice[] {
  return feed.events.filter(event => event.status === 'ACTIVE')
    .sort((a, b) => Number(b.severity.toUpperCase() === 'CRITICAL') - Number(a.severity.toUpperCase() === 'CRITICAL')
      || b.last_seen_at - a.last_seen_at || a.device_id.localeCompare(b.device_id));
}
