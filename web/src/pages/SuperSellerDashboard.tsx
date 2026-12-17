import { BranchDashboardView } from '../components/BranchDashboardView';

export function SuperSellerDashboard() {
  return (
    <BranchDashboardView
      role="super_seller"
      title="Super Seller Dashboard"
      subtitle="Manage Sellers, quota allocations, and seller-wise key statistics"
      childPluralLabel="Sellers"
    />
  );
}
