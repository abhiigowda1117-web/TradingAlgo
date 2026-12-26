import { tailLines } from './engineView';

/**
 * The live activity feed (Live Desk / Trading Engine pages): engine-log lines sorted into tagged events,
 * like a trading desk's log: SCAN, SIGNAL, BUY, SHORT, SELL, COVER, TARGET, STOP, RISK, WARN, ERROR, INFO.
 */

export type ActivityTag = 'SCAN' | 'SIGNAL' | 'BUY' | 'SHORT' | 'SELL' | 'COVER' | 'TARGET' | 'STOP' | 'RISK' | 'WARN' | 'ERROR' | 'INFO';

export interface ActivityEvent {
  time: string;
  tag: ActivityTag;
  text: string;
  intraday: boolean;
  /** True for events that are trades (opened or closed), for alerts. */
  trade: boolean;
}

const LINE = /^(\d{4}-\d{2}-\d{2}T[\d:.]+Z)\s+(INFO|WARN|ERROR)\s+(.*)$/;

export function classify(level: string, raw: string): { tag: ActivityTag; text: string; intraday: boolean; trade: boolean } {
  const intraday = /^Intraday\b/.test(raw);
  const text = raw.replace(/^Intraday:?\s*/, '');
  const has = (re: RegExp) => re.test(text);
  let tag: ActivityTag;
  let trade = false;
  if (has(/^SCAN\b/) || has(/^Daily check done/)) tag = 'SCAN';
  else if (has(/^SIGNAL\b/)) tag = 'SIGNAL';
  else if (has(/^(SELL|COVER)\b/) && has(/target/i)) (tag = 'TARGET'), (trade = true);
  else if (has(/^(SELL|COVER)\b/) && has(/stop/i)) (tag = 'STOP'), (trade = true);
  else if (has(/^SELL FILL\b/) && has(/target/i)) (tag = 'TARGET'), (trade = true);
  else if (has(/^SELL FILL\b/) && has(/stop/i)) (tag = 'STOP'), (trade = true);
  else if (has(/^SELL( FILL)?\b/)) (tag = 'SELL'), (trade = true);
  else if (has(/^COVER\b/)) (tag = 'COVER'), (trade = true);
  else if (has(/^BUY FILL\b/)) (tag = 'BUY'), (trade = true);
  else if (has(/^BUY\b/)) (tag = 'BUY'), (trade = intraday);
  else if (has(/^SHORT\b/)) (tag = 'SHORT'), (trade = true);
  else if (has(/^(Trail|Stop confirmed|Stop \S+ now)/) || has(/kill switch|loss limit|drawdown brake|No new (buys|entries)|market filter/i)) tag = 'RISK';
  else if (level === 'ERROR') tag = 'ERROR';
  else if (level === 'WARN') tag = 'WARN';
  else tag = 'INFO';
  return { tag, text, intraday, trade };
}

/** The latest `n` events, newest first. */
export function readActivity(engineLog: string, n = 150): ActivityEvent[] {
  const out: ActivityEvent[] = [];
  for (const line of tailLines(engineLog, n * 2)) {
    const m = LINE.exec(line);
    if (!m) continue;
    out.push({ time: m[1]!, ...classify(m[2]!, m[3]!) });
  }
  return out.reverse().slice(0, n);
}
