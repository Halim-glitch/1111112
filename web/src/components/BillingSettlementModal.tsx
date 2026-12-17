import React, { useEffect, useState } from 'react';
import { Wallet, CheckCircle2, IndianRupee, Receipt, RefreshCw, X } from 'lucide-react';
import { fetchPaymentSettlements, fetchUserBillingSummary, recordUserPayment, setBranchUserRate } from '../lib/api';
import {
  formatUsername,
  ROLE_LABEL_MAP,
  type BillingSummary,
  type MemberBreakdown,
  type PaymentSettlement,
} from '../lib/types';

interface Props {
  member: MemberBreakdown | null;
  onClose: () => void;
  onSuccess: (msg: string) => void;
}

export const BillingSettlementModal: React.FC<Props> = ({ member, onClose, onSuccess }) => {
  const [summary, setSummary] = useState<BillingSummary | null>(member?.billing ?? null);
  const [settlements, setSettlements] = useState<PaymentSettlement[]>([]);
  const [rateInput, setRateInput] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [creditKeysInput, setCreditKeysInput] = useState('');
  const [notesInput, setNotesInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [savingRate, setSavingRate] = useState(false);
  const [savingPay, setSavingPay] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function loadDetails(userId: string) {
    setLoading(true);
    setError('');
    try {
      const [sum, hist] = await Promise.all([
        fetchUserBillingSummary(userId),
        fetchPaymentSettlements(userId),
      ]);
      setSummary(sum);
      setSettlements(hist);
      setRateInput(sum.rate_per_key !== null && sum.rate_per_key !== undefined ? String(sum.rate_per_key) : '');
      if (sum.due_amount > 0) {
        setAmountInput(String(sum.due_amount));
      } else {
        setAmountInput('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load billing summary');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (member) {
      setNotice('');
      setCreditKeysInput('');
      setNotesInput('');
      void loadDetails(member.id);
    }
  }, [member?.id]);

  if (!member) return null;

  const uname = formatUsername(member.email);
  const activeRate = Number(rateInput) > 0 ? Number(rateInput) : Number(summary?.rate_per_key ?? 0);
  const parsedAmount = Number(amountInput) > 0 ? Number(amountInput) : 0;
  const autoKeysPreview = activeRate > 0 && parsedAmount > 0 ? Math.floor(parsedAmount / activeRate) : 0;
  const effectiveKeysPreview =
    creditKeysInput.trim() !== '' && Number.isFinite(Number(creditKeysInput))
      ? Math.max(0, Math.floor(Number(creditKeysInput)))
      : autoKeysPreview;

  async function handleSaveRate(e: React.FormEvent) {
    e.preventDefault();
    if (!member) return;
    setError('');
    setNotice('');
    setSavingRate(true);
    try {
      const numericRate = rateInput.trim() === '' ? null : Number(rateInput);
      if (numericRate !== null && (!Number.isFinite(numericRate) || numericRate < 0)) {
        throw new Error('Enter a valid non-negative rate');
      }
      await setBranchUserRate({
        userId: member.id,
        ratePerKey: numericRate,
        notes: 'Updated via Rate / Mark Paid modal',
      });
      await loadDetails(member.id);
      setNotice(`Per-key rate updated for @${uname}.`);
      onSuccess(`Updated per-key rate for @${uname}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update rate');
    } finally {
      setSavingRate(false);
    }
  }

  async function handleMarkPaid(e: React.FormEvent) {
    e.preventDefault();
    if (!member) return;
    setError('');
    setNotice('');
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError('Enter a payment amount greater than 0.');
      return;
    }
    setSavingPay(true);
    try {
      const overrideKeys =
        creditKeysInput.trim() !== '' ? Math.max(0, Math.floor(Number(creditKeysInput))) : null;
      const res = await recordUserPayment({
        userId: member.id,
        amountPaid: parsedAmount,
        creditKeys: overrideKeys,
        notes: notesInput.trim() || `Marked paid ₹${parsedAmount}`,
      });
      setCreditKeysInput('');
      setNotesInput('');
      await loadDetails(member.id);
      onSuccess(
        `Recorded ₹${res.amount_paid} payment for @${uname} (+${res.keys_credited} keys credited, remaining due ₹${res.new_due_amount})`,
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record payment');
    } finally {
      setSavingPay(false);
    }
  }

  const boxStyle: React.CSSProperties = {
    padding: '10px 12px',
    borderRadius: 10,
    background: 'rgba(15, 23, 42, 0.55)',
    border: '1px solid rgba(148, 163, 184, 0.16)',
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="glass-card modal-box" style={{ maxWidth: 660 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 14 }}>
          <div>
            <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Wallet size={18} color="var(--cyan)" /> Wallet, Rate &amp; Dues — {member.full_name || uname}
            </h3>
            <p style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '4px 0 0' }}>
              @{uname} · {ROLE_LABEL_MAP[member.role]} · Available Balance: <strong>{member.available_quota} keys</strong>
            </p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>

        {loading && !summary ? (
          <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-secondary)' }}>
            <RefreshCw size={16} /> Loading billing summary…
          </div>
        ) : (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))', gap: 10, marginBottom: 14 }}>
              <div style={boxStyle}>
                <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>RATE / KEY</div>
                <div style={{ fontWeight: 700, fontSize: 16, color: 'var(--cyan)', marginTop: 2 }}>
                  {summary?.rate_per_key ? `₹${summary.rate_per_key}` : 'Unset'}
                </div>
              </div>
              <div style={boxStyle}>
                <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>BILLABLE KEYS</div>
                <div style={{ fontWeight: 700, fontSize: 16, marginTop: 2 }}>
                  {summary?.billable_keys_used ?? 0}{' '}
                  <span style={{ fontSize: 11, color: 'var(--text-secondary)', fontWeight: 400 }}>
                    ({summary?.demo_keys_used ?? 0} demo)
                  </span>
                </div>
              </div>
              <div style={boxStyle}>
                <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>INIT + PAID</div>
                <div style={{ fontWeight: 700, fontSize: 16, color: '#6ee7b7', marginTop: 2 }}>
                  ₹{((summary?.initial_balance ?? 0) + (summary?.total_paid ?? 0)).toLocaleString('en-IN')}
                </div>
              </div>
              <div
                style={{
                  ...boxStyle,
                  borderColor: (summary?.due_amount ?? 0) > 0 ? 'rgba(248, 113, 113, 0.45)' : 'rgba(52, 211, 153, 0.35)',
                }}
              >
                <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                  {(summary?.due_amount ?? 0) > 0 ? 'AMOUNT DUE' : 'WALLET CREDIT'}
                </div>
                <div
                  style={{
                    fontWeight: 700,
                    fontSize: 15,
                    color: (summary?.due_amount ?? 0) > 0 ? '#fca5a5' : '#6ee7b7',
                    marginTop: 2,
                  }}
                >
                  {(summary?.due_amount ?? 0) > 0
                    ? `₹${summary!.due_amount.toLocaleString('en-IN')} (${summary!.due_keys} keys)`
                    : `₹${(summary?.wallet_credit_remaining ?? 0).toLocaleString('en-IN')}`}
                </div>
              </div>
            </div>

            {error && (
              <div className="pill pill-danger" style={{ padding: '8px 12px', borderRadius: 10, marginBottom: 12, display: 'block' }}>
                {error}
              </div>
            )}
            {notice && (
              <div className="pill pill-ok" style={{ padding: '8px 12px', borderRadius: 10, marginBottom: 12, display: 'block' }}>
                {notice}
              </div>
            )}

            <form
              onSubmit={handleSaveRate}
              style={{
                ...boxStyle,
                marginBottom: 12,
                display: 'flex',
                gap: 10,
                alignItems: 'flex-end',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ flex: 1, minWidth: 180 }}>
                <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>
                  <IndianRupee size={12} style={{ verticalAlign: 'middle' }} /> Per-Key Rate (INR ₹)
                </label>
                <input
                  className="input-field"
                  type="number"
                  min={0}
                  step="0.01"
                  value={rateInput}
                  onChange={(e) => setRateInput(e.target.value)}
                  placeholder="Enter custom rate per key"
                />
              </div>
              <button type="submit" className="btn btn-secondary btn-sm" disabled={savingRate}>
                {savingRate ? 'Saving…' : 'Update Rate'}
              </button>
            </form>

            <form onSubmit={handleMarkPaid} style={{ ...boxStyle, padding: 14, marginBottom: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 8, flexWrap: 'wrap' }}>
                <div style={{ fontWeight: 600, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <CheckCircle2 size={16} color="#34d399" /> Mark Paid &amp; Credit Key Balance
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setCreditKeysInput('0')}
                    title="Clear pending due without adding extra keys"
                  >
                    Settle Due Only (0 keys)
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setCreditKeysInput('')}
                    title="Auto-credit keys based on payment ÷ rate"
                  >
                    Auto Top Up (+{autoKeysPreview})
                  </button>
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
                <div>
                  <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>
                    Amount Paid (₹)
                  </label>
                  <input
                    className="input-field"
                    type="number"
                    min={1}
                    step="0.01"
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    placeholder="e.g. 10000"
                    required
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>
                    Keys to Credit (auto: {autoKeysPreview})
                  </label>
                  <input
                    className="input-field"
                    type="number"
                    min={0}
                    value={creditKeysInput}
                    onChange={(e) => setCreditKeysInput(e.target.value)}
                    placeholder={autoKeysPreview > 0 ? `Auto: ${autoKeysPreview} keys` : '0 (set rate or override)'}
                  />
                </div>
              </div>
              <div style={{ marginBottom: 10 }}>
                <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>
                  Payment Note (optional)
                </label>
                <input
                  className="input-field"
                  type="text"
                  value={notesInput}
                  onChange={(e) => setNotesInput(e.target.value)}
                  placeholder="e.g. UPI Ref #1234 / Cash settled"
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  Adds <strong>+{effectiveKeysPreview}</strong> key{effectiveKeysPreview === 1 ? '' : 's'} to @{uname}&apos;s balance and settles ₹{parsedAmount || 0}.
                </span>
                <button type="submit" className="btn btn-primary btn-sm" disabled={savingPay}>
                  {savingPay ? 'Settling…' : 'Mark Paid & Top Up'}
                </button>
              </div>
            </form>

            <div>
              <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Receipt size={14} color="#a78bfa" /> Recent Payment Settlements ({settlements.length})
              </div>
              <div style={{ maxHeight: 140, overflowY: 'auto', display: 'grid', gap: 6 }}>
                {settlements.length === 0 ? (
                  <p style={{ fontSize: 12, color: 'var(--text-secondary)', margin: 0 }}>No recorded settlements yet.</p>
                ) : (
                  settlements.map((s) => (
                    <div
                      key={s.id}
                      style={{
                        ...boxStyle,
                        padding: '7px 10px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 8,
                        fontSize: 12,
                      }}
                    >
                      <span>
                        <strong style={{ color: '#6ee7b7' }}>₹{Number(s.amount_paid).toLocaleString('en-IN')}</strong> ·{' '}
                        +{s.keys_credited} keys @ ₹{s.rate_applied || 0}{' '}
                        {s.notes ? <span style={{ color: 'var(--text-secondary)' }}>— {s.notes}</span> : null}
                      </span>
                      <span style={{ color: 'var(--text-secondary)' }}>{new Date(s.created_at).toLocaleString()}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
