import React, { useEffect, useState } from 'react';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import {
  fetchCascadeDeletePreview,
  ownerCascadeDeleteUser,
  type CascadeDeletePreview,
} from '../lib/api';
import { formatUsername, ROLE_LABEL_MAP, type MemberBreakdown } from '../lib/types';

export function CascadeDeleteModal({
  target,
  onClose,
  onDeleted,
}: {
  target: MemberBreakdown;
  onClose: () => void;
  onDeleted: (summary: string) => void;
}) {
  const [preview, setPreview] = useState<CascadeDeletePreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(true);
  const [reason, setReason] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const username = formatUsername(target.email);

  useEffect(() => {
    let alive = true;
    setLoadingPreview(true);
    setError(null);
    void fetchCascadeDeletePreview(target.id)
      .then((res) => {
        if (alive) setPreview(res);
      })
      .catch((err) => {
        if (alive) setError((err as Error).message || 'Could not load downline deletion summary.');
      })
      .finally(() => {
        if (alive) setLoadingPreview(false);
      });
    return () => {
      alive = false;
    };
  }, [target.id]);

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setDeleting(true);
    try {
      const res = await ownerCascadeDeleteUser(target.id, reason);
      const r = res.result;
      onDeleted(
        `Cascade deleted @${username} (${ROLE_LABEL_MAP[target.role]}): ${r.total_users_deleted} account(s), ${r.keys_deleted} key(s)/customer(s), and Auth login removed.`,
      );
      onClose();
    } catch (err) {
      setError((err as Error).message || 'Cascade delete failed.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="cascade-delete-title">
      <div className="glass-card modal-box" style={{ maxWidth: 480, borderColor: 'rgba(248, 113, 113, 0.55)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
          <h3 id="cascade-delete-title" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8, color: '#fca5a5' }}>
            <AlertTriangle size={18} color="#f87171" />
            Permanent Cascade Delete ({ROLE_LABEL_MAP[target.role]})
          </h3>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>

        <p style={{ margin: '0 0 12px', fontSize: 13, color: 'var(--text-secondary)' }}>
          You are about to permanently delete <strong style={{ color: 'var(--text-primary)' }}>{target.full_name || username}</strong>{' '}
          (<span className="mono">@{username}</span>) and their <strong>entire downline subtree</strong>, including login credentials.
          Remaining unrelated branches stay intact.
        </p>

        {loadingPreview ? (
          <div style={{ padding: 14, fontSize: 12.5, color: 'var(--text-secondary)' }}>
            Calculating exact downline accounts &amp; keys…
          </div>
        ) : preview ? (
          <div
            style={{
              padding: 12,
              borderRadius: 'var(--radius-md)',
              background: 'rgba(127, 29, 29, 0.24)',
              border: '1px solid rgba(248, 113, 113, 0.4)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              marginBottom: 14,
              fontSize: 12.5,
            }}
          >
            <div style={{ fontWeight: 700, color: '#fecaca' }}>Will be permanently deleted:</div>
            <div>• Total Accounts Removed: <strong>{preview.total_users}</strong> ({preview.total_downline_users} downline)</div>
            <div style={{ fontSize: 11.5, color: '#fca5a5' }}>
              Breakdown: {preview.admins_count} Admin • {preview.masters_count} Master • {preview.super_sellers_count} Super Seller • {preview.sellers_count} Seller
            </div>
            <div>• Customers &amp; License Keys: <strong>{preview.keys_and_customers_count}</strong></div>
            <div>• Booking Evidence Captures: <strong>{preview.captures_count}</strong></div>
          </div>
        ) : null}

        <form onSubmit={handleConfirm} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
              Deletion Reason (Optional, recorded in Owner Audit Log)
            </label>
            <input
              className="input-field"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Inactive branch cleanup / requested removal"
            />
          </div>

          {error && <div className="pill pill-danger" style={{ padding: '8px 12px', borderRadius: 10 }}>{error}</div>}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 4 }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} disabled={deleting}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-danger btn-sm"
              disabled={deleting || loadingPreview || !preview}
            >
              <Trash2 size={14} />
              {deleting
                ? 'Deleting Subtree…'
                : preview
                  ? `Delete ${preview.total_users} Account(s) & ${preview.keys_and_customers_count} Key(s)`
                  : 'Confirm Cascade Delete'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
