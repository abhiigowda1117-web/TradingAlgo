import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { IntradayStrategyId } from './intraday';

/**
 * The owner's daily rules, set on the website (Risk page) and read by the engine on every check, so a
 * change applies at once without a restart:
 * - daily goal: once today's profit reaches `profitTarget`, no new intraday trades (profits are locked in,
 *   and open intraday trades in profit get their stop moved to the entry price);
 * - daily loss stop: once today's loss reaches `lossStop`, no new intraday trades;
 * - loss streak: after `maxLossStreak` losing intraday trades in a row, no new intraday trades today;
 * - which intraday strategies are switched on.
 * 0 switches a rule off. Holdings keep their stop-losses whatever happens.
 */
export interface DailyRules {
  profitTarget: number;
  lossStop: number;
  maxLossStreak: number;
  intraday: Record<IntradayStrategyId, boolean>;
  changedBy?: string;
  changedAt?: string;
}

export const DEFAULT_DAILY_RULES: Omit<DailyRules, 'intraday'> = { profitTarget: 1000, lossStop: 1000, maxLossStreak: 2 };

export function readDailyRules(file: string | undefined, intradayDefaults: Record<IntradayStrategyId, boolean>): DailyRules {
  let saved: Partial<DailyRules> = {};
  try {
    if (file && existsSync(file)) saved = JSON.parse(readFileSync(file, 'utf8')) as Partial<DailyRules>;
  } catch {
    saved = {};
  }
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : d);
  const intraday = { ...intradayDefaults };
  for (const k of Object.keys(intraday) as IntradayStrategyId[]) if (typeof saved.intraday?.[k] === 'boolean') intraday[k] = saved.intraday[k]!;
  return {
    profitTarget: num(saved.profitTarget, DEFAULT_DAILY_RULES.profitTarget),
    lossStop: num(saved.lossStop, DEFAULT_DAILY_RULES.lossStop),
    maxLossStreak: Math.round(num(saved.maxLossStreak, DEFAULT_DAILY_RULES.maxLossStreak)),
    intraday,
    ...(saved.changedBy ? { changedBy: saved.changedBy, changedAt: saved.changedAt } : {}),
  };
}

/** Validates and saves a change from the website; throws a readable message for a bad value. */
export function writeDailyRules(file: string, current: DailyRules, change: Record<string, unknown>, by: string, now = new Date()): DailyRules {
  const next: DailyRules = { ...current, intraday: { ...current.intraday } };
  const money = (k: 'profitTarget' | 'lossStop') => {
    if (change[k] === undefined) return;
    const v = Number(change[k]);
    if (!Number.isFinite(v) || v < 0 || v > 1_000_000) throw new Error(`${k === 'profitTarget' ? 'Daily goal' : 'Daily loss stop'} must be a rupee amount from 0 (off) to 10,00,000`);
    next[k] = Math.round(v);
  };
  money('profitTarget');
  money('lossStop');
  if (change.maxLossStreak !== undefined) {
    const v = Number(change.maxLossStreak);
    if (!Number.isInteger(v) || v < 0 || v > 20) throw new Error('Losses in a row must be a whole number from 0 (off) to 20');
    next.maxLossStreak = v;
  }
  if (change.intraday !== undefined) {
    if (typeof change.intraday !== 'object' || change.intraday === null) throw new Error('intraday must list strategies with true or false');
    for (const [k, v] of Object.entries(change.intraday as Record<string, unknown>)) {
      if (!(k in next.intraday)) throw new Error(`Unknown intraday strategy "${k}"`);
      if (typeof v !== 'boolean') throw new Error(`Switch for "${k}" must be on or off`);
      next.intraday[k as IntradayStrategyId] = v;
    }
  }
  next.changedBy = by;
  next.changedAt = now.toISOString();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(next));
  renameSync(`${file}.tmp`, file);
  return next;
}

const rupees = (v: number) => `₹${Math.round(Math.abs(v)).toLocaleString('en-IN')}`;

/** Why new intraday trades must stop for today, or undefined. */
export function dailyGuard(rules: DailyRules, todayPnl: number, lossStreak: number): { reason: string; kind: 'goal' | 'loss' | 'streak' } | undefined {
  if (rules.profitTarget > 0 && todayPnl >= rules.profitTarget) return { kind: 'goal', reason: `today's goal of ${rupees(rules.profitTarget)} is reached (+${rupees(todayPnl)}): profits are locked in, no new intraday trades today` };
  if (rules.lossStop > 0 && todayPnl <= -rules.lossStop) return { kind: 'loss', reason: `today's loss stop of ${rupees(rules.lossStop)} is reached (-${rupees(todayPnl)}): no new intraday trades today` };
  if (rules.maxLossStreak > 0 && lossStreak >= rules.maxLossStreak) return { kind: 'streak', reason: `${lossStreak} losing intraday trades in a row: no new intraday trades today` };
  return undefined;
}
