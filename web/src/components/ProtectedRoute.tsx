import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { AppRole, ROLE_ROUTE_MAP } from '../lib/types';

export function ProtectedRoute({
  allowedRole,
  children,
}: {
  allowedRole: AppRole;
  children: React.ReactNode;
}) {
  const { session, profile, loading, authError } = useAuth();

  if (loading || (session && !profile && !authError)) {
    return (
      <div className="cyber-shell" style={{ display: 'grid', placeItems: 'center' }}>
        <div className="cyber-grid-overlay" />
        <div className="glass-card" style={{ padding: '28px 34px', textAlign: 'center' }}>
          <div className="brand-wordmark" style={{ justifyContent: 'center', marginBottom: 10 }}>
            <span className="brand-badge">HP</span>
            <span className="brand-gradient-text">HUMERA PRO</span>
          </div>
          <p style={{ color: 'var(--text-secondary)', margin: 0, fontSize: 13 }}>
            Verifying session & role authorization…
          </p>
        </div>
      </div>
    );
  }

  if (!session || !profile || !profile.is_active) {
    return <Navigate to="/" replace />;
  }

  if (profile.role !== allowedRole) {
    return <Navigate to={ROLE_ROUTE_MAP[profile.role]} replace />;
  }

  return <>{children}</>;
}
