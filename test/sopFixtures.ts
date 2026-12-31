import { researchCompany, type ResearchReport } from '../src/research/research';
import { mapProfile, mapStatement, type ResearchSources } from '../src/research/sources';
import type { ConcallDoc } from '../src/research/types';
import { syntheticCandles } from './helpers';

export const SOP_NOW = new Date('2026-11-02T10:00:00Z');
const CR = 1e7;

/**
 * A diagnostics chain (like the mentor's example): revenue ₹150 → 170 → 195 → 225 cr, EBITDA margin 28%,
 * PAT margin 12%, 5.2 crore shares, price ₹300, P/E 55.
 */
export const DIAG = {
  revenue: [150, 170, 195, 225],
  shares: 5.2e7,
  price: 300,
  pe: 55,
};

function diagSources(concalls?: () => Promise<ConcallDoc[]>): ResearchSources {
  const annual = DIAG.revenue.map((r, i) =>
    mapStatement({
      date: new Date(`${2022 + i}-03-31T00:00:00Z`),
      totalRevenue: r * CR,
      EBITDA: r * CR * 0.28,
      operatingIncome: r * CR * 0.2,
      netIncome: r * CR * 0.12,
      dilutedEPS: (r * CR * 0.12) / DIAG.shares,
      ordinarySharesNumber: DIAG.shares,
      totalAssets: 400 * CR,
      totalDebt: 30 * CR,
      stockholdersEquity: (250 + i * 25) * CR,
      cashAndCashEquivalents: 45 * CR,
      accountsReceivable: r * CR * (20 / 365),
      currentAssets: 120 * CR,
      currentLiabilities: 60 * CR,
      netPPE: 150 * CR,
      operatingCashFlow: r * CR * 0.2,
      capitalExpenditure: -r * CR * 0.12,
    }),
  );
  // Six quarters: Q3 FY25 .. Q4 FY26 style dates, growing each quarter.
  const qDates = ['2025-06-30', '2025-09-30', '2025-12-31', '2026-03-31', '2026-06-30', '2026-09-30'];
  const qRev = [52, 55, 57, 61, 63, 67];
  const quarterly = qDates.map((d, i) => mapStatement({ date: new Date(`${d}T00:00:00Z`), totalRevenue: qRev[i]! * CR, EBITDA: qRev[i]! * CR * 0.28, netIncome: qRev[i]! * CR * 0.12 }));
  const qs = {
    assetProfile: { longBusinessSummary: 'Runs pathology labs and radiology centres in eastern India.', sector: 'Healthcare', industry: 'Diagnostics & Research', companyOfficers: [{ name: 'R. Doctor', title: 'Managing Director' }] },
    price: { longName: 'Example Diagnostics Limited', regularMarketPrice: DIAG.price, regularMarketTime: new Date('2026-11-02T09:55:00Z'), marketCap: DIAG.price * DIAG.shares, currency: 'INR', exchangeName: 'NSE' },
    financialData: { returnOnEquity: 0.11, debtToEquity: 10, totalRevenue: 225 * CR, revenueGrowth: 0.15 },
    defaultKeyStatistics: { trailingEps: 5.2, priceToBook: 5.5 },
    summaryDetail: { trailingPE: DIAG.pe },
  };
  return {
    profile: async (s) => mapProfile(s, s === 'DIAGCO' ? qs : { price: { longName: `${s} Ltd`, regularMarketPrice: 100 }, summaryDetail: { trailingPE: 40 } }),
    statements: async () => ({ annual, quarterly }),
    candles: async () => syntheticCandles(400),
    news: async () => [],
    announcements: async () => [],
    ...(concalls ? { concalls } : {}),
  };
}

/** A small finance bank: total income, net interest income and total assets by year. */
function bankSources(): ResearchSources {
  const annual = [0, 1, 2, 3].map((i) =>
    mapStatement({
      date: new Date(`${2022 + i}-03-31T00:00:00Z`),
      interestIncome: (3000 + i * 600) * CR,
      nonInterestIncome: 400 * CR,
      interestExpense: (1400 + i * 300) * CR,
      netInterestIncome: (1600 + i * 300) * CR,
      netIncome: (300 + i * 100) * CR,
      dilutedEPS: 3 + i,
      totalAssets: (25000 + i * 5000) * CR,
      stockholdersEquity: (3500 + i * 400) * CR,
      totalDebt: 2500 * CR,
    }),
  );
  return {
    profile: async (s) =>
      mapProfile(s, {
        assetProfile: { longBusinessSummary: 'A small finance bank offering microfinance, vehicle and home loans.', sector: 'Financial Services', industry: 'Banks - Regional' },
        price: { longName: 'Example Small Finance Bank Limited', regularMarketPrice: 60, marketCap: 60 * 1.1e9 },
        summaryDetail: { trailingPE: 11 },
        defaultKeyStatistics: { priceToBook: 1.4 },
      }),
    statements: async () => ({ annual, quarterly: [] }),
    candles: async () => syntheticCandles(400),
    news: async () => [],
    announcements: async () => [],
  };
}

export const diagReport = (concalls?: () => Promise<ConcallDoc[]>): Promise<ResearchReport> => researchCompany('DIAGCO', diagSources(concalls), { now: SOP_NOW, peerConfig: { groups: { Labs: ['DIAGCO', 'LABA', 'LABB'] }, custom: {} } });
export const bankReport = (): Promise<ResearchReport> => researchCompany('SFBANK', bankSources(), { now: SOP_NOW, peerConfig: { groups: {}, custom: {} } });

export const SAMPLE_CONCALLS: ConcallDoc[] = [
  {
    date: '2026-08-12',
    subject: 'Analysts/Institutional Investor Meet/Con. Call Updates: Transcript of the earnings call for Q1 FY27',
    kind: 'transcript',
    link: 'https://nsearchives.nseindia.com/corporate/DIAGCO_transcript.pdf',
    quotes: ['We expect revenue growth of about 20% for FY27, driven by new centres.', 'We plan to take our centres from 50 to 75 over the next two years with a capex of ₹210 crore.'],
  },
  { date: '2026-08-10', subject: 'Investor Presentation', kind: 'presentation', link: 'https://nsearchives.nseindia.com/corporate/DIAGCO_ppt.pdf', quotes: [] },
];
