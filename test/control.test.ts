import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { DataType, newDb } from 'pg-mem';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app';
import { hashPassword } from '../src/server/auth/password';
import { migrate } from '../src/server/db/migrate';
import { SessionRepo, SystemLogRepo, UserRepo } from '../src/server/db/repositories';
import { apiActions, apiRoutes, type RouteDeps } from '../src/server/routes';
import { ControlService, type SpawnFn } from '../src/server/services/control';
import { pendingManualOrders } from '../src/trading/manualOrders';
import { ROOT } from '../src/config';
import { tradingCfg } from './helpers';

const PASSWORD = 'correct horse battery';
/** A stand-in for api.telegram.org: records calls; `tgUpdates` is what getUpdates returns. */
const tgCalls: { method: string; body: Record<string, unknown> }[] = [];
let tgUpdates: unknown[] = [];
async function fakeTelegram(url: string, init?: { body?: string }) {
  const method = url.split('/').pop()!;
  const token = url.split('/bot')[1]!.split('/')[0]!;
  const body = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
  tgCalls.push({ method, body });
  const reply = (result: unknown, ok = true, status = 200) => ({ ok: ok && status === 200, status, json: async () => (ok ? { ok: true, result } : { ok: false, description: 'Unauthorized' }) });
  if (!token.startsWith('123456789:')) return reply(null, false, 401);
  if (method === 'getMe') return reply({ username: 'AbhiAlgoBot' });
  if (method === 'getUpdates') return reply(tgUpdates);
  return reply({ message_id: 1 });
}
const OPEN = new Date('2026-11-06T05:00:00Z'); // Fri 10:30 IST
const CLOSED = new Date('2026-11-07T05:00:00Z'); // Saturday

/** A child process stand-in: the test decides what it prints and when it exits. */
class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  exitCode: number | null = null;
  killed = false;
  kill() {
    this.killed = true;
    this.finish(null);
    return true;
  }
  print(line: string) {
    this.stdout.write(`${line}\n`);
  }
  finish(code: number | null) {
    this.exitCode = code ?? 1;
    this.emit('close', code);
  }
}

let close: (() => void) | undefined;
afterEach(() => close?.());

async function setup(opts: { mode?: 'paper' | 'live'; now?: Date } = {}) {
  const mem = newDb();
  mem.public.registerOperator({ operator: '~', left: DataType.text, right: DataType.text, returns: DataType.bool, implementation: (a: string, b: string) => new RegExp(b).test(a) });
  const { Pool } = mem.adapters.createPg();
  const pool = new Pool();
  await migrate(pool, 'db/migrations');
  const users = new UserRepo(pool);
  await users.upsertOwner('owner', await hashPassword(PASSWORD));
  await users.upsertOwner('friend', await hashPassword(PASSWORD), false);

  const dir = mkdtempSync(join(tmpdir(), 'ctl-'));
  const files = {
    state: join(dir, 'state.json'), paperAccount: join(dir, 'paper.json'), trades: join(dir, 'trades.jsonl'), engineLog: join(dir, 'engine.log'),
    heartbeat: join(dir, 'hb.json'), killSwitch: join(dir, 'STOP'), watchlist: join(dir, 'wl.json'),
  };
  const spawned: { args: string[]; env: NodeJS.ProcessEnv | undefined; child: FakeChild }[] = [];
  const spawn: SpawnFn = (_cmd, args, o) => {
    const child = new FakeChild();
    spawned.push({ args, env: o.env, child });
    return child as never;
  };
  const lock = join(dir, 'engine.lock');
  const control = new ControlService({ root: ROOT, engineLock: lock, engineStopRequest: join(dir, 'stop-request'), jobsLog: join(dir, 'jobs') }, { tradingMode: opts.mode ?? 'paper', spawn, stopTimeoutMs: 50 });
  const deps: RouteDeps = {
    files, backtestResult: join(dir, 'bt.json'), tradingConfig: tradingCfg, env: { TRADING_MODE: opts.mode ?? 'paper' }, quotes: async () => [],
    control, manualOrdersDir: join(dir, 'orders'), activeStrategyFile: join(dir, 'active.json'), strategyLabFile: join(dir, 'lab.json'), activeProfileFile: join(dir, 'profile.json'), intradayStateFile: join(dir, 'intraday.json'), dailyRulesFile: join(dir, 'daily-rules.json'), alertsFile: join(dir, 'alerts.json'), telegramFetch: (u: string, i?: { body?: string }) => fakeTelegram(u, i), now: () => opts.now ?? OPEN,
  };
  const app = createApp({
    db: pool, users, sessions: new SessionRepo(pool, 3_600_000), logs: new SystemLogRepo(pool), allowedOrigins: ['http://localhost:5173'], cookieSecure: false, trustProxy: false,
    sessionTtlMs: 3_600_000, tradingMode: opts.mode ?? 'paper', version: 't', routes: apiRoutes(deps), actions: apiActions(deps),
  });
  await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
  close = () => app.close();
  const base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  const signIn = async (username: string) => {
    const res = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: PASSWORD }) });
    const { csrfToken } = (await res.json()) as { csrfToken: string };
    const cookie = res.headers.get('set-cookie')!.split(';')[0]!;
    const post = (path: string, body: unknown, csrf = true) =>
      fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie, ...(csrf ? { 'X-CSRF-Token': csrfToken } : {}) }, body: JSON.stringify(body) });
    const get = (path: string) => fetch(`${base}${path}`, { headers: { Cookie: cookie } });
    return { post, get };
  };
  /** Pretends an engine holds the lock (this test process is alive, so the lock counts as live). */
  const engineRunning = () => writeFileSync(lock, JSON.stringify({ pid: process.pid, startedAt: OPEN.toISOString(), startedBy: 'terminal', mode: 'paper' }));
  return { base, signIn, spawned, files, deps, engineRunning, pool, dir };
}

describe('website controls: who may use them', () => {
  it('requires sign-in and a CSRF token, and refuses view-only accounts', async () => {
    const s = await setup();
    expect((await fetch(`${s.base}/api/control/kill-switch`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"mode":"halt"}' })).status).toBe(401);
    const owner = await s.signIn('owner');
    expect((await owner.post('/api/control/kill-switch', { mode: 'halt' }, false)).status).toBe(403);
    const friend = await s.signIn('friend');
    const r = await friend.post('/api/control/kill-switch', { mode: 'halt' });
    expect(r.status).toBe(403);
    expect((await r.json()).error).toMatch(/view-only/);
    expect(existsSync(s.files.killSwitch)).toBe(false);
    expect(((await (await friend.get('/api/auth/me')).json()) as { user: { canControl: boolean } }).user.canControl).toBe(false);
    expect(((await (await friend.get('/api/control')).json()) as { canControl: boolean }).canControl).toBe(false);
    expect(((await (await owner.get('/api/auth/me')).json()) as { user: { canControl: boolean } }).user.canControl).toBe(true);
  });

  it('records each action with the username in the system log', async () => {
    const s = await setup();
    const owner = await s.signIn('owner');
    await owner.post('/api/control/kill-switch', { mode: 'halt' });
    const logs = (await s.pool.query(`SELECT message FROM system_logs WHERE source = 'control'`)).rows.map((r: { message: string }) => r.message);
    expect(logs).toContain('/api/control/kill-switch by owner');
  });
});

describe('website controls: kill switch', () => {
  it('pauses new buys, sets sell-everything, and resumes', async () => {
    const s = await setup();
    const owner = await s.signIn('owner');
    expect(await (await owner.post('/api/control/kill-switch', { mode: 'halt' })).json()).toEqual({ killSwitch: 'halt' });
    expect(readFileSync(s.files.killSwitch, 'utf8').trim()).toBe('HALT');
    expect(await (await owner.post('/api/control/kill-switch', { mode: 'flatten' })).json()).toEqual({ killSwitch: 'flatten' });
    expect(await (await owner.post('/api/control/kill-switch', { mode: 'off' })).json()).toEqual({ killSwitch: 'off' });
    expect(existsSync(s.files.killSwitch)).toBe(false);
    expect((await owner.post('/api/control/kill-switch', { mode: 'boom' })).status).toBe(400);
  });
});

describe('website controls: paper orders', () => {
  it('queues a buy for the running engine during market hours', async () => {
    const s = await setup();
    s.engineRunning();
    const owner = await s.signIn('owner');
    const r = await owner.post('/api/control/order', { kind: 'buy', symbol: 'tcs', maxQty: 5 });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ kind: 'buy', symbol: 'TCS', maxQty: 5, status: 'queued', requestedBy: 'owner' });
    expect(pendingManualOrders(s.deps.manualOrdersDir!)).toHaveLength(1);
    const view = (await (await owner.get('/api/control')).json()) as { orders: { symbol: string }[]; engine: { running: boolean } };
    expect(view.orders.map((o) => o.symbol)).toEqual(['TCS']);
    expect(view.engine.running).toBe(true);
  });

  it('refuses orders when the market is closed, the engine is stopped, the input is bad, or mode is live', async () => {
    const closed = await setup({ now: CLOSED });
    closed.engineRunning();
    let r = await (await closed.signIn('owner')).post('/api/control/order', { kind: 'buy', symbol: 'TCS' });
    expect(r.status).toBe(409);
    expect((await r.json()).error).toMatch(/market is closed/);
    close?.();

    const stopped = await setup();
    const o = await stopped.signIn('owner');
    r = await o.post('/api/control/order', { kind: 'buy', symbol: 'TCS' });
    expect(r.status).toBe(409);
    expect((await r.json()).error).toMatch(/Start the engine first/);
    stopped.engineRunning();
    expect((await o.post('/api/control/order', { kind: 'buy', symbol: '../x' })).status).toBe(400);
    expect((await o.post('/api/control/order', { kind: 'short', symbol: 'TCS' })).status).toBe(400);
    expect((await o.post('/api/control/order', { kind: 'buy', symbol: 'TCS', maxQty: -3 })).status).toBe(400);
    expect(pendingManualOrders(stopped.deps.manualOrdersDir!)).toHaveLength(0);
    close?.();

    const live = await setup({ mode: 'live' });
    live.engineRunning();
    r = await (await live.signIn('owner')).post('/api/control/order', { kind: 'buy', symbol: 'TCS' });
    expect(r.status).toBe(403);
    expect((await r.json()).error).toMatch(/paper trading only/);
  });
});

describe('website controls: engine start and stop', () => {
  it('starts the paper engine as a separate program, never with --live', async () => {
    const s = await setup();
    const owner = await s.signIn('owner');
    expect((await owner.post('/api/control/engine/start', {})).status).toBe(200);
    expect(s.spawned).toHaveLength(1);
    expect(s.spawned[0]!.args.at(-1)).toBe('src/cli/trade.ts');
    expect(s.spawned[0]!.args).not.toContain('--live');
    expect(s.spawned[0]!.env?.ALGOTRADE_STARTED_BY).toBe('website (owner)');
    // A second start while the first is still starting is refused.
    expect((await owner.post('/api/control/engine/start', {})).status).toBe(409);
  });

  it('refuses to start in live mode or when an engine already runs; stop asks the engine to stop', async () => {
    const live = await setup({ mode: 'live' });
    let r = await (await live.signIn('owner')).post('/api/control/engine/start', {});
    expect(r.status).toBe(403);
    expect(live.spawned).toHaveLength(0);
    close?.();

    const s = await setup();
    const owner = await s.signIn('owner');
    expect((await owner.post('/api/control/engine/stop', {})).status).toBe(409); // nothing to stop
    s.engineRunning();
    r = await owner.post('/api/control/engine/start', {});
    expect(r.status).toBe(409);
    expect((await r.json()).error).toMatch(/already running \(started from a terminal\)/);
    r = await owner.post('/api/control/engine/stop', {});
    expect(r.status).toBe(200);
    expect(((await r.json()) as { stopRequested: boolean }).stopRequested).toBe(true);
    expect(existsSync(join(s.dir, 'stop-request'))).toBe(true);
  });

  it('shows why an engine started from the website exited', async () => {
    const s = await setup();
    const owner = await s.signIn('owner');
    await owner.post('/api/control/engine/start', {});
    const c = s.spawned[0]!.child;
    c.print('Invalid config/trading.json: risk.maxOpenPositions must be positive');
    await new Promise((r) => setTimeout(r, 20));
    c.finish(1);
    const view = (await (await owner.get('/api/control')).json()) as { engine: { running: boolean; lastExit: { code: number; lines: string[] } } };
    expect(view.engine.running).toBe(false);
    expect(view.engine.lastExit).toMatchObject({ code: 1, lines: ['Invalid config/trading.json: risk.maxOpenPositions must be positive'] });
  });
});

describe('website controls: jobs', () => {
  it('runs one job at a time and reports its output and result', async () => {
    const s = await setup();
    const owner = await s.signIn('owner');
    let r = await owner.post('/api/control/job', { job: 'study' });
    expect(r.status).toBe(200);
    expect(s.spawned[0]!.args.at(-1)).toBe('src/cli/study.ts');
    expect((await owner.post('/api/control/job', { job: 'backtest' })).status).toBe(409);
    expect((await owner.post('/api/control/job', { job: 'rm -rf' })).status).toBe(400);
    const c = s.spawned[0]!.child;
    c.print('\u001b[32m[1/43] RELIANCE\u001b[0m combined 63.3');
    c.print('Watchlist (10) -> data/watchlist.json');
    await new Promise((res) => setTimeout(res, 20));
    c.finish(0);
    const view = (await (await owner.get('/api/control')).json()) as { job: { job: string; state: string; lines: string[] } };
    expect(view.job).toMatchObject({ job: 'study', state: 'succeeded', lines: ['[1/43] RELIANCE combined 63.3', 'Watchlist (10) -> data/watchlist.json'] });
    r = await owner.post('/api/control/job', { job: 'backtest' });
    expect(r.status).toBe(200);
    expect(s.spawned[1]!.args.slice(-3)).toEqual(['src/cli/portfolio.ts', '--json', 'data/backtests/latest.json']);
  });
});

describe('website controls: strategy choice', () => {
  it('lists the strategies, the active one and the latest comparison', async () => {
    const s = await setup();
    writeFileSync(join(s.dir, 'lab.json'), JSON.stringify({ generatedAt: 'x', strategies: [{ id: 'rsi2' }] }));
    const owner = await s.signIn('owner');
    const v = (await (await owner.get('/api/strategies')).json()) as { strategies: { id: string }[]; active: { name: string; source: string }; lab: { strategies: unknown[] }; canControl: boolean };
    expect(v.strategies.map((x) => x.id)).toEqual(['ema548', 'momentum']);
    expect(v.active).toEqual({ name: 'ema548', source: 'config' });
    expect(v.lab.strategies).toHaveLength(1);
    expect(v.canControl).toBe(true);
  });

  it('lets the owner pick the paper engine\'s strategy; refuses view-only accounts, unknown names and live mode', async () => {
    const s = await setup();
    const owner = await s.signIn('owner');
    const r = await owner.post('/api/control/strategy', { name: 'ema548' });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ name: 'ema548', changedBy: 'owner', source: 'website' });
    expect(JSON.parse(readFileSync(join(s.dir, 'active.json'), 'utf8')).name).toBe('ema548');
    expect((await owner.post('/api/control/strategy', { name: 'magic' })).status).toBe(400);
    expect((await owner.post('/api/control/strategy', { name: 'buyHold' })).status).toBe(400); // removed
    const friend = await s.signIn('friend');
    expect((await friend.post('/api/control/strategy', { name: 'ema548' })).status).toBe(403);
    close?.();
    const live = await setup({ mode: 'live' });
    const r2 = await (await live.signIn('owner')).post('/api/control/strategy', { name: 'ema548' });
    expect(r2.status).toBe(403);
  });

  it('lets the owner pick the stock-picking style; refuses view-only accounts, unknown styles and live mode', async () => {
    const s = await setup();
    const owner = await s.signIn('owner');
    const v = (await (await owner.get('/api/profiles')).json()) as { profiles: { id: string }[]; active: { id: string; source: string } };
    expect(v.profiles.map((p) => p.id)).toEqual(['balanced', 'buffett', 'graham', 'greenblatt', 'lynch', 'jhunjhunwala', 'qglp', 'oneil']);
    expect(v.active).toEqual({ id: 'balanced', source: 'default' });
    const r = await owner.post('/api/control/profile', { id: 'buffett' });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ id: 'buffett', changedBy: 'owner', source: 'website' });
    expect(JSON.parse(readFileSync(join(s.dir, 'profile.json'), 'utf8')).id).toBe('buffett');
    expect((await owner.post('/api/control/profile', { id: 'soros' })).status).toBe(400);
    expect((await owner.post('/api/control/profile', { id: '__proto__' })).status).toBe(400);
    const friend = await s.signIn('friend');
    expect((await friend.post('/api/control/profile', { id: 'graham' })).status).toBe(403);
    expect(((await (await friend.get('/api/profiles')).json()) as { active: { id: string } }).active.id).toBe('buffett');
    close?.();
    const live = await setup({ mode: 'live' });
    expect((await (await live.signIn('owner')).post('/api/control/profile', { id: 'graham' })).status).toBe(403);
  });

  it('runs the strategy comparison as a background job', async () => {
    const s = await setup();
    const owner = await s.signIn('owner');
    expect((await owner.post('/api/control/job', { job: 'lab' })).status).toBe(200);
    expect(s.spawned[0]!.args.slice(-4)).toEqual(['src/cli/portfolio.ts', '--compare', '--json', 'data/backtests/lab.json']);
  });
});

describe('autopilot: the engine keeps running by itself', () => {
  function keeper(o: { mode?: 'paper' | 'live'; kill?: string } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'keep-'));
    let now = new Date('2026-11-16T03:30:00Z');
    const children: FakeChild[] = [];
    const spawn: SpawnFn = () => {
      const c = new FakeChild();
      children.push(c);
      return c as never;
    };
    const p = { root: ROOT, engineLock: join(dir, 'engine.lock'), engineStopRequest: join(dir, 'stop'), jobsLog: join(dir, 'jobs'), engineWanted: join(dir, 'engine.wanted') };
    const c = new ControlService(p, { tradingMode: o.mode ?? 'paper', spawn, now: () => now, killSwitch: () => o.kill ?? 'off' });
    return { c, p, children, later: (min: number) => (now = new Date(now.getTime() + min * 60_000)) };
  }

  it('starts again after a restart or a crash, at most every 10 minutes, once the owner has started it', () => {
    const k = keeper();
    expect(k.c.keepEngineRunning()).toBe(false); // never started by the owner: stays off
    k.c.startEngine('abhi');
    expect(readFileSync(k.p.engineWanted, 'utf8')).toBe('on');
    expect(k.c.keepEngineRunning()).toBe(false); // already running
    k.children[0]!.finish(1); // crashed
    expect(k.c.keepEngineRunning()).toBe(true);
    expect(k.children).toHaveLength(2);
    k.children[1]!.finish(1);
    k.later(5);
    expect(k.c.keepEngineRunning()).toBe(false); // not more than once every 10 minutes
    k.later(6);
    expect(k.c.keepEngineRunning()).toBe(true);
    // A fresh website process (the computer restarted) picks it up from the saved wish.
    const fresh = new ControlService(k.p, { tradingMode: 'paper', spawn: () => new FakeChild() as never, now: () => new Date() });
    expect(fresh.keepEngineRunning()).toBe(true);
  });

  it('stays stopped after Stop, during "Sell everything & stop", and never in live mode', () => {
    const k = keeper();
    k.c.startEngine('abhi');
    k.c.stopEngine('abhi');
    k.children[0]!.finish(0);
    k.later(30);
    expect(readFileSync(k.p.engineWanted, 'utf8')).toBe('off');
    expect(k.c.keepEngineRunning()).toBe(false);

    const f = keeper({ kill: 'flatten' });
    writeFileSync(f.p.engineWanted, 'on');
    expect(f.c.keepEngineRunning()).toBe(false);

    const live = keeper({ mode: 'live' });
    writeFileSync(live.p.engineWanted, 'on');
    expect(live.c.keepEngineRunning()).toBe(false);
    expect(live.children).toHaveLength(0);
  });
});

describe('autopilot settings (applied once)', () => {
  it('switches to "Buy right, sit tight" with a wide watchlist once, paper only; later website choices win', async () => {
    const { applyPresets } = await import('../src/server/presets');
    const { readActiveProfile, writeActiveProfile } = await import('../src/study/activeProfile');
    const { readActiveStrategy } = await import('../src/trading/activeStrategy');
    const dir = mkdtempSync(join(tmpdir(), 'preset-'));
    const p = { presets: join(dir, 'presets.json'), activeStrategy: join(dir, 'strategy.json'), activeProfile: join(dir, 'profile.json'), engineWanted: join(dir, 'engine.wanted') };
    expect(applyPresets(p, 'live')).toEqual([]);
    expect(existsSync(p.activeStrategy)).toBe(false);
    expect(applyPresets(p, 'paper')).toEqual(['autopilot-1', 'invest-80', 'protection-1', 'doc-strategies-1']);
    expect(readActiveStrategy(p.activeStrategy).name).toBe('ema548');
    expect(readActiveProfile(p.activeProfile).id).toBe('balanced'); // invest-80: a wider watchlist
    expect(readFileSync(p.engineWanted, 'utf8')).toBe('on');
    writeActiveProfile(p.activeProfile, 'qglp', 'abhi');
    expect(applyPresets(p, 'paper')).toEqual([]);
    expect(readActiveProfile(p.activeProfile).id).toBe('qglp');
  });
});

describe('invest-80 settings', () => {
  it('restarts a running engine once so it uses the new limits (autopilot starts it again)', async () => {
    const { applyPresets } = await import('../src/server/presets');
    const { acquireLock, stopRequested } = await import('../src/trading/runLock');
    const dir = mkdtempSync(join(tmpdir(), 'preset80-'));
    const p = { presets: join(dir, 'presets.json'), activeStrategy: join(dir, 's.json'), activeProfile: join(dir, 'p.json'), engineWanted: join(dir, 'engine.wanted'), engineLock: join(dir, 'engine.lock'), engineStopRequest: join(dir, 'stop') };
    writeFileSync(p.presets, JSON.stringify({ applied: ['autopilot-1'] }));
    writeFileSync(p.engineWanted, 'on');
    acquireLock(p.engineLock, { mode: 'paper', startedBy: 'website (abhi)' } as never);
    expect(applyPresets(p, 'paper')).toEqual(['invest-80', 'protection-1', 'doc-strategies-1']);
    expect(stopRequested(p.engineStopRequest)).toBe(true);
    expect(readFileSync(p.engineWanted, 'utf8')).toBe('on'); // still wanted: autopilot restarts it
    expect(applyPresets(p, 'paper')).toEqual([]);
  });

  it('the shipped limits use all the money: 80% daily holdings (up to 15 stocks) + 20% intraday, 1% risk per trade', async () => {
    const { loadTradingConfig } = await import('../src/config');
    const { intradaySettings } = await import('../src/trading/intraday');
    const cfg = loadTradingConfig();
    const it = intradaySettings(cfg.intraday);
    expect(cfg.risk.maxTotalExposurePct).toBe(0.8);
    expect(cfg.risk.maxOpenPositions).toBe(15);
    expect(it.allocationPct).toBe(0.2);
    expect(cfg.risk.maxTotalExposurePct + it.allocationPct).toBeCloseTo(1);
    expect(cfg.risk.riskPerTrade).toBe(0.01);
    expect(it.riskPerTrade).toBe(0.01);
    expect(cfg.risk.maxDailyLossPct).toBe(0.02);
  });

  it('refuses settings that would use more than all the money (no leverage)', async () => {
    const { loadTradingConfig, paths } = await import('../src/config');
    const { readFileSync: read } = await import('node:fs');
    const dir = mkdtempSync(join(tmpdir(), 'cfg90-'));
    const raw = JSON.parse(read(paths.tradingConfig, 'utf8'));
    raw.intraday.allocationPct = 0.3;
    writeFileSync(join(dir, 'trading.json'), JSON.stringify(raw));
    expect(() => loadTradingConfig(join(dir, 'trading.json'))).toThrow(/must not exceed 1 /);
  });
});

describe('protection-1 settings', () => {
  it('restarts a running engine once so it loads the loss protection', async () => {
    const { applyPresets } = await import('../src/server/presets');
    const { acquireLock, stopRequested } = await import('../src/trading/runLock');
    const dir = mkdtempSync(join(tmpdir(), 'presetp-'));
    const p = { presets: join(dir, 'presets.json'), activeStrategy: join(dir, 's.json'), activeProfile: join(dir, 'p.json'), engineWanted: join(dir, 'engine.wanted'), engineLock: join(dir, 'engine.lock'), engineStopRequest: join(dir, 'stop') };
    writeFileSync(p.presets, JSON.stringify({ applied: ['autopilot-1', 'invest-80'] }));
    acquireLock(p.engineLock, { mode: 'paper', startedBy: 'website (abhi)' } as never);
    expect(applyPresets(p, 'paper')).toEqual(['protection-1', 'doc-strategies-1']);
    expect(stopRequested(p.engineStopRequest)).toBe(true);
    expect(applyPresets(p, 'paper')).toEqual([]);
  });
});

describe('intraday trades on the website', () => {
  it('lists the three intraday strategies, the open intraday trades and today\'s closed ones', async () => {
    const s = await setup();
    writeFileSync(join(s.dir, 'intraday.json'), JSON.stringify({ day: '2026-11-06', trades: 2, done: [], seq: 2, positions: { I2: { id: 'I2', symbol: 'ITC', strategy: 'camarilla', side: 'short', qty: 100, entry: 400, stop: 404, target: 392, day: '2026-11-06', openedAt: '2026-11-06T04:30:00.000Z', reason: 'R3' } } }));
    writeFileSync(join(s.dir, 'trades.jsonl'), [JSON.stringify({ time: '2026-11-06T04:20:00.000Z', symbol: 'TCS', side: 'SELL', qty: 10, price: 3000, pnl: 450, reason: 'target 1:2 reached', strategy: 'orb930', intraday: true }), JSON.stringify({ time: '2026-11-05T04:20:00.000Z', symbol: 'INFY', side: 'SELL', qty: 1, price: 1, pnl: -5, intraday: true })].join('\n') + '\n');
    const owner = await s.signIn('owner');
    const v = (await (await owner.get('/api/intraday')).json()) as { strategies: { id: string }[]; positions: { symbol: string; side: string }[]; closedToday: { symbol: string }[]; realizedToday: number; tradesToday: number; settings: { allocationPct: number } };
    expect(v.strategies.map((x) => x.id)).toEqual(['orb930', 'camarilla', 'fib20', 'brk15']);
    expect(v.positions).toEqual([expect.objectContaining({ symbol: 'ITC', side: 'short' })]);
    expect(v.closedToday.map((t) => t.symbol)).toEqual(['TCS']); // yesterday's trade is not "today"
    expect(v.realizedToday).toBe(450);
    expect(v.tradesToday).toBe(2);
    expect(v.settings.allocationPct).toBe(0.2);
  });
});

describe('phone alerts (Telegram)', () => {
  const TOKEN = '123456789:AAHfakeTokenForTestsOnly_abcdefghijk';
  it('saves the bot, connects the chat, sends a test, never shows or logs the token', async () => {
    tgCalls.length = 0;
    tgUpdates = [];
    const s = await setup();
    const owner = await s.signIn('owner');
    expect(((await (await owner.get('/api/alerts')).json()) as { telegram: { configured: boolean } }).telegram.configured).toBe(false);
    expect((await owner.post('/api/control/alerts/telegram', { token: 'hello' })).status).toBe(400);
    expect((await owner.post('/api/control/alerts/telegram', { token: '999999999:AAHwrongTokenForTestsOnly_abcdefghij' })).status).toBe(400); // Telegram refuses it
    const saved = await owner.post('/api/control/alerts/telegram', { token: TOKEN });
    expect(saved.status).toBe(200);
    const view = JSON.stringify(await saved.json());
    expect(view).toContain('AbhiAlgoBot');
    expect(view).not.toContain(TOKEN);
    // Not connected until the owner presses Start in Telegram.
    expect((await owner.post('/api/control/alerts/connect', {})).status).toBe(409);
    tgUpdates = [{ message: { chat: { id: 4242, type: 'private' } } }];
    const conn = (await (await owner.post('/api/control/alerts/connect', {})).json()) as { telegram: { connected: boolean } };
    expect(conn.telegram.connected).toBe(true);
    expect(tgCalls.at(-1)).toMatchObject({ method: 'sendMessage', body: { chat_id: '4242' } });
    expect((await owner.post('/api/control/alerts/test', {})).status).toBe(200);
    expect(String(tgCalls.at(-1)!.body.text)).toMatch(/Test alert/);
    const friend = await s.signIn('friend');
    expect((await friend.post('/api/control/alerts/off', {})).status).toBe(403);
    expect(JSON.stringify(await (await friend.get('/api/alerts')).json())).not.toContain(TOKEN);
    expect((await owner.post('/api/control/alerts/off', {})).status).toBe(200);
    expect(((await (await owner.get('/api/alerts')).json()) as { telegram: { configured: boolean } }).telegram.configured).toBe(false);
    const logged = (await s.pool.query('SELECT * FROM system_logs')).rows.map((r: unknown) => JSON.stringify(r)).join('\n');
    expect(logged).not.toContain(TOKEN);
  });
});

describe('Live Desk data', () => {
  it('equity curve with the trades on it; the order book explains that it needs Kite', async () => {
    const s = await setup();
    writeFileSync(join(s.dir, 'trades.jsonl'), [JSON.stringify({ time: '2026-12-22T09:40:00Z', symbol: 'ITC', side: 'BUY', qty: 10, price: 400, strategy: 'ema548' }), JSON.stringify({ time: '2026-12-23T09:40:00Z', symbol: 'ITC', side: 'SELL', qty: 10, price: 410, pnl: 100 })].join('\n') + '\n');
    const owner = await s.signIn('owner');
    const eq = (await (await owner.get('/api/equity')).json()) as { start: number; points: unknown[]; trades: { symbol: string; strategyName: string; pnl: number | null }[] };
    expect(eq.start).toBe(tradingCfg.backtest.initialCapital);
    expect(eq.trades.map((t) => t.pnl)).toEqual([null, 100]); // oldest first
    expect(eq.trades[1]!.strategyName).toBe('EMA 5/48 + RSI + MACD');
    const depth = (await (await owner.get('/api/depth?symbol=ITC')).json()) as { available: boolean; reason: string };
    expect(depth.available).toBe(false);
    expect((await owner.get('/api/depth?symbol=bad%20sym')).status).toBe(400);
    const activity = await owner.get('/api/activity');
    expect(activity.status).toBe(200);
  });
});

describe('daily rules from the website', () => {
  it('the owner sets the goal, loss stop and strategy switches; view-only accounts cannot; bad values are refused', async () => {
    const s = await setup();
    const owner = await s.signIn('owner');
    expect(await (await owner.get('/api/rules')).json()).toMatchObject({ profitTarget: 1000, lossStop: 1000, maxLossStreak: 2 });
    const r = await owner.post('/api/control/rules', { profitTarget: 2000, intraday: { brk15: false } });
    expect(r.status).toBe(200);
    expect(await (await owner.get('/api/rules')).json()).toMatchObject({ profitTarget: 2000, intraday: { brk15: false }, changedBy: 'owner' });
    const it = (await (await owner.get('/api/intraday')).json()) as { strategies: { id: string; on: boolean }[]; lossStreak: number };
    expect(it.strategies.find((x) => x.id === 'brk15')!.on).toBe(false);
    expect(it.lossStreak).toBe(0);
    const bad = await owner.post('/api/control/rules', { lossStop: 'lots' });
    expect(bad.status).toBe(400);
    const friend = await s.signIn('friend');
    expect((await friend.post('/api/control/rules', { profitTarget: 1 })).status).toBe(403);
    const st = (await (await owner.get('/api/engine/status')).json()) as { startCapital: number | null; totalPnl: number | null; equity: number | null };
    expect(st.startCapital).toBe(500_000);
    if (st.equity !== null) expect(st.totalPnl).toBeCloseTo(st.equity - 500_000);
  });
});
