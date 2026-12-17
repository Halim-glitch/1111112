import React, { useCallback, useEffect, useState } from 'react';
import { Download, ExternalLink, FileImage, Upload, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { fetchEvidenceForLicense, getEvidenceSignedDownloadUrl, uploadLicenseEvidence } from '../lib/api';
import type { ImageCapture, LicenseKey } from '../lib/types';

export function EvidenceModal({
  license,
  onClose,
}: {
  license: LicenseKey;
  onClose: () => void;
}) {
  const { profile } = useAuth();
  const canSeePnr = profile?.role === 'owner' || profile?.role === 'admin';
  const [items, setItems] = useState<ImageCapture[]>([]);
  const [loading, setLoading] = useState(true);
  const [captureType, setCaptureType] = useState<ImageCapture['capture_type']>('verification_screenshot');
  const [notes, setNotes] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signedPreview, setSignedPreview] = useState<{ name: string; url: string; contentType: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchEvidenceForLicense(license.id);
      setItems(list);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [license.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      await uploadLicenseEvidence({
        licenseId: license.id,
        file,
        captureType,
        notes,
      });
      setFile(null);
      setNotes('');
      await load();
    } catch (err) {
      setError((err as Error).message || 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleViewSigned = async (cap: ImageCapture) => {
    setError(null);
    try {
      const url = await getEvidenceSignedDownloadUrl(license.id, cap.id);
      const displayName = canSeePnr ? cap.file_name : 'evidence-capture';
      setSignedPreview({ name: displayName, url, contentType: cap.content_type });
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleDownloadSigned = async (cap: ImageCapture) => {
    setError(null);
    try {
      const url = await getEvidenceSignedDownloadUrl(license.id, cap.id);
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Download failed (${res.status})`);
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = canSeePnr ? cap.file_name : `evidence-${cap.id.slice(0, 6)}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 2500);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="evidence-modal-title">
      <div className="glass-card modal-box">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
          <div>
            <h3 id="evidence-modal-title" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              <FileImage size={18} color="var(--cyan)" />
              License Evidence — <span className="mono">{license.key_prefix}</span>
            </h3>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
              Private bucket (`humera-license-evidence`) • Branch-authorized signed URLs only
            </div>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>

        <form
          onSubmit={handleUpload}
          style={{
            padding: 14,
            borderRadius: 'var(--radius-md)',
            background: 'rgba(8, 12, 22, 0.72)',
            border: '1px solid var(--border-glass)',
            display: 'grid',
            gap: 10,
            marginBottom: 16,
          }}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
                Capture Type
              </label>
              <select
                className="input-field"
                value={captureType}
                onChange={(e) => setCaptureType(e.target.value as ImageCapture['capture_type'])}
              >
                <option value="verification_screenshot">Verification Screenshot</option>
                <option value="activation_evidence">Activation Evidence</option>
                <option value="failure_evidence">Failure Evidence</option>
                <option value="device_record">Device Record</option>
                <option value="note_attachment">Note Attachment</option>
              </select>
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
                File (PNG, JPEG, WebP, PDF, TXT — max 10 MB)
              </label>
              <input
                className="input-field"
                type="file"
                accept="image/png,image/jpeg,image/webp,application/pdf,text/plain"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </div>
          </div>
          <div>
            <input
              className="input-field"
              type="text"
              placeholder="Optional evidence notes…"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" className="btn btn-primary btn-sm" disabled={!file || uploading}>
              <Upload size={14} />
              {uploading ? 'Uploading…' : 'Upload Private Evidence'}
            </button>
          </div>
        </form>

        {error && <div className="pill pill-danger" style={{ padding: '8px 12px', borderRadius: 10, marginBottom: 12 }}>{error}</div>}

        {signedPreview && (
          <div
            style={{
              marginBottom: 14,
              padding: 12,
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border-cyan)',
              background: 'rgba(0, 229, 255, 0.06)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <strong style={{ fontSize: 12.5 }}>Signed Preview (expires in 120s): {signedPreview.name}</strong>
              <a href={signedPreview.url} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm">
                <ExternalLink size={13} /> Open
              </a>
            </div>
            {signedPreview.contentType.startsWith('image/') && (
              <img
                src={signedPreview.url}
                alt={signedPreview.name}
                style={{ maxWidth: '100%', maxHeight: 280, borderRadius: 8, display: 'block' }}
              />
            )}
          </div>
        )}

        {loading ? (
          <p style={{ color: 'var(--text-secondary)', fontSize: 13 }}>Loading evidence records…</p>
        ) : items.length === 0 ? (
          <p style={{ color: 'var(--text-secondary)', fontSize: 13 }}>No evidence attached to this license yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>File</th>
                  <th>Type</th>
                  <th>Size</th>
                  <th>Notes</th>
                  <th>Created</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {items.map((cap) => (
                  <tr key={cap.id}>
                    <td className="mono" style={{ fontSize: 12 }}>{cap.file_name}</td>
                    <td><span className="pill pill-purple">{cap.capture_type}</span></td>
                    <td>{(cap.file_size / 1024).toFixed(1)} KB</td>
                    <td style={{ color: 'var(--text-secondary)' }}>{cap.notes || '—'}</td>
                    <td style={{ fontSize: 12 }}>{new Date(cap.created_at).toLocaleString()}</td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => void handleViewSigned(cap)}>
                          View Signed URL
                        </button>
                        <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleDownloadSigned(cap)}>
                          <Download size={12} /> Download
                        </button>
                      </div>
                    </td>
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
