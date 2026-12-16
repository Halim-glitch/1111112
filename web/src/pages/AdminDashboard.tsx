import { BranchDashboardView } from '../components/BranchDashboardView';

export function AdminDashboard() {
  return (
    <BranchDashboardView
      role="admin"
      title="Admin Command Dashboard"
      subtitle="Manage Masters, branch quota allocations, downline performance, and branch licenses"
      childPluralLabel="Masters"
    />
  );
}
