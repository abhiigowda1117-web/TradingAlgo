import { PageHeader, ComingSoon } from '../components/ui';

export const Reports = () => (
  <ComingSoon
    title="Reports"
    description="Saved research reports, company-study rankings and backtest reports in one place."
    items={['Company study rankings by date', 'Saved company research reports', 'Backtest reports with full metrics', 'Download as Markdown/PDF']}
    cli={['npm run study', 'npm run portfolio -- --trades']}
  />
);

export const NotFound = () => <PageHeader title="Page not found" description="Use the menu to navigate." />;
