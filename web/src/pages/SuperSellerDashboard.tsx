import { BranchDashboardView } from '../components/BranchDashboardView';

export function SuperSellerDashboard() {
  return (
    <BranchDashboardView
      role="super_seller"
      title="Super Seller Dashboard"
      subtitle="Manage Sellers, quota allocations, seller-wise key statistics, and recent activity"
      childPluralLabel="Sellers"
    />
  );
}
