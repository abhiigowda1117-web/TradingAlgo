import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadStudyConfig, loadTradingConfig, paths } from '../config';
import { readActiveStrategy } from '../trading/activeStrategy';
import { readActiveProfile } from '../study/activeProfile';
import { isProfileId, PROFILE_IDS, profileById, studyConfigFor } from '../study/profiles';
import { GoogleNews } from '../data/googleNews';
import { RateLimitError, YahooData } from '../data/yahoo';
import { companyReport, summaryReport } from '../study/report';
import { studyCompany, type CompanyStudy } from '../study/study';
import { buildWatchlist, saveWatchlist } from '../study/watchlist';
import { log } from '../util/log';
import { sleep } from '../util/time';
import { parseArgs, symbolList } from './args';
import { loadUniverse } from '../study/universe';

// Usage: npm run study [-- --symbols INFY,TCS] [--no-news] [--no-technicals] [--profile buffett]
//   --profile: stock-picking style (balanced, buffett, graham, greenblatt, lynch, jhunjhunwala, qglp, oneil);
//   default: the style chosen on the website (Market Watchlist page), else balanced.
const { flags, opts } = parseArgs();
const profileId = opts.profile ?? readActiveProfile(paths.activeProfile).id;
if (!isProfileId(profileId)) {
  console.error(`--profile must be one of ${PROFILE_IDS.join(', ')}`);
  process.exit(1);
}
const profile = profileById(profileId);
const cfg = studyConfigFor(loadStudyConfig(), profileId);
log.info(`Stock-picking style: ${profile.name} (${profile.investor})`);
const trading = loadTradingConfig();
// The study's "entry signal today" column follows the strategy chosen for the engine.
trading.strategy = { ...trading.strategy, name: readActiveStrategy(paths.activeStrategy, trading.strategy.name).name };
const picked = symbolList(opts.symbols);
const { symbols: universe, source: universeSource } = picked
  ? { symbols: picked, source: 'symbols given with --symbols' }
  : await loadUniverse({ index: cfg.universeIndex, fallback: cfg.universe, cacheFile: paths.universeCache });
log.info(`Companies to study: ${universe.length}, from ${universeSource}`);
const yahoo = new YahooData(trading.engine.exchange);
const deps = {
  fundamentals: yahoo,
  news: flags.has('no-news') ? undefined : new GoogleNews(),
  market: flags.has('no-technicals') ? undefined : yahoo,
};

const now = new Date();
const studies: CompanyStudy[] = [];
let rateLimited = false;
for (const [i, symbol] of universe.entries()) {
  try {
    const s = await studyCompany(symbol, deps, cfg, trading.strategy, now);
    studies.push(s);
    log.info(`[${i + 1}/${universe.length}] ${symbol.padEnd(12)} combined ${s.combinedScore.toFixed(1).padStart(5)}  fund ${s.fundamental.score.toFixed(1).padStart(5)}  news ${s.sentiment.score.toFixed(2).padStart(5)} (${s.sentiment.articles})  screen ${s.screen.passed ? 'pass' : 'FAIL'}`);
  } catch (e) {
    log.error(`[${i + 1}/${universe.length}] ${symbol}: ${(e as Error).message}`);
    if (e instanceof RateLimitError) {
      rateLimited = true;
      break; // more requests now would only extend the block
    }
  }
  await sleep(1500); // be polite to the free data sources
}

if (rateLimited || studies.length === 0) {
  console.error(
    rateLimited
      ? `\nStopped early: Yahoo is rate-limiting this internet connection. Studied ${studies.length} of ${universe.length}.\n` +
          'Wait 15-30 minutes, then try a few symbols first:  npm run study -- --symbols INFY,TCS,ITC'
      : '\nNo company could be studied. Check your internet connection and the errors above.',
  );
  if (studies.length === 0) process.exit(1);
}

const watchlist = buildWatchlist(studies, cfg.watchlist, now, { id: profile.id, name: profile.name, investor: profile.investor });
// A partial study must not replace the watchlist the trading engine relies on.
if (rateLimited) console.error(`Watchlist NOT updated (study incomplete); ${paths.watchlist} keeps the previous version. Reports for the studied companies are still written.\n`);
else saveWatchlist(paths.watchlist, watchlist);

const dir = join(paths.reports, now.toISOString().slice(0, 10));
mkdirSync(dir, { recursive: true });
for (const s of studies) writeFileSync(join(dir, `${s.symbol}.md`), companyReport(s, watchlist, now));
writeFileSync(join(dir, 'README.md'), summaryReport(studies, watchlist, now));

console.log(`\nWatchlist (${watchlist.entries.length})${rateLimited ? ' [not saved]' : ` -> ${paths.watchlist}`}`);
for (const e of watchlist.entries) console.log(`  ${e.symbol.padEnd(12)} ${e.combinedScore.toFixed(1).padStart(5)}  ${e.name}`);
console.log(`Reports -> ${dir}`);
