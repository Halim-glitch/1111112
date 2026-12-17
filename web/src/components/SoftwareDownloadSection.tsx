import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Check, Copy, Download, RefreshCw, Shield, Terminal } from 'lucide-react';
import { fetchLatestRelease } from '../lib/api';
import type { AppRelease } from '../lib/types';

function formatBytes(bytes: number | null): string {
  if (!bytes || bytes <= 0) return '—';
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('en-IN', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function SoftwareDownloadSection() {
  const [release, setRelease] = useState<AppRelease | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedSha, setCopiedSha] = useState(false);

  const loadRelease = useCallback(async (isManualCheck = false) => {
    if (isManualCheck) {
      setChecking(true);
      setStatusMessage(null);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const latest = await fetchLatestRelease('stable');
      setRelease(latest);
      if (isManualCheck) {
        setStatusMessage(
          latest
            ? `Verified latest published release v${latest.version} at ${new Date().toLocaleTimeString()}.`
            : 'No published release is currently available.',
        );
      }
    } catch (err) {
      setError((err as Error).message || 'Could not retrieve release metadata.');
    } finally {
      setLoading(false);
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void loadRelease(false);
  }, [loadRelease]);

  const handleCopySha = async () => {
    if (!release?.sha256) return;
    await navigator.clipboard.writeText(release.sha256);
    setCopiedSha(true);
    setTimeout(() => setCopiedSha(false), 1800);
  };

  return (
    <section
      className="glass-card"
      style={{
        width: '100%',
        maxWidth: 520,
        padding: '22px 24px',
        borderColor: 'rgba(168, 85, 247, 0.28)',
      }}
      aria-labelledby="desktop-software-heading"
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div
            style={{
              width: 34,
              height: 34,
              borderRadius: 10,
              display: 'grid',
              placeItems: 'center',
              background: 'rgba(0, 229, 255, 0.12)',
              border: '1px solid rgba(0, 229, 255, 0.3)',
              color: 'var(--cyan)',
            }}
          >
            <Terminal size={17} />
          </div>
          <div>
            <h2
              id="desktop-software-heading"
              style={{ margin: 0, fontSize: 13.5, fontWeight: 800, letterSpacing: '0.09em' }}
            >
              TATKAL PRO DESKTOP SOFTWARE
            </h2>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
              Signed Windows Installer Distribution
            </div>
          </div>
        </div>

        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => void loadRelease(true)}
          disabled={checking || loading}
        >
          <RefreshCw size={13} />
          {checking ? 'Checking…' : 'Check for updates'}
        </button>
      </div>

      {loading ? (
        <p style={{ margin: '10px 0 0', fontSize: 13, color: 'var(--text-secondary)' }}>
          Loading published release metadata…
        </p>
      ) : error ? (
        <div className="pill pill-danger" style={{ padding: '8px 12px', borderRadius: 10, display: 'flex' }}>
          <AlertTriangle size={14} />
          <span>{error}</span>
        </div>
      ) : !release ? (
        <div
          style={{
            padding: '14px 16px',
            borderRadius: 'var(--radius-md)',
            background: 'rgba(15, 23, 42, 0.7)',
            border: '1px solid var(--border-glass)',
            fontSize: 13,
            color: 'var(--text-secondary)',
          }}
        >
          No published installer release is available yet. An Owner must publish a verified build from the Release Management console.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {release.is_mandatory && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '9px 12px',
                borderRadius: 10,
                background: 'rgba(245, 158, 11, 0.13)',
                border: '1px solid rgba(245, 158, 11, 0.38)',
                color: '#fcd34d',
                fontSize: 12.5,
                fontWeight: 600,
              }}
            >
              <AlertTriangle size={15} />
              <span>
                Mandatory Update Required
                {release.min_supported_version ? ` (Minimum supported: v${release.min_supported_version})` : ''}
              </span>
            </div>
          )}

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
              gap: 10,
              padding: 12,
              borderRadius: 'var(--radius-md)',
              background: 'rgba(8, 12, 22, 0.72)',
              border: '1px solid var(--border-glass)',
              fontSize: 12.5,
            }}
          >
            <div>
              <div style={{ color: 'var(--text-muted)', fontSize: 11, fontWeight: 700 }}>LATEST VERSION</div>
              <div style={{ fontWeight: 800, color: 'var(--cyan)', marginTop: 2 }}>v{release.version}</div>
            </div>
            <div>
              <div style={{ color: 'var(--text-muted)', fontSize: 11, fontWeight: 700 }}>RELEASE CHANNEL</div>
              <div style={{ fontWeight: 700, textTransform: 'uppercase', marginTop: 2 }}>{release.release_channel}</div>
            </div>
            <div>
              <div style={{ color: 'var(--text-muted)', fontSize: 11, fontWeight: 700 }}>RELEASE DATE</div>
              <div style={{ fontWeight: 600, marginTop: 2 }}>{formatDate(release.published_at)}</div>
            </div>
            <div>
              <div style={{ color: 'var(--text-muted)', fontSize: 11, fontWeight: 700 }}>MIN SUPPORTED VERSION</div>
              <div style={{ fontWeight: 600, marginTop: 2 }}>
                {release.min_supported_version ? `v${release.min_supported_version}` : 'All versions'}
              </div>
            </div>
          </div>

          {release.release_notes && (
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              <strong style={{ color: 'var(--text-primary)', fontSize: 11.5, letterSpacing: '0.05em' }}>
                RELEASE NOTES:
              </strong>{' '}
              {release.release_notes}
            </div>
          )}

          <div
            style={{
              padding: '10px 12px',
              borderRadius: 'var(--radius-sm)',
              background: 'rgba(6, 10, 18, 0.85)',
              border: '1px solid rgba(148, 163, 184, 0.14)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
              <span style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <Shield size={12} /> INSTALLER SHA-256 ({formatBytes(release.file_size)})
              </span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void handleCopySha()} style={{ padding: '2px 8px', fontSize: 11 }}>
                {copiedSha ? <Check size={12} /> : <Copy size={12} />}
                {copiedSha ? 'Copied' : 'Copy'}
              </button>
            </div>
            <div className="mono" style={{ fontSize: 11, color: '#cbd5e1', wordBreak: 'break-all' }}>
              {release.sha256}
            </div>
          </div>

          <a
            href={release.download_url}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-primary"
            style={{ width: '100%' }}
          >
            <Download size={16} />
            Download .EXE ({release.file_name})
          </a>
        </div>
      )}

      {statusMessage && (
        <p style={{ margin: '10px 0 0', fontSize: 12, color: 'var(--cyan)' }}>{statusMessage}</p>
      )}
    </section>
  );
}
