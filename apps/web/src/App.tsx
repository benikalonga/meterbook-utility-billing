import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout, type NavItem } from './components/Layout';
import { Account } from './pages/Account';
import { Billing } from './pages/Billing';
import { ReadMeter } from './pages/ReadMeter';
import { Review } from './pages/Review';
import { RouteList } from './pages/RouteList';
import { Settings } from './pages/Settings';
import { SyncIssues } from './pages/SyncIssues';

const NAV: NavItem[] = [
  { to: '/', label: 'My route' },
  { to: '/review', label: 'Review' },
  { to: '/billing', label: 'Billing' },
  { to: '/sync', label: 'Sync' },
  { to: '/settings', label: 'Settings' },
];

export function App() {
  return (
    <Layout title="Meterbook" nav={NAV}>
      <Routes>
        <Route path="/" element={<RouteList />} />
        <Route path="/read/:id" element={<ReadMeter />} />
        <Route path="/account/:id" element={<Account />} />
        <Route path="/review" element={<Review />} />
        <Route path="/billing" element={<Billing />} />
        <Route path="/sync" element={<SyncIssues />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
