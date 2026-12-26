import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Phone alerts through the owner's own Telegram bot (free). The bot token and chat id are kept in
 * data/alerts.json (never in source code, never sent to the browser) and set up from the website's
 * Settings page. The engine reads the file on every alert, so changes apply without a restart.
 */

export interface AlertsConfig {
  telegram?: { token: string; chatId?: string; botName?: string };
}

export type FetchFn = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const TOKEN = /^\d{5,12}:[A-Za-z0-9_-]{30,50}$/;
export const isBotToken = (t: unknown): t is string => typeof t === 'string' && TOKEN.test(t.trim());

export function readAlerts(file: string): AlertsConfig {
  try {
    if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')) as AlertsConfig;
  } catch {
    /* unreadable: no alerts */
  }
  return {};
}

export function writeAlerts(file: string, cfg: AlertsConfig) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(cfg), { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}

/** Calls a Telegram Bot API method; throws with Telegram's own description on failure (never the token). */
export async function telegram(token: string, method: string, body: Record<string, unknown> = {}, fetchFn: FetchFn = fetch as unknown as FetchFn): Promise<unknown> {
  const res = await fetchFn(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: unknown; description?: string };
  if (!res.ok || !data.ok) throw new Error(data.description ? `Telegram: ${data.description}` : `Telegram HTTP ${res.status}`);
  return data.result;
}

/** Sends a message if alerts are set up; returns whether it was sent. */
export async function sendAlert(file: string, text: string, fetchFn?: FetchFn): Promise<boolean> {
  const t = readAlerts(file).telegram;
  if (!t?.token || !t.chatId) return false;
  await telegram(t.token, 'sendMessage', { chat_id: t.chatId, text, disable_web_page_preview: true }, fetchFn);
  return true;
}

const rupees = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : '');

/** One trade from the trade log, as a short phone message. */
export function tradeAlertText(t: Record<string, unknown>, strategyName?: string): string {
  const side = String(t.side ?? '');
  const icon = side === 'BUY' ? '🟢' : side === 'SHORT' ? '🔴' : typeof t.pnl === 'number' && t.pnl >= 0 ? '✅' : '⛔';
  const kind = t.intraday ? 'Intraday ' : '';
  const qty = typeof t.qty === 'number' ? ` ${t.qty}` : '';
  const head = `${icon} ${kind}${side} ${String(t.symbol ?? '')}${qty} @ ${rupees(t.price)}`;
  const parts = [head];
  if (typeof t.pnl === 'number') parts.push(`P&L ${t.pnl >= 0 ? '+' : ''}${rupees(t.pnl)}`);
  if (side === 'BUY' || side === 'SHORT') {
    const s = [typeof t.stop === 'number' ? `stop ${rupees(t.stop)}` : '', typeof t.target === 'number' ? `target ${rupees(t.target)}` : ''].filter(Boolean).join(' · ');
    if (s) parts.push(s);
  }
  if (strategyName) parts.push(strategyName);
  if (typeof t.reason === 'string' && t.reason) parts.push(t.reason.length > 120 ? `${t.reason.slice(0, 117)}…` : t.reason);
  return `${parts.join('\n')}\n(paper trading)`;
}

/** Fire-and-forget alerts for the engine; a failure is reported at most once every 10 minutes. */
export function alertSender(file: string, warn: (m: string) => void, fetchFn?: FetchFn) {
  let lastWarn = 0;
  return (text: string) => {
    sendAlert(file, text, fetchFn).catch((e) => {
      if (Date.now() - lastWarn > 10 * 60_000) {
        lastWarn = Date.now();
        warn(`Phone alert not sent: ${(e as Error).message}`);
      }
    });
  };
}
