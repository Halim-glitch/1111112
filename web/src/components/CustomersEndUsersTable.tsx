import { useMemo, useState } from 'react';
import { Check, Copy, Search, Trash2 } from 'lucide-react';
import { formatUsername, type LicenseKey, type LicenseStatus, type MemberBreakdown } from '../lib/types';

export function CustomersEndUsersTable({
  title = 'Customers / End-Users & Devices',
  licenses,
  members,
  onDeleteLicense,
}: {
  title?: string;
  licenses: LicenseKey[];
  members: MemberBreakdown[];
  onDeleteLicense?: (lic: LicenseKey) => void;
}) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | LicenseStatus>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const memberMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of members) map.set(m.id, formatUsername(m.email));
    return map;
  }, [members]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return licenses.filter((l) => {
      if (statusFilter !== 'all' && l.status !== statusFilter) return false;
      if (!q) return true;
      const creator = (memberMap.get(l.created_by) ?? '').toLowerCase();
      const assignee = (memberMap.get(l.assigned_to) ?? '').toLowerCase();
      return (
        (l.key_name ?? '').toLowerCase().includes(q) ||
        (l.full_key ?? '').toLowerCase().includes(q) ||
        l.key_prefix.toLowerCase().includes(q) ||
        (l.device_name ?? '').toLowerCase().includes(q) ||
        l.status.toLowerCase().includes(q) ||
        creator.includes(q) ||
        assignee.includes(q)
      );
    });
  }, [licenses, search, statusFilter, memberMap]);

  const copyKey = async (id: string, val: string) => {
    await navigator.clipboard.writeText(val);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ fontSize: 13.5, fontWeight: 700 }}>
          {title} ({filtered.length} / {licenses.length})
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ position: 'relative', minWidth: 250 }}>
            <Search size={14} style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            <input
              className="input-field"
              style={{ paddingLeft: 32, paddingTop: 7, paddingBottom: 7 }}
              placeholder="Search customer, key, device, seller…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select
            className="input-field"
            style={{ width: 'auto', paddingTop: 7, paddingBottom: 7 }}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | LicenseStatus)}
          >
            <option value="all">All Statuses</option>
            <option value="active">Active</option>
            <option value="published">Published</option>
            <option value="draft">Draft</option>
            <option value="expired">Expired</option>
            <option value="blocked">Blocked</option>
          </select>
        </div>
      </div>

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Customer / Label</th>
              <th>License Key</th>
              <th>Device / HWID</th>
              <th>Created By / Assigned To</th>
              <th>Duration &amp; Expiry</th>
              <th>Status</th>
              {onDeleteLicense && <th>Action</th>}
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={onDeleteLicense ? 7 : 6} style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: 20 }}>
                  No customer/end-user keys match your search.
                </td>
              </tr>
            ) : (
              filtered.map((lic) => {
                const keyStr = lic.full_key || lic.key_prefix;
                return (
                  <tr key={lic.id}>
                    <td>
                      <div style={{ fontWeight: 700, color: 'var(--cyan)' }}>
                        {lic.key_name || 'Unnamed Customer'}
                      </div>
                      {lic.is_demo && <span className="pill pill-purple" style={{ marginTop: 4 }}>DEMO</span>}
                    </td>
                    <td>
                      <div className="mono" style={{ fontSize: 12, fontWeight: 700, wordBreak: 'break-all' }}>
                        {keyStr}
                      </div>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        style={{ marginTop: 4 }}
                        onClick={() => void copyKey(lic.id, keyStr)}
                      >
                        {copiedId === lic.id ? <Check size={11} /> : <Copy size={11} />}
                        {copiedId === lic.id ? 'Copied' : 'Copy'}
                      </button>
                    </td>
                    <td style={{ fontSize: 12 }}>
                      <div>{lic.device_name || 'Unbound'}</div>
                      {lic.hwid_hash && (
                        <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                          HMAC:{lic.hwid_hash.slice(0, 12)}…
                        </div>
                      )}
                    </td>
                    <td style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      <div>By: @{memberMap.get(lic.created_by) ?? lic.created_by.slice(0, 8)}</div>
                      <div>To: @{memberMap.get(lic.assigned_to) ?? lic.assigned_to.slice(0, 8)}</div>
                    </td>
                    <td style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      <div>{lic.duration_days}d (Gen: {new Date(lic.created_at).toLocaleString()})</div>
                      <div>{lic.expires_at ? `Exp: ${new Date(lic.expires_at).toLocaleString()}` : 'On activation'}</div>
                    </td>
                    <td>
                      <span className={`pill pill-${lic.status}`}>{lic.status}</span>
                      {lic.revoked_reason && (lic.status === 'blocked' || lic.status === 'revoked') && (
                        <div style={{ fontSize: 11, color: '#fca5a5', marginTop: 4, maxWidth: 180 }}>
                          {lic.revoked_reason}
                        </div>
                      )}
                    </td>
                    {onDeleteLicense && (
                      <td>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          title="Delete Customer / License Key"
                          onClick={() => onDeleteLicense(lic)}
                        >
                          <Trash2 size={12} /> Delete
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
