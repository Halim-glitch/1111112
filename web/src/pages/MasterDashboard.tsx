import { BranchDashboardView } from '../components/BranchDashboardView';

export function MasterDashboard() {
  return (
    <BranchDashboardView
      role="master"
      title="Master Distribution Dashboard"
      subtitle="Manage Super Sellers, quota subdivision, branch performance, and key analytics"
      childPluralLabel="Super Sellers"
    />
  );
}
