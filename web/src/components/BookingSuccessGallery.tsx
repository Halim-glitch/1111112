import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckSquare, Eye, Image as ImageIcon, RefreshCw, Search, Trash2, X } from 'lucide-react';
import {
  cleanupBookingCaptures,
  deleteBookingCaptures,
  fetchBookingSuccessCaptures,
  getSignedCaptureUrlsBatch,
} from '../lib/api';
import { formatUsername, type ImageCapture, type LicenseKey, type MemberBreakdown } from '../lib/types';

interface ParsedSummary {
  pnr?: string;
  ticketName?: string;
  trainNo?: string;
  from?: string;
  to?: string;
  fare?: string;
  userId?: string;
  deviceName?: string;
  capturedAt?: string;
  keyName?: string;
  keyPrefix?: string;
  sellerUsername?: string;
  sellerLabel?: string;
  super_sellerUsername?: string;
  super_sellerLabel?: string;
  masterUsername?: string;
  masterLabel?: string;
  adminUsername?: string;
  adminLabel?: string;
}

function resolveHierarchyLabels(
  cap: ImageCapture,
  sum: ParsedSummary,
  lic: LicenseKey | undefined,
  memberMap: Map<string, MemberBreakdown>,
) {
  let sellerLabel = sum.sellerLabel || '';
  let adminLabel = sum.adminLabel || '';
  let masterLabel = sum.masterLabel || '';

  const startId = cap.uploaded_by || lic?.assigned_to || lic?.created_by;
  let cursor = startId ? memberMap.get(startId) : undefined;
  for (let depth = 0; depth < 6 && cursor; depth++) {
    const uname = formatUsername(cursor.email);
    const label = cursor.full_name ? `${cursor.full_name} (@${uname})` : `@${uname}`;
    if (cursor.role === 'seller' && !sellerLabel) sellerLabel = label;
    if (cursor.role === 'master' && !masterLabel) masterLabel = label;
    if (cursor.role === 'admin' && !adminLabel) adminLabel = label;
    if (!sellerLabel && depth === 0) sellerLabel = label;
    cursor = cursor.parent_id ? memberMap.get(cursor.parent_id) : undefined;
  }

  return { sellerLabel, adminLabel, masterLabel };
}

function parseNotes(notes: string | null): ParsedSummary {
  if (!notes) return {};
  try {
    const obj = JSON.parse(notes);
    return obj && typeof obj === 'object' ? (obj as ParsedSummary) : {};
  } catch {
    return {};
  }
}

export function BookingSuccessGallery({
  licenses,
  members,
}: {
  licenses: LicenseKey[];
  members: MemberBreakdown[];
}) {
  const [captures, setCaptures] = useState<ImageCapture[]>([]);
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [cleaning, setCleaning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [previewItem, setPreviewItem] = useState<{ cap: ImageCapture; summary: ParsedSummary; url: string } | null>(null);

  const licenseMap = useMemo(() => {
    const map = new Map<string, LicenseKey>();
    for (const l of licenses) map.set(l.id, l);
    return map;
  }, [licenses]);

  const memberMap = useMemo(() => {
    const map = new Map<string, MemberBreakdown>();
    for (const m of members) map.set(m.id, m);
    return map;
  }, [members]);

  const loadGallery = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchBookingSuccessCaptures();
      setCaptures(list);
      if (list.length > 0) {
        const urls = await getSignedCaptureUrlsBatch(list.map((c) => c.id));
        setSignedUrls(urls);
      } else {
        setSignedUrls({});
      }
    } catch (err) {
      setError((err as Error).message || 'Could not load booking success images.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadGallery();
  }, [loadGallery]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return captures.filter((cap) => {
      if (!q) return true;
      const sum = parseNotes(cap.notes);
      const lic = licenseMap.get(cap.license_id);
      const uploader = cap.uploaded_by ? memberMap.get(cap.uploaded_by) : undefined;
      const chain = resolveHierarchyLabels(cap, sum, lic, memberMap);
      return (
        (sum.pnr ?? '').toLowerCase().includes(q) ||
        (sum.ticketName ?? '').toLowerCase().includes(q) ||
        (sum.trainNo ?? '').toLowerCase().includes(q) ||
        (sum.from ?? '').toLowerCase().includes(q) ||
        (sum.to ?? '').toLowerCase().includes(q) ||
        (sum.keyName ?? lic?.key_name ?? '').toLowerCase().includes(q) ||
        (sum.keyPrefix ?? lic?.key_prefix ?? '').toLowerCase().includes(q) ||
        chain.sellerLabel.toLowerCase().includes(q) ||
        chain.adminLabel.toLowerCase().includes(q) ||
        chain.masterLabel.toLowerCase().includes(q) ||
        formatUsername(uploader?.email).toLowerCase().includes(q)
      );
    });
  }, [captures, search, licenseMap, memberMap]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllFiltered = () => {
    const filteredIds = filtered.map((c) => c.id);
    const allSelected = filteredIds.length > 0 && filteredIds.every((id) => selectedIds.has(id));
    setSelectedIds(allSelected ? new Set() : new Set(filteredIds));
  };

  const handleDeleteSelected = async (idsToDelete?: string[]) => {
    const targets = idsToDelete ?? Array.from(selectedIds);
    if (!targets.length) return;
    if (!window.confirm(`Permanently delete ${targets.length} selected booking image(s)? Storage files and database rows will be removed.`)) {
      return;
    }
    setCleaning(true);
    setError(null);
    setNotice(null);
    try {
      const res = await deleteBookingCaptures(targets);
      setNotice(`Deleted ${res.deletedCount} booking success image(s).`);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of targets) next.delete(id);
        return next;
      });
      await loadGallery();
    } catch (err) {
      setError((err as Error).message || 'Failed to delete selected images.');
    } finally {
      setCleaning(false);
    }
  };

  const handleBatchCleanup = async (opts: { olderThanHours?: number; deleteAll?: boolean }) => {
    const msg = opts.deleteAll
      ? 'Permanently delete ALL visible booking success images in your scope?'
      : `Permanently delete booking success images older than ${opts.olderThanHours} hours?`;
    if (!window.confirm(msg)) return;
    setCleaning(true);
    setError(null);
    setNotice(null);
    try {
      const res = await cleanupBookingCaptures(opts);
      setNotice(`Cleaned ${res.deletedCount} booking success image(s) from database & storage.`);
      setSelectedIds(new Set());
      await loadGallery();
    } catch (err) {
      setError((err as Error).message || 'Failed to clean booking images.');
    } finally {
      setCleaning(false);
    }
  };

  return (
    <section className="glass-card" style={{ padding: 18 }}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 10,
          marginBottom: 14,
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
            <ImageIcon size={17} color="var(--cyan)" />
            Booking Success Gallery ({filtered.length} / {captures.length})
          </h2>
          <p style={{ margin: '3px 0 0', fontSize: 12.5, color: 'var(--text-secondary)' }}>
            Automatic desktop ticket booking captures synced across Seller → Super Seller → Master → Admin → Owner.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <div style={{ position: 'relative' }}>
            <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            <input
              className="input-field"
              style={{ paddingLeft: 30, minWidth: 220 }}
              placeholder="Search PNR, key name, seller…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadGallery()} disabled={loading}>
            <RefreshCw size={13} className={loading ? 'spin' : ''} />
            Refresh
          </button>
        </div>
      </div>

      {captures.length > 0 && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '9px 12px',
            marginBottom: 14,
            borderRadius: 10,
            background: 'rgba(15, 23, 42, 0.5)',
            border: '1px solid rgba(148, 163, 184, 0.16)',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={toggleSelectAllFiltered}
              disabled={filtered.length === 0 || cleaning}
            >
              <CheckSquare size={13} />{' '}
              {filtered.length > 0 && filtered.every((c) => selectedIds.has(c.id))
                ? 'Unselect All'
                : `Select All (${filtered.length})`}
            </button>
            {selectedIds.size > 0 && (
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => void handleDeleteSelected()}
                disabled={cleaning}
              >
                <Trash2 size={13} /> Delete Selected ({selectedIds.size})
              </button>
            )}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void handleBatchCleanup({ olderThanHours: 24 })}
              disabled={cleaning}
            >
              Clean &gt; 24h
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void handleBatchCleanup({ olderThanHours: 48 })}
              disabled={cleaning}
            >
              Clean &gt; 48h
            </button>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => void handleBatchCleanup({ deleteAll: true })}
              disabled={cleaning}
            >
              <Trash2 size={13} /> Delete All ({captures.length})
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="pill pill-danger" style={{ padding: '8px 12px', borderRadius: 10, marginBottom: 12 }}>
          {error}
        </div>
      )}
      {notice && (
        <div className="pill pill-ok" style={{ padding: '8px 12px', borderRadius: 10, marginBottom: 12 }}>
          {notice}
        </div>
      )}

      {loading && captures.length === 0 ? (
        <p style={{ color: 'var(--text-secondary)', fontSize: 13 }}>Loading booking success captures…</p>
      ) : filtered.length === 0 ? (
        <div
          style={{
            padding: 26,
            borderRadius: 'var(--radius-md)',
            border: '1px dashed var(--border-glass)',
            textAlign: 'center',
            color: 'var(--text-secondary)',
            fontSize: 13,
          }}
        >
          No booking success images captured yet for your accessible licenses.
        </div>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
            gap: 14,
          }}
        >
          {filtered.map((cap) => {
            const sum = parseNotes(cap.notes);
            const lic = licenseMap.get(cap.license_id);
            const uploader = cap.uploaded_by ? memberMap.get(cap.uploaded_by) : undefined;
            const chain = resolveHierarchyLabels(cap, sum, lic, memberMap);
            const imgUrl = signedUrls[cap.id];
            const isSelected = selectedIds.has(cap.id);
            return (
              <div
                key={cap.id}
                style={{
                  borderRadius: 'var(--radius-md)',
                  border: isSelected ? '2px solid #0284c7' : '1px solid #cbd5e1',
                  background: 'linear-gradient(165deg, #ffffff 0%, #f0fdf4 55%, #ecfeff 100%)',
                  color: '#0f172a',
                  boxShadow: '0 8px 20px rgba(15, 23, 42, 0.16)',
                  overflow: 'hidden',
                  display: 'flex',
                  flexDirection: 'column',
                }}
              >
                <div
                  style={{
                    position: 'relative',
                    height: 160,
                    background: '#f8fafc',
                    borderBottom: '1px solid #e2e8f0',
                    display: 'grid',
                    placeItems: 'center',
                    overflow: 'hidden',
                  }}
                >
                  <label
                    style={{
                      position: 'absolute',
                      top: 8,
                      left: 8,
                      zIndex: 2,
                      display: 'inline-flex',
                      alignItems: 'center',
                      padding: 4,
                      borderRadius: 6,
                      background: 'rgba(255, 255, 255, 0.92)',
                      border: '1px solid #cbd5e1',
                      boxShadow: '0 1px 4px rgba(15, 23, 42, 0.12)',
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      aria-label={`Select capture ${sum.pnr || cap.id}`}
                      checked={isSelected}
                      onChange={() => toggleSelect(cap.id)}
                    />
                  </label>
                  {imgUrl ? (
                    <img
                      src={imgUrl}
                      alt={`PNR ${sum.pnr || cap.file_name}`}
                      style={{ width: '100%', height: '100%', objectFit: 'cover', cursor: 'pointer' }}
                      onClick={() => setPreviewItem({ cap, summary: sum, url: imgUrl })}
                    />
                  ) : (
                    <span style={{ fontSize: 12, color: '#64748b' }}>Signed preview unavailable</span>
                  )}
                </div>

                <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12, color: '#1e293b' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        padding: '3px 9px',
                        borderRadius: 999,
                        fontSize: 11,
                        fontWeight: 700,
                        background: '#d1fae5',
                        color: '#065f46',
                        border: '1px solid #34d399',
                      }}
                    >
                      PNR: {sum.pnr || 'BOOKED'}
                    </span>
                    {sum.fare && <span style={{ fontWeight: 800, color: '#0369a1' }}>{sum.fare}</span>}
                  </div>
                  <div style={{ fontWeight: 700, fontSize: 13, color: '#0f172a' }}>
                    {sum.ticketName || sum.trainNo || cap.file_name}
                  </div>
                  {(sum.from || sum.to) && (
                    <div style={{ color: '#334155', fontWeight: 500 }}>
                      Route: {sum.from || '—'} → {sum.to || '—'} {sum.trainNo ? `(${sum.trainNo})` : ''}
                    </div>
                  )}
                  <div style={{ color: '#475569' }}>
                    Key: <strong style={{ color: '#0f172a' }}>{sum.keyName || lic?.key_name || sum.keyPrefix || lic?.key_prefix || cap.license_id.slice(0, 8)}</strong>
                  </div>
                  <div style={{ color: '#475569' }}>
                    Seller: <strong style={{ color: '#0f172a' }}>{chain.sellerLabel || `@${formatUsername(uploader?.email) || 'seller'}`}</strong>
                  </div>
                  {chain.adminLabel && (
                    <div style={{ color: '#475569' }}>
                      Admin: <strong style={{ color: '#0369a1' }}>{chain.adminLabel}</strong>
                    </div>
                  )}
                  <div style={{ color: '#64748b', fontSize: 11 }}>
                    Device: {sum.deviceName || 'Desktop'}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4, gap: 6 }}>
                    <span style={{ color: '#64748b', fontSize: 11 }}>
                      {new Date(cap.created_at).toLocaleString()}
                    </span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {imgUrl && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{
                            background: '#e0f2fe',
                            color: '#0369a1',
                            border: '1px solid #7dd3fc',
                          }}
                          onClick={() => setPreviewItem({ cap, summary: sum, url: imgUrl })}
                        >
                          <Eye size={12} /> View
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        disabled={cleaning}
                        title="Delete image"
                        onClick={() => void handleDeleteSelected([cap.id])}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {previewItem && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="glass-card modal-box" style={{ maxWidth: 880 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>
                Booking Success — PNR {previewItem.summary.pnr || 'BOOKED'}
              </h3>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPreviewItem(null)}>
                <X size={15} />
              </button>
            </div>
            <img
              src={previewItem.url}
              alt={`PNR ${previewItem.summary.pnr || 'capture'}`}
              style={{ width: '100%', maxHeight: '72vh', objectFit: 'contain', borderRadius: 10 }}
            />
          </div>
        </div>
      )}
    </section>
  );
}
