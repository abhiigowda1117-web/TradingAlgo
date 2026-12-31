import { loadWatchlist } from '../study/watchlist';
import { readDailyRules, writeDailyRules } from '../trading/dailyRules';
import type { ChartYahooInterval, QuoteSnapshot } from '../research/companyUpdate';
import type { Candle } from '../research/types';
import { describeQuotes, type DepthView, type PriceSourceInfo } from './services/prices';
import { LARGE_CAPS, marketMovers, marketOverview, sessionStatus, type MarketMovers, type MarketOverview } from '../research/market';
import type { ResearchReport } from '../research/research';
import type { ResearchRepo } from './db/repositories';
import type { TradingConfig } from '../config';
import type { SessionRecord } from './db/repositories';
import { FileResponse, type ApiActions, type ApiRoutes } from './app';
import { researchPdf, reportId } from '../research/pdf';
import { buildSop, parseProjectionInputs } from '../research/sop';
import { listManualOrders, queueManualOrder } from '../trading/manualOrders';
import { readActiveStrategy, writeActiveStrategy } from '../trading/activeStrategy';
import { STRATEGIES } from '../trading/strategy';
import { isStrategyName } from '../trading/strategyIds';
import { readActiveProfile, writeActiveProfile } from '../study/activeProfile';
import { isBotToken, readAlerts, sendAlert, telegram, writeAlerts, type FetchFn } from '../notify/telegram';
import { readActivity } from './services/activity';
import { isProfileId, PROFILES_INFO } from '../study/profiles';
import { existsSync, readFileSync } from 'node:fs';
import type { AutoStudyStatus } from './services/autoStudy';
import { ControlError, ControlService } from './services/control';
import { HttpError } from './app';
import { dashboardTrades, engineStatus, latestBacktest, settingsView } from './services/dashboard';
import { readKillSwitch, recentTrades, setKillSwitch, tailLines, type EngineFiles, type KillSwitchMode } from './services/engineView';
import { INTRADAY_STRATEGIES, intradaySettings, type IntradayPosition } from '../trading/intraday';
import { istParts } from '../util/time';

/** Small TTL cache that also merges concurrent loads (protects Yahoo from bursts). */
export function cached<T>(ttlMs: number, load: () => Promise<T>): () => Promise<T> {
  let value: { at: number; v: T } | undefined;
  let inflight: Promise<T> | undefined;
  return async () => {
    if (value && Date.now() - value.at < ttlMs) return value.v;
    inflight ??= load().finally(() => (inflight = undefined));
    const v = await inflight;
    value = { at: Date.now(), v };
    return v;
  };
}

export interface RouteDeps {
  files: EngineFiles;
  backtestResult: string;
  tradingConfig: TradingConfig;
  env: NodeJS.ProcessEnv;
  quotes: (tickers: string[]) => Promise<QuoteSnapshot[]>;
  /** Runs company research for a name or NSE symbol (read-only; never touches trading). */
  research?: (query: string, peers: string[]) => Promise<ResearchReport>;
  researchRepo?: ResearchRepo;
  /** Candles for the interactive chart (read-only market data). A plain array means Yahoo Finance. */
  chart?: (ticker: string, interval: ChartYahooInterval, from: Date) => Promise<Candle[] | { rows: Candle[]; provider: 'kite' | 'yahoo'; warning?: string; note?: string }>;
  /** Current Zerodha Kite problem, if Kite is switched on but failing (shown on the page). */
  priceWarning?: () => string | undefined;
  /** Website controls (engine start/stop, jobs). Absent in read-only setups. */
  control?: ControlService;
  /** Folder for manual paper orders handed to the engine (see trading/manualOrders.ts). */
  manualOrdersDir?: string;
  /** Strategy chosen on the website for the engine's new buys, and the latest Strategy Lab results. */
  activeStrategyFile?: string;
  strategyLabFile?: string;
  /** Stock-picking style (Buffett, Graham, ...) the company study uses to build the watchlist. */
  activeProfileFile?: string;
  /** Market depth for the Live Desk's order book (Zerodha Kite only). */
  depth?: (symbol: string) => Promise<DepthView>;
  /** The engine's account-value history (data/equity.jsonl), for the live equity curve. */
  equityFile?: string;
  /** Phone alert settings (Telegram bot); the token never leaves the server. */
  alertsFile?: string;
  /** The owner's daily rules (daily goal, loss stop, loss streak, intraday strategy switches). */
  dailyRulesFile?: string;
  /** For tests: replaces the network call to Telegram. */
  telegramFetch?: FetchFn;
  /** The intraday desk's state file (open intraday trades). */
  intradayStateFile?: string;
  /** Status of the automatic daily analysis, when it is switched on. */
  autoStudy?: () => AutoStudyStatus;
  now?: () => Date;
}

/** Engine controls, kill switch, manual paper orders and jobs, as seen by the Control panels. */
export function controlView(d: RouteDeps, canControl: boolean) {
  const now = d.now?.() ?? new Date();
  return {
    canControl,
    tradingMode: d.env.TRADING_MODE === 'live' ? 'live' : 'paper',
    available: Boolean(d.control),
    engine: d.control?.engineStatus() ?? null,
    autopilot: d.control?.engineWanted() ?? false,
    maxOpenPositions: d.tradingConfig.risk.maxOpenPositions,
    killSwitch: readKillSwitch(d.files.killSwitch),
    market: sessionStatus(now, d.tradingConfig.engine.holidays),
    job: d.control?.jobStatus() ?? null,
    orders: d.manualOrdersDir ? listManualOrders(d.manualOrdersDir, 20) : [],
    log: tailLines(d.files.engineLog, 80),
  };
}

const asHttp = <T>(f: () => T): T => {
  try {
    return f();
  } catch (e) {
    if (e instanceof ControlError) throw new HttpError(e.status, e.message);
    throw e;
  }
};

/**
 * State-changing website actions. Paper only: the engine is started without --live, buy and sell
 * requests are carried out by the engine under every risk rule, and only while it runs in market hours.
 */
/** Alert settings as the website may see them: never the token. */
function alertsView(file: string) {
  const t = readAlerts(file).telegram;
  return { telegram: { configured: Boolean(t?.token), connected: Boolean(t?.token && t.chatId), botName: t?.botName ?? null } };
}

export function apiActions(d: RouteDeps): ApiActions {
  const alertsFile = () => {
    if (!d.alertsFile) throw new HttpError(503, 'Phone alerts are not available on this server');
    return d.alertsFile;
  };
  const control = () => {
    if (!d.control) throw new HttpError(503, 'Controls are not available on this server');
    return d.control;
  };
  return {
    '/api/control/engine/start': (_b, s) => asHttp(() => control().startEngine(s.username)),
    '/api/control/engine/stop': (_b, s) => asHttp(() => control().stopEngine(s.username)),
    '/api/control/kill-switch': (b) => {
      const mode = b.mode;
      if (mode !== 'off' && mode !== 'halt' && mode !== 'flatten') throw new HttpError(400, 'mode must be off, halt or flatten');
      setKillSwitch(d.files.killSwitch, mode as KillSwitchMode);
      return { killSwitch: readKillSwitch(d.files.killSwitch) };
    },
    '/api/control/job': (b, s) => asHttp(() => control().runJob(String(b.job ?? ''), s.username)),
    '/api/control/strategy': (b, s) => {
      if (!d.activeStrategyFile) throw new HttpError(503, 'Strategy selection is not available on this server');
      if (d.env.TRADING_MODE === 'live') throw new HttpError(403, 'The strategy can be changed from the website in paper trading only.');
      if (!isStrategyName(b.name)) throw new HttpError(400, 'Unknown strategy');
      return writeActiveStrategy(d.activeStrategyFile, b.name, s.username, d.now?.() ?? new Date());
    },
    '/api/control/profile': (b, s) => {
      if (!d.activeProfileFile) throw new HttpError(503, 'Stock-picking styles are not available on this server');
      if (d.env.TRADING_MODE === 'live') throw new HttpError(403, 'The stock-picking style can be changed from the website in paper trading only.');
      if (!isProfileId(b.id)) throw new HttpError(400, 'Unknown stock-picking style');
      return writeActiveProfile(d.activeProfileFile, b.id, s.username, d.now?.() ?? new Date());
    },
    '/api/control/alerts/telegram': async (b) => {
      const file = alertsFile();
      const token = typeof b.token === 'string' ? b.token.trim() : '';
      if (!isBotToken(token)) throw new HttpError(400, 'That does not look like a Telegram bot token (it looks like 1234567890:AAH...). Copy it from @BotFather.');
      let me: { username?: string };
      try {
        me = (await telegram(token, 'getMe', {}, d.telegramFetch)) as { username?: string };
      } catch (e) {
        throw new HttpError(400, `Telegram did not accept the token (${(e as Error).message}).`);
      }
      writeAlerts(file, { telegram: { token, botName: me.username } });
      return alertsView(file);
    },
    '/api/control/alerts/connect': async () => {
      const file = alertsFile();
      const t = readAlerts(file).telegram;
      if (!t?.token) throw new HttpError(409, 'Save your bot token first.');
      let updates: { message?: { chat?: { id?: number; type?: string } } }[];
      try {
        updates = (await telegram(t.token, 'getUpdates', { limit: 50 }, d.telegramFetch)) as typeof updates;
      } catch (e) {
        throw new HttpError(502, (e as Error).message);
      }
      const chat = [...updates].reverse().find((u) => u.message?.chat?.type === 'private' && u.message.chat.id !== undefined)?.message?.chat;
      if (!chat) throw new HttpError(409, `Open your bot${t.botName ? ` @${t.botName}` : ''} in Telegram, press Start (or send it any message), then press Connect again.`);
      writeAlerts(file, { telegram: { ...t, chatId: String(chat.id) } });
      await sendAlert(file, '✅ AlgoTrade phone alerts are connected. You will get a message for every paper trade.', d.telegramFetch).catch(() => undefined);
      return alertsView(file);
    },
    '/api/control/alerts/test': async () => {
      const file = alertsFile();
      try {
        if (!(await sendAlert(file, '🔔 Test alert from AlgoTrade. Alerts are working.', d.telegramFetch))) throw new HttpError(409, 'Alerts are not connected yet.');
      } catch (e) {
        if (e instanceof HttpError) throw e;
        throw new HttpError(502, (e as Error).message);
      }
      return { sent: true };
    },
    '/api/control/rules': (b, s) => {
      if (!d.dailyRulesFile) throw new HttpError(503, 'Daily rules are not available on this server');
      const current = readDailyRules(d.dailyRulesFile, intradaySettings(d.tradingConfig.intraday).strategies);
      try {
        return writeDailyRules(d.dailyRulesFile, current, b, s.username);
      } catch (e) {
        throw new HttpError(400, (e as Error).message);
      }
    },
    '/api/control/alerts/off': () => {
      writeAlerts(alertsFile(), {});
      return alertsView(alertsFile());
    },
    '/api/control/order': (b, s) => {
      if (!d.manualOrdersDir) throw new HttpError(503, 'Paper orders are not available on this server');
      if (d.env.TRADING_MODE === 'live') throw new HttpError(403, 'Orders from the website work in paper trading only.');
      const kind = b.kind;
      if (kind !== 'buy' && kind !== 'sell') throw new HttpError(400, 'kind must be buy or sell');
      const symbol = typeof b.symbol === 'string' ? b.symbol : '';
      const maxQty = b.maxQty === undefined || b.maxQty === null || b.maxQty === '' ? undefined : Number(b.maxQty);
      const market = sessionStatus(d.now?.() ?? new Date(), d.tradingConfig.engine.holidays);
      if (!market.open) throw new HttpError(409, `The market is closed (${market.label}). Paper orders can be placed 09:15–15:30 IST on trading days.`);
      if (!d.control?.engineStatus().running) throw new HttpError(409, 'Start the engine first: it carries out the order with all the risk rules.');
      try {
        return queueManualOrder(d.manualOrdersDir, { kind, symbol, maxQty, requestedBy: s.username });
      } catch (e) {
        throw new HttpError(400, (e as Error).message);
      }
    },
  };
}

const COMPANY_QUERY = /^[A-Za-z0-9&.\- ]{1,60}$/;
const PEER_SYMBOL = /^[A-Z0-9&-]{1,20}$/;

/**
 * Chart intervals and the ranges each allows. Yahoo limits intraday history: 1-minute candles for about
 * 7 days, 5/15/30-minute for 60 days, hourly for 2 years.
 */
const CHART_INTERVALS: Record<string, { yahoo: ChartYahooInterval; intraday: boolean; ranges: string[] }> = {
  '1m': { yahoo: '1m', intraday: true, ranges: ['1D', '5D'] },
  '5m': { yahoo: '5m', intraday: true, ranges: ['1D', '5D', '1M'] },
  '15m': { yahoo: '15m', intraday: true, ranges: ['1D', '5D', '1M'] },
  '30m': { yahoo: '30m', intraday: true, ranges: ['5D', '1M'] },
  '1h': { yahoo: '60m', intraday: true, ranges: ['1M', '3M', '6M', '1Y'] },
  '1d': { yahoo: '1d', intraday: false, ranges: ['1M', '3M', '6M', '1Y', '3Y', '5Y', 'MAX'] },
  '1w': { yahoo: '1wk', intraday: false, ranges: ['1Y', '3Y', '5Y', 'MAX'] },
  '1mo': { yahoo: '1mo', intraday: false, ranges: ['5Y', 'MAX'] },
};
const RANGE_DAYS: Record<string, number> = { '1D': 6, '5D': 7, '1M': 31, '3M': 92, '6M': 183, '1Y': 366, '3Y': 1096, '5Y': 1827, MAX: 10958 };
const IST_SECONDS = 19_800;

export interface ChartCandle {
  /** Intraday: Unix seconds shifted to IST (so the chart's axis reads IST). Daily and longer: YYYY-MM-DD. */
  time: number | string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/** Converts provider candles to chart candles: IST times, ascending, one candle per time; '1D' keeps the latest session. */
export function toChartCandles(rows: Candle[], intraday: boolean, range: string): ChartCandle[] {
  const byTime = new Map<number | string, ChartCandle>();
  for (const r of rows) {
    const time = intraday ? Math.floor(r.time.getTime() / 1000) + IST_SECONDS : new Date(r.time.getTime() + IST_SECONDS * 1000).toISOString().slice(0, 10);
    byTime.set(time, { time, open: r.open, high: r.high, low: r.low, close: r.close, volume: r.volume }); // later rows win
  }
  let out = [...byTime.values()].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  if (range === '1D' && intraday && out.length) {
    const lastDay = Math.floor((out.at(-1)!.time as number) / 86_400);
    out = out.filter((c) => Math.floor((c.time as number) / 86_400) === lastDay);
  }
  return out;
}

/** Phase 1 API: read-only views of the engine, market, watchlist, trades, backtest and settings. */
/** The step-by-step report and its PDF reuse the report on screen (up to 6 hours) so they match it. */
const SOP_CACHE_MS = 6 * 3_600_000;

export function apiRoutes(d: RouteDeps): ApiRoutes {
  const now = d.now ?? (() => new Date());
  const mode = d.env.TRADING_MODE === 'live' ? 'live' : 'paper';
  const aliveWithinSeconds = Math.max(120, d.tradingConfig.engine.pollSeconds * 4);
  const watchlist = () => loadWatchlist(d.files.watchlist)?.entries.map((e) => e.symbol) ?? [];
  // Each view records which provider priced its rows, so the page can say where the numbers came from.
  const sourced = async <T>(build: (quotes: RouteDeps['quotes']) => Promise<T>) => {
    const seen: QuoteSnapshot[] = [];
    const out = await build(async (t) => {
      const r = await d.quotes(t);
      seen.push(...r);
      return r;
    });
    return { out, source: describeQuotes(seen, d.priceWarning?.()) };
  };
  const market = cached<MarketOverview & { source: PriceSourceInfo }>(60_000, async () => {
    const { out, source } = await sourced((quotes) => marketOverview({ quotes }, { watchlist: watchlist(), holidays: d.tradingConfig.engine.holidays, now: now() }));
    return { ...out, source, dataNote: `${source.label} Items with no price show Not Available.` };
  });
  const movers = cached<MarketMovers & { source: PriceSourceInfo }>(60_000, async () => {
    const { out, source } = await sourced((quotes) => marketMovers({ quotes }, { symbols: LARGE_CAPS, holidays: d.tradingConfig.engine.holidays, now: now() }));
    return { ...out, source, dataNote: `Scans ${out.scanned} large NSE companies (close to the NIFTY 50 list). ${source.label}` };
  });
  const paperCapital = Number(d.env.PAPER_CAPITAL ?? 500_000);
  const researchCache = new Map<string, { at: number; report: ResearchReport }>();
  const chartCache = new Map<string, { at: number; p: Promise<{ candles: ChartCandle[]; provider: 'kite' | 'yahoo'; warning?: string; note?: string }> }>();
  const researchInflight = new Map<string, Promise<ResearchReport>>();
  const status = () => engineStatus(d.files, { now: now(), aliveWithinSeconds, mode, quotes: d.quotes, initialCash: Number.isFinite(paperCapital) && paperCapital > 0 ? paperCapital : undefined });

  return {
    '/api/control': (_q, s) => controlView(d, s.canControl !== false),
    '/api/depth': async (q) => {
      const symbol = (q.get('symbol') ?? '').trim().toUpperCase();
      if (!PEER_SYMBOL.test(symbol)) throw new HttpError(400, 'symbol must be an NSE symbol such as INFY');
      if (!d.depth) return { available: false, symbol, reason: 'The order book is not available on this server.' };
      return d.depth(symbol);
    },
    '/api/equity': () => {
      const capital = Number(d.env.PAPER_CAPITAL);
      const start = Number.isFinite(capital) && capital > 0 ? capital : d.tradingConfig.backtest.initialCapital;
      const points = (d.equityFile ? recentTrades(d.equityFile, 5000).reverse() : [])
        .filter((p) => typeof p.time === 'string' && typeof p.equity === 'number' && Number.isFinite(p.equity))
        .map((p) => ({ time: String(p.time), equity: Number(p.equity) }));
      const trades = dashboardTrades(d.files, 500)
        .filter((t) => t.price !== null)
        .reverse()
        .map((t) => ({ time: t.time, symbol: t.symbol, side: t.side, qty: t.qty, price: t.price, pnl: t.pnl, strategy: t.strategy, strategyName: t.strategyName, intraday: t.intraday }));
      return { start, points, trades };
    },
    '/api/alerts': () => (d.alertsFile ? alertsView(d.alertsFile) : { telegram: { configured: false, connected: false, botName: null } }),
    '/api/activity': () => readActivity(d.files.engineLog, 150),
    '/api/rules': () => readDailyRules(d.dailyRulesFile, intradaySettings(d.tradingConfig.intraday).strategies),
    '/api/intraday': async () => {
      const cfg = intradaySettings(d.tradingConfig.intraday);
      const today = istParts(now()).date;
      let state: { day?: string; trades?: number; positions?: Record<string, IntradayPosition>; lossStreak?: number; stoppedFor?: string } | null = null;
      if (d.intradayStateFile && existsSync(d.intradayStateFile)) {
        try {
          state = JSON.parse(readFileSync(d.intradayStateFile, 'utf8'));
        } catch {
          state = null;
        }
      }
      const open = Object.values(state?.positions ?? {});
      const last: Record<string, number> = {};
      if (open.length) {
        try {
          for (const q of await d.quotes([...new Set(open.map((p) => `${p.symbol}.NS`))])) if (q.price) last[q.ticker.replace(/\.NS$/, '')] = q.price;
        } catch {
          /* prices unavailable: show the trades without live P&L */
        }
      }
      const closed = recentTrades(d.files.trades, 500).filter((t) => t.intraday === true && typeof t.time === 'string' && istParts(new Date(t.time)).date === today && typeof t.pnl === 'number');
      return {
        enabled: cfg.enabled && d.env.TRADING_MODE !== 'live',
        settings: { allocationPct: cfg.allocationPct, riskPerTrade: cfg.riskPerTrade, maxPositionPct: cfg.maxPositionPct, maxTradesPerDay: cfg.maxTradesPerDay, lastEntry: cfg.lastEntry, squareOff: cfg.squareOff },
        strategies: INTRADAY_STRATEGIES.map((x) => ({ ...x, on: readDailyRules(d.dailyRulesFile, cfg.strategies).intraday[x.id] })),
        positions: open.map((p) => {
          const px = last[p.symbol] ?? null;
          return { ...p, last: px, pnl: px === null ? null : (p.side === 'long' ? px - p.entry : p.entry - px) * p.qty };
        }),
        tradesToday: state?.day === today ? state.trades ?? 0 : 0,
        lossStreak: state?.day === today ? state.lossStreak ?? 0 : 0,
        stoppedFor: state?.day === today ? state.stoppedFor ?? null : null,
        closedToday: closed.map((t) => ({ time: String(t.time), symbol: String(t.symbol), side: String(t.side), qty: Number(t.qty), price: Number(t.price), pnl: Number(t.pnl), reason: String(t.reason ?? ''), strategy: String(t.strategy ?? '') })),
        realizedToday: closed.reduce((a, t) => a + Number(t.pnl), 0),
      };
    },
    '/api/strategies': (_q, s) => {
      let lab: unknown = null;
      if (d.strategyLabFile && existsSync(d.strategyLabFile)) {
        try {
          lab = JSON.parse(readFileSync(d.strategyLabFile, 'utf8'));
        } catch {
          lab = null;
        }
      }
      return {
        strategies: STRATEGIES,
        active: readActiveStrategy(d.activeStrategyFile, d.tradingConfig.strategy.name),
        lab,
        canControl: s.canControl !== false,
        tradingMode: d.env.TRADING_MODE === 'live' ? 'live' : 'paper',
      };
    },
    '/api/profiles': (_q, s) => ({
      profiles: PROFILES_INFO,
      active: readActiveProfile(d.activeProfileFile),
      canControl: s.canControl !== false,
      tradingMode: d.env.TRADING_MODE === 'live' ? 'live' : 'paper',
    }),
    '/api/engine/status': status,
    '/api/dashboard/summary': async () => {
      const engine = await status();
      return { engine, trades: dashboardTrades(d.files, 8), backtest: latestBacktest(d.backtestResult), watchlistCount: watchlist().length };
    },
    '/api/market/overview': async () => {
      try {
        return await market();
      } catch (e) {
        // A data-provider outage is not a server bug: say which source failed (502), not "internal error".
        throw new HttpError(502, `Market data unavailable from Yahoo Finance (${(e as Error).message}). Try again in a few minutes.`);
      }
    },
    '/api/market/movers': async () => {
      try {
        return await movers();
      } catch (e) {
        throw new HttpError(502, `Market data unavailable from Yahoo Finance (${(e as Error).message}). Try again in a few minutes.`);
      }
    },
    '/api/quote': async (q) => {
      const symbol = (q.get('symbol') ?? '').trim().toUpperCase();
      if (!PEER_SYMBOL.test(symbol)) throw new HttpError(400, 'symbol must be an NSE symbol, e.g. RELIANCE');
      let rows: QuoteSnapshot[];
      try {
        rows = await d.quotes([`${symbol}.NS`]);
      } catch (e) {
        throw new HttpError(502, `Price unavailable from Yahoo Finance (${(e as Error).message}). Trying again shortly.`);
      }
      const row = rows.find((r) => r.ticker === `${symbol}.NS`);
      if (!row || row.price === null) throw new HttpError(404, `No price available for ${symbol} right now`);
      const source = describeQuotes([row], d.priceWarning?.());
      return { symbol, ...row, session: sessionStatus(now(), d.tradingConfig.engine.holidays), fetchedAt: now().toISOString(), source, dataNote: source.label };
    },
    '/api/chart': async (q) => {
      if (!d.chart) throw new HttpError(503, 'Charts are not configured on this server');
      const symbol = (q.get('symbol') ?? '').trim().toUpperCase();
      if (!PEER_SYMBOL.test(symbol)) throw new HttpError(400, 'symbol must be an NSE symbol, e.g. RELIANCE');
      const interval = q.get('interval') ?? '1d';
      const spec = CHART_INTERVALS[interval];
      if (!spec) throw new HttpError(400, `interval must be one of ${Object.keys(CHART_INTERVALS).join(', ')}`);
      const range = (q.get('range') ?? spec.ranges[Math.min(1, spec.ranges.length - 1)]!).toUpperCase();
      if (!spec.ranges.includes(range)) throw new HttpError(400, `Range ${range} is not available for ${interval} candles; choose ${spec.ranges.join(', ')}`);
      const key = `${symbol}|${interval}|${range}`;
      const ttl = spec.intraday ? 30_000 : 600_000;
      let hit = chartCache.get(key);
      if (!hit || Date.now() - hit.at > ttl) {
        const from = new Date(now().getTime() - RANGE_DAYS[range]! * 86_400_000);
        hit = {
          at: Date.now(),
          p: d.chart(`${symbol}.NS`, spec.yahoo, from).then((res) => {
            const r = Array.isArray(res) ? { rows: res, provider: 'yahoo' as const } : res;
            return { candles: toChartCandles(r.rows, spec.intraday, range), provider: r.provider, warning: 'warning' in r ? r.warning : undefined, note: 'note' in r ? r.note : undefined };
          }),
        };
        chartCache.set(key, hit);
        if (chartCache.size > 300) chartCache.delete(chartCache.keys().next().value!);
      }
      let result: Awaited<typeof hit.p>;
      try {
        result = await hit.p;
      } catch (e) {
        chartCache.delete(key); // do not cache failures
        throw new HttpError(502, `Chart data unavailable from Yahoo Finance (${(e as Error).message}). Try again shortly.`);
      }
      const { candles, provider, warning, note } = result;
      if (!candles.length) throw new HttpError(404, `No ${interval} price data for ${symbol} in this range`);
      return {
        symbol, interval, range, intraday: spec.intraday, ranges: spec.ranges, candles,
        session: sessionStatus(now(), d.tradingConfig.engine.holidays), fetchedAt: now().toISOString(),
        source: provider === 'kite'
          ? { provider, live: true, label: 'Zerodha Kite: exchange candles as provided by Kite.' }
          : { provider, live: false, label: 'Yahoo Finance, delayed by about 15 minutes; not real-time.', ...(warning ? { warning: `${warning}. Showing Yahoo Finance (delayed) instead.` } : {}) },
        dataNote: provider === 'kite'
          ? `Candles from Zerodha Kite, as provided by Kite. Times are IST.${note ? ` ${note}` : ''}`
          : 'Candles from Yahoo Finance, delayed by about 15 minutes; not real-time. Times are IST.',
      };
    },
    '/api/watchlist': () => {
      const wl = loadWatchlist(d.files.watchlist);
      return { ...(wl ?? { generatedAt: null, entries: [], rejected: [] }), autoStudy: d.autoStudy?.() ?? null };
    },
    '/api/trades': (q) => {
      const n = Number(q.get('limit') ?? 50);
      if (!Number.isInteger(n) || n < 1 || n > 500) throw new HttpError(400, 'limit must be 1 to 500');
      return dashboardTrades(d.files, n);
    },
    '/api/backtest/latest': () => latestBacktest(d.backtestResult) ?? { none: true, hint: 'Run: npm run portfolio -- --json data/backtests/latest.json' },
    '/api/settings': () => settingsView(d.tradingConfig, d.env),
    '/api/research': (q, session) => researchReport(q, session),
    '/api/research/sop': async (q, session) => {
      const inputs = projectionInputs(q);
      return buildSop((await researchReport(q, session, SOP_CACHE_MS)) as ResearchReport, inputs);
    },
    '/api/research/pdf': async (q, session) => {
      const inputs = projectionInputs(q);
      const report = (await researchReport(q, session, SOP_CACHE_MS)) as ResearchReport;
      const pdf = await researchPdf(report, session.username, inputs);
      return new FileResponse(pdf, 'application/pdf', `${reportId(report)}.pdf`);
    },
    '/api/research/recent': async (_q, session) => (d.researchRepo ? d.researchRepo.recent(session.userId) : []),
  };

  function projectionInputs(q: URLSearchParams) {
    try {
      return parseProjectionInputs(q);
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
  }

  async function researchReport(q: URLSearchParams, session: SessionRecord, maxAgeMs = 15 * 60_000): Promise<unknown> {
      if (!d.research) throw new HttpError(503, 'Research is not configured on this server');
      const query = (q.get('q') ?? '').trim();
      const peers = (q.get('peers') ?? '').split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);
      if (!COMPANY_QUERY.test(query)) throw new HttpError(400, 'Enter a company name or NSE symbol (letters, digits, spaces, & . -)');
      if (peers.length > 6 || peers.some((p) => !PEER_SYMBOL.test(p))) throw new HttpError(400, 'Peers must be up to 6 NSE symbols, comma separated');
      const key = `${query.toUpperCase()}|${peers.join(',')}`;
      const hit = researchCache.get(key);
      if (q.get('refresh') !== '1' && hit && Date.now() - hit.at < maxAgeMs) return { ...hit.report, cached: true };
      let p = researchInflight.get(key);
      if (!p) {
        p = d.research(query, peers).finally(() => researchInflight.delete(key));
        researchInflight.set(key, p);
      }
      let report: ResearchReport;
      try {
        report = await p;
      } catch (e) {
        const msg = (e as Error).message;
        // "Not found" style problems are the user's input; everything else is a data-source outage.
        throw new HttpError(/no (data|nse|price)|not a valid|not found|check the/i.test(msg) ? 404 : 502, msg);
      }
      researchCache.set(key, { at: Date.now(), report });
      if (researchCache.size > 100) researchCache.delete(researchCache.keys().next().value!);
      await d.researchRepo?.save(session.userId, report.symbol, report.generatedAt, report).catch(() => undefined);
      return report;
  }
}
