import rrulePkg from 'rrule';
const { RRule } = rrulePkg;

/**
 * RRULE-lite: a standard RFC5545 RRULE string limited to FREQ=DAILY|WEEKLY|MONTHLY|YEARLY
 * (e.g. "FREQ=MONTHLY;BYMONTHDAY=5", "FREQ=WEEKLY;BYDAY=MO,TH;INTERVAL=2", "FREQ=YEARLY;COUNT=10").
 * Times are computed in UTC from the series start.
 */
const ALLOWED = new Set(['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']);

export function parseRule(rule: string, dtstart: Date) {
  const text = rule.replace(/^RRULE:/i, '').trim();
  const freq = /(?:^|;)FREQ=([A-Z]+)/i.exec(text)?.[1]?.toUpperCase();
  if (!freq || !ALLOWED.has(freq)) throw new Error('rrule: FREQ must be DAILY, WEEKLY, MONTHLY or YEARLY');
  if (/DTSTART/i.test(text)) throw new Error('rrule: do not include DTSTART');
  try {
    return new RRule({ ...RRule.parseString(text), dtstart });
  } catch (e) {
    throw new Error(`rrule: invalid (${(e as Error).message})`);
  }
}

export function validateRule(rule: string, dtstart: Date): void { parseRule(rule, dtstart); }

/** First occurrence strictly after `after`, or null when the series is finished. */
export function nextOccurrence(rule: string, dtstart: Date, after: Date): Date | null {
  return parseRule(rule, dtstart).after(after, false);
}
