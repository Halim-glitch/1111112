import { useEffect, useState } from 'react';
import { Bell, ExternalLink, IndianRupee, KeyRound, MessageCircle, Send, TriangleAlert } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  fetchPortalNotifications,
  fetchPortalSupportLinks,
  fetchRolePaymentRates,
  fetchUserPaymentRates,
} from '../lib/api';
import type { PortalNotification, RolePaymentRate, SupportLinks, UserPaymentRate } from '../lib/types';

export function PortalNotificationBanner({
  summaryStats,
}: {
  summaryStats?: {
    totalKeys?: number;
    activeKeys?: number;
    availableQuota?: number;
  };
}) {
  const { profile } = useAuth();
  const [rates, setRates] = useState<RolePaymentRate[]>([]);
  const [userRate, setUserRate] = useState<UserPaymentRate | null>(null);
  const [notifications, setNotifications] = useState<PortalNotification[]>([]);
  const [supportLinks, setSupportLinks] = useState<SupportLinks>({ telegram: '', whatsapp: '' });

  useEffect(() => {
    if (!profile) return;
    let alive = true;
    (async () => {
      try {
        const [rList, uList, nList, sLinks] = await Promise.all([
          fetchRolePaymentRates().catch(() => []),
          profile.role !== 'owner' ? fetchUserPaymentRates(profile.id).catch(() => []) : Promise.resolve([]),
          fetchPortalNotifications(true).catch(() => []),
          fetchPortalSupportLinks().catch(() => ({ telegram: '', whatsapp: '' })),
        ]);
        if (!alive) return;
        setRates(rList);
        setUserRate(uList[0] ?? null);
        setNotifications(nList);
        setSupportLinks(sLinks);
      } catch {
        // non-blocking banner
      }
    })();
    return () => {
      alive = false;
    };
  }, [profile]);

  if (!profile) return null;

  const roleRate =
    profile.role !== 'owner'
      ? rates.find((r) => r.target_role === profile.role) ?? null
      : null;

  const effectiveRate =
    profile.role !== 'owner'
      ? userRate && userRate.rate_per_key !== null && userRate.rate_per_key !== undefined
        ? userRate
        : roleRate && roleRate.rate_per_key !== null && roleRate.rate_per_key !== undefined
          ? roleRate
          : null
      : null;

  const hasRate = Boolean(effectiveRate && effectiveRate.rate_per_key !== null);
  const hasLinks = Boolean(supportLinks.telegram || supportLinks.whatsapp);

  const hasContent =
    Boolean(summaryStats) ||
    hasRate ||
    hasLinks ||
    notifications.length > 0;

  if (!hasContent) return null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 18 }}>
      {(summaryStats || hasRate || hasLinks) && (
        <div
          className="glass-card"
          style={{
            padding: '10px 14px',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            borderColor: 'rgba(0, 229, 255, 0.25)',
            background: 'rgba(8, 22, 42, 0.72)',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, fontSize: 12.5 }}>
            <span className="pill pill-cyan">
              <KeyRound size={12} />
              Total Keys: {summaryStats?.totalKeys ?? 0}
            </span>
            <span className="pill pill-ok">
              Active Keys: {summaryStats?.activeKeys ?? 0}
            </span>
            {typeof summaryStats?.availableQuota === 'number' && (
              <span className="pill pill-purple">
                Available Pool: {summaryStats.availableQuota}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
            {effectiveRate && effectiveRate.rate_per_key !== null && (
              <>
                <span className="pill pill-warn">
                  <IndianRupee size={12} />
                  Your Rate: {effectiveRate.currency} {Number(effectiveRate.rate_per_key).toFixed(2)} ({effectiveRate.billing_cycle.replace('_', ' ')})
                </span>
                {effectiveRate.notes && (
                  <span style={{ color: 'var(--text-secondary)', fontSize: 11.5 }}>{effectiveRate.notes}</span>
                )}
              </>
            )}
            {supportLinks.telegram && (
              <a
                href={supportLinks.telegram}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-secondary btn-sm"
                style={{ textDecoration: 'none' }}
              >
                <Send size={12} /> Telegram <ExternalLink size={10} />
              </a>
            )}
            {supportLinks.whatsapp && (
              <a
                href={supportLinks.whatsapp}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-secondary btn-sm"
                style={{ textDecoration: 'none' }}
              >
                <MessageCircle size={12} /> WhatsApp <ExternalLink size={10} />
              </a>
            )}
          </div>
        </div>
      )}

      {notifications.slice(0, 3).map((n) => {
        const isDue = n.notification_type === 'due_reminder' || n.notification_type === 'alert';
        return (
          <div
            key={n.id}
            className="glass-card"
            role="status"
            style={{
              padding: '10px 14px',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              borderColor: isDue ? 'rgba(245, 158, 11, 0.45)' : 'rgba(0, 229, 255, 0.3)',
              background: isDue ? 'rgba(120, 53, 15, 0.25)' : 'rgba(15, 23, 42, 0.78)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              {isDue ? (
                <TriangleAlert size={16} color="#fbbf24" />
              ) : (
                <Bell size={16} color="var(--cyan)" />
              )}
              <div>
                <div style={{ fontWeight: 700, fontSize: 13 }}>{n.title}</div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{n.message}</div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
              {n.due_amount !== null && (
                <span className="pill pill-warn">Due: INR {Number(n.due_amount).toFixed(2)}</span>
              )}
              {n.due_date && (
                <span className="pill pill-danger">Due By: {n.due_date}</span>
              )}
              <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>
                {new Date(n.created_at).toLocaleDateString()}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
