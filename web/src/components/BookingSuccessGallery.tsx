import { useCallback, useEffect, useMemo, useState } from 'react';
import { Eye, Image as ImageIcon, RefreshCw, Search, X } from 'lucide-react';
import { fetchBookingSuccessCaptures, getSignedCaptureUrlsBatch } from '../lib/api';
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
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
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
      return (
        (sum.pnr ?? '').toLowerCase().includes(q) ||
        (sum.ticketName ?? '').toLowerCase().includes(q) ||
        (sum.trainNo ?? '').toLowerCase().includes(q) ||
        (sum.from ?? '').toLowerCase().includes(q) ||
        (sum.to ?? '').toLowerCase().includes(q) ||
        (lic?.key_name ?? '').toLowerCase().includes(q) ||
        (lic?.key_prefix ?? '').toLowerCase().includes(q) ||
        formatUsername(uploader?.email).toLowerCase().includes(q)
      );
    });
  }, [captures, search, licenseMap, memberMap]);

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

      {error && (
        <div className="pill pill-danger" style={{ padding: '8px 12px', borderRadius: 10, marginBottom: 12 }}>
          {error}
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
            const imgUrl = signedUrls[cap.id];
            return (
              <div
                key={cap.id}
                style={{
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--border-glass)',
                  background: 'rgba(15, 23, 42, 0.72)',
                  overflow: 'hidden',
                  display: 'flex',
                  flexDirection: 'column',
                }}
              >
                <div
                  style={{
                    height: 160,
                    background: 'rgba(2, 6, 23, 0.85)',
                    display: 'grid',
                    placeItems: 'center',
                    overflow: 'hidden',
                  }}
                >
                  {imgUrl ? (
                    <img
                      src={imgUrl}
                      alt={`PNR ${sum.pnr || cap.file_name}`}
                      style={{ width: '100%', height: '100%', objectFit: 'cover', cursor: 'pointer' }}
                      onClick={() => setPreviewItem({ cap, summary: sum, url: imgUrl })}
                    />
                  ) : (
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Signed preview unavailable</span>
                  )}
                </div>

                <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <span className="pill pill-ok">PNR: {sum.pnr || 'BOOKED'}</span>
                    {sum.fare && <span style={{ fontWeight: 700, color: 'var(--cyan)' }}>{sum.fare}</span>}
                  </div>
                  <div style={{ fontWeight: 700, fontSize: 13 }}>
                    {sum.ticketName || sum.trainNo || cap.file_name}
                  </div>
                  {(sum.from || sum.to) && (
                    <div style={{ color: 'var(--text-secondary)' }}>
                      Route: {sum.from || '—'} → {sum.to || '—'} {sum.trainNo ? `(${sum.trainNo})` : ''}
                    </div>
                  )}
                  <div style={{ color: 'var(--text-secondary)' }}>
                    Key: <strong>{lic?.key_name || lic?.key_prefix || cap.license_id.slice(0, 8)}</strong>
                  </div>
                  <div style={{ color: 'var(--text-secondary)' }}>
                    User: <strong>@{formatUsername(uploader?.email) || 'seller'}</strong> • {sum.deviceName || 'Desktop'}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
                    <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>
                      {new Date(cap.created_at).toLocaleString()}
                    </span>
                    {imgUrl && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setPreviewItem({ cap, summary: sum, url: imgUrl })}
                      >
                        <Eye size={12} /> View
                      </button>
                    )}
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
