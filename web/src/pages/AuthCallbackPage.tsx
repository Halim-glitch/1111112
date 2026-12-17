import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { fetchMyProfile } from '../lib/api';
import { ROLE_ROUTE_MAP } from '../lib/types';
import { BrandLogo } from '../components/BrandLogo';

export function AuthCallbackPage() {
  const navigate = useNavigate();
  const [message, setMessage] = useState('Completing authentication…');

  useEffect(() => {
    (async () => {
      const { data, error } = await supabase.auth.getSession();
      if (error || !data.session?.user) {
        setMessage('Session could not be verified. Redirecting to login…');
        setTimeout(() => navigate('/', { replace: true }), 1400);
        return;
      }
      const profile = await fetchMyProfile(data.session.user.id);
      if (!profile || !profile.is_active) {
        await supabase.auth.signOut({ scope: 'local' });
        setMessage('Account is inactive or unavailable. Redirecting…');
        setTimeout(() => navigate('/', { replace: true }), 1400);
        return;
      }
      navigate(ROLE_ROUTE_MAP[profile.role], { replace: true });
    })();
  }, [navigate]);

  return (
    <div className="cyber-shell" style={{ display: 'grid', placeItems: 'center', padding: 24 }}>
      <div className="cyber-grid-overlay" />
      <div className="glass-card" style={{ padding: 28, maxWidth: 400, textAlign: 'center' }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}>
          <BrandLogo height={28} />
        </div>
        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 13 }}>{message}</p>
      </div>
    </div>
  );
}
