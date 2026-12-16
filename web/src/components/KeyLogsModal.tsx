import { useEffect, useState } from 'react';
import { History, X } from 'lucide-react';
import { fetchKeyLogs } from '../lib/api';
import type { KeyLog, LicenseKey } from '../lib/types';

export function KeyLogsModal({
  license,
  onClose,
}: {
  license: LicenseKey;
  onClose: () => void;
}) {
  const [logs, setLogs] = useState<KeyLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const list = await fetchKeyLogs(license.id);
        if (active) setLogs(list);
      } catch (err) {
        if (active) setError((err as Error).message);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [license.id]);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="key-logs-title">
      <div className="glass-card modal-box">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
          <h3 id="key-logs-title" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <History size={18} color="var(--cyan)" />
            Key Audit Trail — <span className="mono">{license.key_prefix}</span>
          </h3>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>

        {error && <div className="pill pill-danger">{error}</div>}
        {loading ? (
          <p style={{ color: 'var(--text-secondary)', fontSize: 13 }}>Loading logs…</p>
        ) : logs.length === 0 ? (
          <p style={{ color: 'var(--text-secondary)', fontSize: 13 }}>No logs found.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Event</th>
                  <th>Device</th>
                  <th>IP</th>
                  <th>Details</th>
                  <th>Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log) => (
                  <tr key={log.id}>
                    <td><span className="pill pill-cyan">{log.event_type}</span></td>
                    <td>{log.device_name || '—'}</td>
                    <td className="mono" style={{ fontSize: 12 }}>{log.ip_address || '—'}</td>
                    <td className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                      {JSON.stringify(log.details)}
                    </td>
                    <td style={{ fontSize: 12 }}>{new Date(log.created_at).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
