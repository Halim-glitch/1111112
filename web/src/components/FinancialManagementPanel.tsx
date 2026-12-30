import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  History,
  IndianRupee,
  Printer,
  RotateCcw,
  Search,
  Smartphone,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import {
  fetchCollectionFollowups,
  fetchFinancialAuditLogs,
  fetchFinancialTransactions,
  recordFinancialTransaction,
  reverseFinancialTransaction,
  saveCollectionFollowup,
  updateFinancialTransactionStatus,
} from '../lib/api';
import {
  type AppRole,
  type BillingSummary,
  type CollectionFollowup,
  type FinancialAuditLog,
  type FinancialPaymentMethod,
  type FinancialTransaction,
  type FinancialTxStatus,
  formatUsername,
  type MemberBreakdown,
  type PaymentSettlement,
  type Profile,
  ROLE_LABEL_MAP,
} from '../lib/types';

function escapeCsvCell(val: unknown): string {
  const s = String(val ?? '').replace(/"/g, '""');
  return `"${s}"`;
}

function agingBucketLabel(days: number): { label: string; pillClass: string } {
  if (days <= 7) return { label: '0–7 Days', pillClass: 'pill-ok' };
  if (days <= 15) return { label: '8–15 Days', pillClass: 'pill-cyan' };
  if (days <= 30) return { label: '16–30 Days', pillClass: 'pill-warn' };
  return { label: '30+ Days', pillClass: 'pill-danger' };
}

function statusBadge(status: FinancialTxStatus) {
  if (status === 'completed') return <span className="pill pill-ok"><CheckCircle2 size={11} /> Completed</span>;
  if (status === 'pending') return <span className="pill pill-warn"><Clock size={11} /> Pending</span>;
  if (status === 'rejected') return <span className="pill pill-danger"><XCircle size={11} /> Rejected</span>;
  if (status === 'reversed') return <span className="pill pill-purple"><RotateCcw size={11} /> Reversed</span>;
  return <span className="pill"><X size={11} /> Cancelled</span>;
}

export function FinancialManagementPanel({
  role,
  currentProfile,
  members,
  settlements,
  ownBilling,
  onChanged,
  onOpenMarkPaid,
}: {
  role: AppRole;
  currentProfile: Profile | null;
  members: MemberBreakdown[];
  settlements: PaymentSettlement[];
  ownBilling?: BillingSummary | null;
  onChanged: () => Promise<void> | void;
  onOpenMarkPaid?: (member: MemberBreakdown) => void;
}) {
  const [subTab, setSubTab] = useState<'transactions' | 'entry' | 'dues' | 'reports'>('transactions');
  const [transactions, setTransactions] = useState<FinancialTransaction[]>([]);
  const [auditLogs, setAuditLogs] = useState<FinancialAuditLog[]>([]);
  const [followups, setFollowups] = useState<CollectionFollowup[]>([]);
  const [ledgerMigrated, setLedgerMigrated] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Payment entry form state (Manual Cash/UPI/Other — no QR/gateway)
  const [paidBy, setPaidBy] = useState('');
  const [receivedBy, setReceivedBy] = useState('');
  const [amount, setAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<FinancialPaymentMethod>('UPI');
  const [referenceUtr, setReferenceUtr] = useState('');
  const [notes, setNotes] = useState('');
  const [entryStatus, setEntryStatus] = useState<'completed' | 'pending'>(role === 'seller' ? 'pending' : 'completed');
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [paymentTime, setPaymentTime] = useState(() => new Date().toTimeString().slice(0, 5));
  const [submitting, setSubmitting] = useState(false);

  // Transaction history filters
  const [search, setSearch] = useState('');
  const [datePreset, setDatePreset] = useState<'all' | 'today' | 'yesterday' | '7d' | '30d' | 'custom'>('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [methodFilter, setMethodFilter] = useState<'all' | FinancialPaymentMethod>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | FinancialTxStatus>('all');
  const [partyFilter, setPartyFilter] = useState('all');
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 15;

  // Modals: Reversal, Audit Trail, Follow-up, Receipt Print
  const [reverseTarget, setReverseTarget] = useState<FinancialTransaction | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [auditTarget, setAuditTarget] = useState<FinancialTransaction | null>(null);
  const [followupTarget, setFollowupTarget] = useState<MemberBreakdown | null>(null);
  const [followupNote, setFollowupNote] = useState('');
  const [followupDate, setFollowupDate] = useState('');
  const [receiptTarget, setReceiptTarget] = useState<FinancialTransaction | null>(null);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  const memberMap = useMemo(() => {
    const m = new Map<string, { id: string; email: string; full_name: string; role: AppRole; parent_id: string | null }>();
    if (currentProfile) {
      m.set(currentProfile.id, {
        id: currentProfile.id,
        email: currentProfile.email,
        full_name: currentProfile.full_name,
        role: currentProfile.role,
        parent_id: currentProfile.parent_id,
      });
    }
    for (const mem of members) {
      m.set(mem.id, {
        id: mem.id,
        email: mem.email,
        full_name: mem.full_name,
        role: mem.role,
        parent_id: mem.parent_id,
      });
    }
    return m;
  }, [currentProfile, members]);

  const loadLedger = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [txRes, logsRes, fuRes] = await Promise.all([
        fetchFinancialTransactions(settlements, memberMap),
        fetchFinancialAuditLogs(),
        fetchCollectionFollowups(),
      ]);
      setTransactions(txRes.rows);
      setLedgerMigrated(txRes.ledgerMigrated);
      setAuditLogs(logsRes);
      setFollowups(fuRes);
    } catch (err) {
      setError((err as Error).message || 'Failed to load financial ledger.');
    } finally {
      setLoading(false);
    }
  }, [settlements, memberMap]);

  useEffect(() => {
    void loadLedger();
  }, [loadLedger]);

  // Default sender / receiver for manual payment form
  useEffect(() => {
    if (!currentProfile) return;
    if (role === 'seller') {
      setPaidBy(currentProfile.id);
      if (currentProfile.parent_id) setReceivedBy(currentProfile.parent_id);
      setEntryStatus('pending');
    } else {
      if (!receivedBy) setReceivedBy(currentProfile.id);
      const firstChild = members.find((m) => m.id !== currentProfile.id && m.role !== 'owner');
      if (!paidBy && firstChild) setPaidBy(firstChild.id);
    }
  }, [currentProfile, role, members, paidBy, receivedBy]);

  const partyOptions = useMemo(() => {
    const arr = Array.from(memberMap.values());
    return arr.sort((a, b) => a.full_name.localeCompare(b.full_name));
  }, [memberMap]);

  const filteredTransactions = useMemo(() => {
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);
    const yest = new Date(now.getTime() - 86400000).toISOString().slice(0, 10);
    const q = search.trim().toLowerCase();
    const minA = minAmount.trim() !== '' ? Number(minAmount) : null;
    const maxA = maxAmount.trim() !== '' ? Number(maxAmount) : null;

    return transactions.filter((tx) => {
      if (methodFilter !== 'all' && tx.payment_method !== methodFilter) return false;
      if (statusFilter !== 'all' && tx.status !== statusFilter) return false;
      if (partyFilter !== 'all' && tx.paid_by !== partyFilter && tx.received_by !== partyFilter) return false;
      if (minA !== null && Number.isFinite(minA) && Number(tx.amount) < minA) return false;
      if (maxA !== null && Number.isFinite(maxA) && Number(tx.amount) > maxA) return false;

      const dStr = tx.payment_date || String(tx.created_at || '').slice(0, 10);
      if (datePreset === 'today' && dStr !== todayStr) return false;
      if (datePreset === 'yesterday' && dStr !== yest) return false;
      if (datePreset === '7d' && (now.getTime() - new Date(tx.created_at).getTime()) > 7 * 86400000) return false;
      if (datePreset === '30d' && (now.getTime() - new Date(tx.created_at).getTime()) > 30 * 86400000) return false;
      if (datePreset === 'custom') {
        if (customFrom && dStr < customFrom) return false;
        if (customTo && dStr > customTo) return false;
      }

      if (q) {
        const sProf = memberMap.get(tx.paid_by);
        const rProf = memberMap.get(tx.received_by);
        const hay = [
          tx.txn_code,
          tx.reference_utr,
          tx.notes,
          tx.payment_method,
          tx.status,
          sProf ? formatUsername(sProf.email) : '',
          sProf?.full_name || '',
          rProf ? formatUsername(rProf.email) : '',
          rProf?.full_name || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [transactions, methodFilter, statusFilter, partyFilter, minAmount, maxAmount, datePreset, customFrom, customTo, search, memberMap]);

  const totalPages = Math.max(1, Math.ceil(filteredTransactions.length / pageSize));
  const pagedTransactions = filteredTransactions.slice((page - 1) * pageSize, page * pageSize);

  const summaryMetrics = useMemo(() => {
    const todayStr = new Date().toISOString().slice(0, 10);
    let totalReceived = 0;
    let totalPaid = 0;
    let todayCollections = 0;
    let pendingAmount = 0;
    let pendingCount = 0;
    let cashTotal = 0;
    let upiTotal = 0;
    let otherTotal = 0;

    for (const tx of transactions) {
      const amt = Number(tx.amount || 0);
      if (tx.status === 'pending') {
        pendingAmount += amt;
        pendingCount += 1;
      }
      if (tx.status === 'completed' && tx.txn_type === 'payment') {
        if (role === 'owner' || (currentProfile && tx.received_by === currentProfile.id)) {
          totalReceived += amt;
        }
        if (currentProfile && tx.paid_by === currentProfile.id) totalPaid += amt;
        if (role === 'owner' || (currentProfile && tx.received_by === currentProfile.id)) {
          if ((tx.payment_date || String(tx.created_at).slice(0, 10)) === todayStr) {
            todayCollections += amt;
          }
        }
        if (tx.payment_method === 'Cash') cashTotal += amt;
        else if (tx.payment_method === 'UPI') upiTotal += amt;
        else otherTotal += amt;
      }
    }
    return { totalReceived, totalPaid, todayCollections, pendingAmount, pendingCount, cashTotal, upiTotal, otherTotal };
  }, [transactions, currentProfile, role]);

  const dueAgingRows = useMemo(() => {
    const nowMs = Date.now();
    return members
      .filter((m) => m.role !== 'owner' && m.id !== currentProfile?.id)
      .map((m) => {
        const lastTx = transactions.find(
          (tx) => tx.paid_by === m.id && tx.status === 'completed' && tx.txn_type === 'payment',
        );
        const refMs = lastTx ? new Date(lastTx.created_at).getTime() : new Date(m.created_at).getTime();
        const daysPending = Math.max(0, Math.floor((nowMs - refMs) / 86400000));
        const dueAmount = Number(m.billing?.due_amount ?? 0);
        const latestFollowup = followups.find((f) => f.account_id === m.id) || null;
        return {
          member: m,
          dueAmount,
          daysPending,
          aging: agingBucketLabel(daysPending),
          lastTx,
          latestFollowup,
        };
      })
      .sort((a, b) => b.dueAmount - a.dueAmount || b.daysPending - a.daysPending);
  }, [members, transactions, followups, currentProfile]);

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const numAmount = Number(amount);
    if (!paidBy || !receivedBy) {
      setError('Select both Paid By (sender) and Received By (receiver) accounts.');
      return;
    }
    if (paidBy === receivedBy) {
      setError('Sender and receiver accounts must be different.');
      return;
    }
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      setError('Enter a valid payment amount greater than 0.');
      return;
    }
    setSubmitting(true);
    try {
      const idemKey = `ui-${paidBy}-${receivedBy}-${numAmount}-${paymentMethod}-${paymentDate}-${Math.floor(Date.now() / 10000)}`;
      const res = await recordFinancialTransaction({
        paidBy,
        receivedBy,
        amount: numAmount,
        paymentMethod,
        referenceUtr: referenceUtr.trim(),
        notes: notes.trim(),
        status: entryStatus,
        paymentDate,
        paymentTime: paymentTime ? `${paymentTime}:00` : undefined,
        idempotencyKey: idemKey,
      });
      setAmount('');
      setReferenceUtr('');
      setNotes('');
      setNotice(
        res.duplicate_prevented
          ? 'Duplicate payment detected — existing transaction preserved.'
          : `Payment of ₹${numAmount.toLocaleString('en-IN')} (${paymentMethod}) recorded as ${entryStatus.toUpperCase()}.`,
      );
      await onChanged();
      await loadLedger();
      setSubTab('transactions');
    } catch (err) {
      setError((err as Error).message || 'Could not record payment.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (tx: FinancialTransaction, newStatus: 'completed' | 'rejected' | 'cancelled') => {
    setActionBusyId(tx.id);
    setError(null);
    setNotice(null);
    try {
      await updateFinancialTransactionStatus(tx.id, newStatus, `Updated to ${newStatus} from Financial Ledger`);
      setNotice(`Transaction ${tx.txn_code} marked ${newStatus.toUpperCase()}.`);
      await onChanged();
      await loadLedger();
    } catch (err) {
      setError((err as Error).message || 'Failed to update transaction status.');
    } finally {
      setActionBusyId(null);
    }
  };

  const handleConfirmReverse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reverseTarget) return;
    setActionBusyId(reverseTarget.id);
    setError(null);
    try {
      await reverseFinancialTransaction(reverseTarget.id, reverseReason);
      setNotice(`Reversed ${reverseTarget.txn_code} cleanly with full audit trail.`);
      setReverseTarget(null);
      setReverseReason('');
      await onChanged();
      await loadLedger();
    } catch (err) {
      setError((err as Error).message || 'Could not reverse transaction.');
    } finally {
      setActionBusyId(null);
    }
  };

  const handleSaveFollowup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!followupTarget) return;
    setError(null);
    try {
      await saveCollectionFollowup(followupTarget.id, followupNote, followupDate || undefined);
      setNotice(`Saved collection follow-up note for @${formatUsername(followupTarget.email)}.`);
      setFollowupTarget(null);
      setFollowupNote('');
      setFollowupDate('');
      await loadLedger();
    } catch (err) {
      setError((err as Error).message || 'Could not save follow-up note.');
    }
  };

  const handleExportCsv = () => {
    const headers = ['Txn ID', 'Date', 'Time', 'Paid By', 'Sender Role', 'Received By', 'Receiver Role', 'Amount', 'Method', 'Reference/UTR', 'Status', 'Notes'];
    const lines = [headers.map(escapeCsvCell).join(',')];
    for (const tx of filteredTransactions) {
      const sProf = memberMap.get(tx.paid_by);
      const rProf = memberMap.get(tx.received_by);
      lines.push(
        [
          tx.txn_code,
          tx.payment_date,
          tx.payment_time,
          sProf ? `@${formatUsername(sProf.email)} (${sProf.full_name})` : tx.paid_by,
          tx.sender_role,
          rProf ? `@${formatUsername(rProf.email)} (${rProf.full_name})` : tx.received_by,
          tx.receiver_role,
          tx.amount,
          tx.payment_method,
          tx.reference_utr,
          tx.status,
          tx.notes,
        ]
          .map(escapeCsvCell)
          .join(','),
      );
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tatkal-pro-transactions-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {!ledgerMigrated && (
        <div
          className="glass-card portal-notice-card portal-notice-due"
          style={{
            padding: '10px 14px',
            borderRadius: 10,
            fontSize: 12.5,
            lineHeight: 1.45,
            whiteSpace: 'normal',
            overflowWrap: 'anywhere',
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <AlertTriangle size={15} />
            <span>
              Live DB running in legacy <code>payment_settlements</code> compatibility mode. Apply{' '}
              <code>supabase/migrations/202612300001_tatkal_pro_financial_ledger.sql</code> to enable Cash/UPI pending approvals, reversals &amp; follow-ups.
            </span>
          </span>
        </div>
      )}

      {error && <div className="pill pill-danger" style={{ padding: '9px 14px', borderRadius: 10 }}>{error}</div>}
      {notice && <div className="pill pill-ok" style={{ padding: '9px 14px', borderRadius: 10 }}>{notice}</div>}

      <div className="stat-grid">
        <div className="stat-tile owner-card-emerald">
          <div className="stat-label">Today&apos;s Collections</div>
          <div className="stat-value" style={{ color: 'var(--ok)' }}>₹{summaryMetrics.todayCollections.toLocaleString('en-IN')}</div>
          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
            Cash ₹{summaryMetrics.cashTotal.toLocaleString('en-IN')} • UPI ₹{summaryMetrics.upiTotal.toLocaleString('en-IN')}
          </div>
        </div>
        <div className="stat-tile owner-card-indigo">
          <div className="stat-label">{role === 'seller' ? 'Total Money Paid' : 'Total Received'}</div>
          <div className="stat-value" style={{ color: '#4f46e5' }}>
            ₹{(role === 'seller' ? summaryMetrics.totalPaid : summaryMetrics.totalReceived).toLocaleString('en-IN')}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
            {transactions.length} ledger transaction(s)
          </div>
        </div>
        <div className="stat-tile owner-card-amber">
          <div className="stat-label">Pending Approval</div>
          <div className="stat-value" style={{ color: summaryMetrics.pendingCount > 0 ? 'var(--warn)' : 'var(--ok)' }}>
            ₹{summaryMetrics.pendingAmount.toLocaleString('en-IN')}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
            {summaryMetrics.pendingCount} pending transaction(s)
          </div>
        </div>
        {ownBilling && (
          <div className={`stat-tile ${ownBilling.due_amount > 0 ? 'owner-card-rose' : 'owner-card-cyan'}`}>
            <div className="stat-label">{ownBilling.due_amount > 0 ? 'My Pending Due' : 'My Wallet Credit'}</div>
            <div className="stat-value" style={{ color: ownBilling.due_amount > 0 ? 'var(--danger)' : 'var(--cyan)' }}>
              ₹{(ownBilling.due_amount > 0 ? ownBilling.due_amount : ownBilling.wallet_credit_remaining).toLocaleString('en-IN')}
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
              Gross ₹{ownBilling.gross_usage_amount.toLocaleString('en-IN')} • Paid ₹{(ownBilling.initial_balance + ownBilling.total_paid).toLocaleString('en-IN')}
            </div>
          </div>
        )}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className={`btn btn-sm ${subTab === 'transactions' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setSubTab('transactions')}>
            <History size={14} /> Transaction History ({filteredTransactions.length})
          </button>
          <button type="button" className={`btn btn-sm ${subTab === 'entry' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setSubTab('entry')}>
            <IndianRupee size={14} /> Record Cash / UPI Payment
          </button>
          {role !== 'seller' && (
            <button type="button" className={`btn btn-sm ${subTab === 'dues' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setSubTab('dues')}>
              <Wallet size={14} /> Due Aging &amp; Follow-ups ({dueAgingRows.filter((r) => r.dueAmount > 0).length})
            </button>
          )}
          <button type="button" className={`btn btn-sm ${subTab === 'reports' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setSubTab('reports')}>
            <FileText size={14} /> Reports &amp; Export
          </button>
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleExportCsv}>
            <Download size={14} /> Export CSV
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => window.print()}>
            <Printer size={14} /> Print Statement
          </button>
        </div>
      </div>

      {subTab === 'entry' && (
        <section className="glass-card owner-card-indigo" style={{ padding: 18 }}>
          <h3 style={{ margin: '0 0 4px', fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
            Manual Payment Recording (Cash / UPI / Other)
          </h3>
          <p style={{ margin: '0 0 14px', fontSize: 12.5, color: 'var(--text-secondary)' }}>
            Offline ledger entry only (no QR codes or payment gateways). Completed payments atomically update the sender&apos;s due ledger.
          </p>

          <form onSubmit={handleRecordPayment} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 4 }}>Paid By (Sender)</label>
              <select className="input-field" value={paidBy} onChange={(e) => setPaidBy(e.target.value)} disabled={role === 'seller'} required>
                <option value="">Select sender…</option>
                {partyOptions.map((p) => (
                  <option key={p.id} value={p.id}>
                    @{formatUsername(p.email)} — {p.full_name} ({ROLE_LABEL_MAP[p.role]})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 4 }}>Received By (Receiver)</label>
              <select className="input-field" value={receivedBy} onChange={(e) => setReceivedBy(e.target.value)} required>
                <option value="">Select receiver…</option>
                {partyOptions.map((p) => (
                  <option key={p.id} value={p.id}>
                    @{formatUsername(p.email)} — {p.full_name} ({ROLE_LABEL_MAP[p.role]})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 4 }}>Payment Amount (₹)</label>
              <input className="input-field" type="number" min={1} step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="e.g. 2000" />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 4 }}>Payment Method</label>
              <select className="input-field" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as FinancialPaymentMethod)}>
                <option value="UPI">UPI (Manual Reference)</option>
                <option value="Cash">Cash</option>
                <option value="Other">Other</option>
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 4 }}>Payment Reference / UTR (Optional)</label>
              <input className="input-field" type="text" value={referenceUtr} onChange={(e) => setReferenceUtr(e.target.value)} placeholder="UTR / Cash Receipt #" />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 4 }}>Status</label>
              <select className="input-field" value={entryStatus} onChange={(e) => setEntryStatus(e.target.value as 'completed' | 'pending')} disabled={role === 'seller'}>
                {role !== 'seller' && <option value="completed">Completed (Immediate Settlement)</option>}
                <option value="pending">Pending Verification</option>
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 4 }}>Payment Date</label>
              <input className="input-field" type="date" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 4 }}>Payment Time</label>
              <input className="input-field" type="time" value={paymentTime} onChange={(e) => setPaymentTime(e.target.value)} />
            </div>

            <div style={{ gridColumn: '1 / -1' }}>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 4 }}>Payment Notes</label>
              <input className="input-field" type="text" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Paid via PhonePe manual transfer / Cash handed over" />
            </div>

            <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="submit" className="btn btn-primary" disabled={submitting}>
                {submitting ? 'Recording…' : 'Record Payment Entry'}
              </button>
            </div>
          </form>
        </section>
      )}

      {subTab === 'transactions' && (
        <>
          <section className="glass-card" style={{ padding: 14 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
              <div style={{ position: 'relative' }}>
                <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                <input
                  className="input-field"
                  style={{ paddingLeft: 30 }}
                  placeholder="Search TXN, UTR, user…"
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                />
              </div>
              <select className="input-field" value={datePreset} onChange={(e) => { setDatePreset(e.target.value as typeof datePreset); setPage(1); }}>
                <option value="all">All Dates</option>
                <option value="today">Today</option>
                <option value="yesterday">Yesterday</option>
                <option value="7d">Last 7 Days</option>
                <option value="30d">Last 30 Days</option>
                <option value="custom">Custom Range</option>
              </select>
              <select className="input-field" value={methodFilter} onChange={(e) => { setMethodFilter(e.target.value as typeof methodFilter); setPage(1); }}>
                <option value="all">All Methods</option>
                <option value="Cash">Cash</option>
                <option value="UPI">UPI</option>
                <option value="Other">Other</option>
              </select>
              <select className="input-field" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value as typeof statusFilter); setPage(1); }}>
                <option value="all">All Statuses</option>
                <option value="completed">Completed</option>
                <option value="pending">Pending</option>
                <option value="rejected">Rejected</option>
                <option value="cancelled">Cancelled</option>
                <option value="reversed">Reversed</option>
              </select>
              <select className="input-field" value={partyFilter} onChange={(e) => { setPartyFilter(e.target.value); setPage(1); }}>
                <option value="all">All Accounts</option>
                {partyOptions.map((p) => (
                  <option key={p.id} value={p.id}>@{formatUsername(p.email)} ({ROLE_LABEL_MAP[p.role]})</option>
                ))}
              </select>
              <input className="input-field" type="number" placeholder="Min ₹" value={minAmount} onChange={(e) => { setMinAmount(e.target.value); setPage(1); }} />
              <input className="input-field" type="number" placeholder="Max ₹" value={maxAmount} onChange={(e) => { setMaxAmount(e.target.value); setPage(1); }} />
            </div>
            {datePreset === 'custom' && (
              <div style={{ display: 'flex', gap: 10, marginTop: 8, flexWrap: 'wrap' }}>
                <input className="input-field" style={{ maxWidth: 180 }} type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
                <input className="input-field" style={{ maxWidth: 180 }} type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
              </div>
            )}
          </section>

          <section className="glass-card" style={{ padding: 18 }}>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Txn ID</th>
                    <th>Direction</th>
                    <th>Paid By → Received By</th>
                    <th>Amount</th>
                    <th>Method / UTR</th>
                    <th>Date &amp; Time</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr><td colSpan={8} style={{ textAlign: 'center', padding: 20, color: 'var(--text-muted)' }}>Loading financial transactions…</td></tr>
                  ) : pagedTransactions.length === 0 ? (
                    <tr><td colSpan={8} style={{ textAlign: 'center', padding: 20, color: 'var(--text-muted)' }}>No transactions match the current filters.</td></tr>
                  ) : (
                    pagedTransactions.map((tx) => {
                      const sProf = memberMap.get(tx.paid_by);
                      const rProf = memberMap.get(tx.received_by);
                      const isOutgoing = currentProfile?.id === tx.paid_by;
                      const isIncoming = currentProfile?.id === tx.received_by;
                      const canApprove = ledgerMigrated && tx.status === 'pending' && (role === 'owner' || isIncoming);
                      const canReverse = ledgerMigrated && tx.status === 'completed' && tx.txn_type === 'payment' && (role === 'owner' || isIncoming);

                      return (
                        <tr key={tx.id}>
                          <td className="mono" style={{ fontWeight: 700, fontSize: 12 }}>{tx.txn_code}</td>
                          <td>
                            {isOutgoing ? (
                              <span className="pill pill-warn"><ArrowUpRight size={11} /> Paid</span>
                            ) : isIncoming ? (
                              <span className="pill pill-ok"><ArrowDownLeft size={11} /> Received</span>
                            ) : (
                              <span className="pill pill-cyan">Ledger</span>
                            )}
                          </td>
                          <td>
                            <div style={{ fontWeight: 700 }}>
                              {sProf ? `@${formatUsername(sProf.email)}` : tx.paid_by.slice(0, 8)} → {rProf ? `@${formatUsername(rProf.email)}` : tx.received_by.slice(0, 8)}
                            </div>
                            <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                              {tx.sender_role} → {tx.receiver_role} {tx.notes ? `• ${tx.notes}` : ''}
                            </div>
                          </td>
                          <td style={{ fontWeight: 800, color: tx.txn_type === 'reversal' ? 'var(--danger)' : 'var(--ok)' }}>
                            {tx.txn_type === 'reversal' ? '-' : ''}₹{Number(tx.amount).toLocaleString('en-IN')}
                          </td>
                          <td>
                            <span className="pill pill-purple">
                              {tx.payment_method === 'Cash' ? <Banknote size={11} /> : <Smartphone size={11} />}
                              {tx.payment_method}
                            </span>
                            {tx.reference_utr && <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>{tx.reference_utr}</div>}
                          </td>
                          <td style={{ fontSize: 12 }}>
                            <div>{tx.payment_date}</div>
                            <div style={{ color: 'var(--text-muted)' }}>{tx.payment_time}</div>
                          </td>
                          <td>{statusBadge(tx.status)}</td>
                          <td>
                            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                              {canApprove && (
                                <>
                                  <button type="button" className="btn btn-primary btn-sm" disabled={actionBusyId === tx.id} onClick={() => void handleStatusChange(tx, 'completed')}>
                                    Approve
                                  </button>
                                  <button type="button" className="btn btn-secondary btn-sm" disabled={actionBusyId === tx.id} onClick={() => void handleStatusChange(tx, 'rejected')}>
                                    Reject
                                  </button>
                                </>
                              )}
                              {canReverse && (
                                <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setReverseTarget(tx); setReverseReason(''); }}>
                                  <RotateCcw size={12} /> Reverse
                                </button>
                              )}
                              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setReceiptTarget(tx)} title="View / Print Receipt">
                                <Printer size={12} />
                              </button>
                              {ledgerMigrated && (
                                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAuditTarget(tx)} title="Audit Trail">
                                  <History size={12} />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12 }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Page {page} of {totalPages}</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="btn btn-secondary btn-sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>Prev</button>
                  <button type="button" className="btn btn-secondary btn-sm" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>Next</button>
                </div>
              </div>
            )}
          </section>
        </>
      )}

      {subTab === 'dues' && role !== 'seller' && (
        <section className="glass-card owner-card-amber" style={{ padding: 18 }}>
          <h3 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>Due Aging &amp; Collection Follow-Up Ledger</h3>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Role</th>
                  <th>Gross Sales</th>
                  <th>Paid</th>
                  <th>Outstanding Due</th>
                  <th>Aging</th>
                  <th>Last Payment</th>
                  <th>Follow-up Note</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {dueAgingRows.length === 0 ? (
                  <tr><td colSpan={9} style={{ textAlign: 'center', padding: 18, color: 'var(--text-muted)' }}>No downline accounts available.</td></tr>
                ) : (
                  dueAgingRows.map(({ member, dueAmount, daysPending, aging, lastTx, latestFollowup }) => (
                    <tr key={member.id}>
                      <td><strong>@{formatUsername(member.email)}</strong><div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>{member.full_name}</div></td>
                      <td><span className={`pill pill-role-${member.role}`}>{ROLE_LABEL_MAP[member.role]}</span></td>
                      <td>₹{Number(member.billing?.gross_usage_amount ?? 0).toLocaleString('en-IN')}</td>
                      <td style={{ color: 'var(--ok)', fontWeight: 700 }}>₹{Number((member.billing?.initial_balance ?? 0) + (member.billing?.total_paid ?? 0)).toLocaleString('en-IN')}</td>
                      <td style={{ fontWeight: 800, color: dueAmount > 0 ? 'var(--danger)' : 'var(--ok)' }}>₹{dueAmount.toLocaleString('en-IN')}</td>
                      <td>
                        {dueAmount > 0 ? (
                          <span className={`pill ${aging.pillClass}`}><Calendar size={11} /> {aging.label} ({daysPending}d)</span>
                        ) : (
                          <span className="pill pill-ok">Settled</span>
                        )}
                      </td>
                      <td style={{ fontSize: 12 }}>
                        {lastTx ? `₹${Number(lastTx.amount).toLocaleString('en-IN')} (${lastTx.payment_date})` : '—'}
                      </td>
                      <td style={{ fontSize: 12, maxWidth: 200 }}>
                        {latestFollowup ? (
                          <div>
                            <div>{latestFollowup.follow_up_note}</div>
                            {latestFollowup.next_follow_up_date && <div style={{ color: 'var(--warn)' }}>Next: {latestFollowup.next_follow_up_date}</div>}
                          </div>
                        ) : '—'}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 6 }}>
                          {onOpenMarkPaid && (
                            <button type="button" className="btn btn-primary btn-sm" onClick={() => onOpenMarkPaid(member)}>
                              Settle
                            </button>
                          )}
                          {ledgerMigrated && (
                            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setFollowupTarget(member); setFollowupNote(''); setFollowupDate(''); }}>
                              + Note
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {subTab === 'reports' && (
        <section className="glass-card owner-card-purple" style={{ padding: 18 }}>
          <h3 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>Payment Method &amp; Collection Summary</h3>
          <div className="stat-grid">
            <div className="stat-tile owner-card-emerald">
              <div className="stat-label">UPI Completed</div>
              <div className="stat-value" style={{ color: 'var(--ok)' }}>₹{summaryMetrics.upiTotal.toLocaleString('en-IN')}</div>
            </div>
            <div className="stat-tile owner-card-indigo">
              <div className="stat-label">Cash Completed</div>
              <div className="stat-value" style={{ color: '#4f46e5' }}>₹{summaryMetrics.cashTotal.toLocaleString('en-IN')}</div>
            </div>
            <div className="stat-tile owner-card-slate">
              <div className="stat-label">Other / Legacy Completed</div>
              <div className="stat-value" style={{ color: 'var(--text-primary)' }}>₹{summaryMetrics.otherTotal.toLocaleString('en-IN')}</div>
            </div>
          </div>
        </section>
      )}

      {reverseTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="glass-card modal-box" style={{ maxWidth: 440 }}>
            <h3 style={{ margin: '0 0 8px' }}>Reverse Transaction {reverseTarget.txn_code}</h3>
            <p style={{ margin: '0 0 12px', fontSize: 12.5, color: 'var(--text-secondary)' }}>
              Completed payments cannot be deleted. Reversing ₹{Number(reverseTarget.amount).toLocaleString('en-IN')} creates an offsetting reversal entry and updates the audit log.
            </p>
            <form onSubmit={handleConfirmReverse} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <input className="input-field" required placeholder="Enter reversal / correction reason…" value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setReverseTarget(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={actionBusyId === reverseTarget.id}>Confirm Reversal</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {auditTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="glass-card modal-box" style={{ maxWidth: 540 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <h3 style={{ margin: 0 }}>Audit Trail — {auditTarget.txn_code}</h3>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAuditTarget(null)}><X size={14} /></button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 340, overflowY: 'auto' }}>
              {auditLogs.filter((l) => l.transaction_id === auditTarget.id).length === 0 ? (
                <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>No audit entries recorded for this transaction.</div>
              ) : (
                auditLogs
                  .filter((l) => l.transaction_id === auditTarget.id)
                  .map((l) => (
                    <div key={l.id} className="glass-card" style={{ padding: 10, fontSize: 12 }}>
                      <div style={{ fontWeight: 700 }}>{l.action} • {new Date(l.created_at).toLocaleString()}</div>
                      {l.reason && <div style={{ color: 'var(--text-secondary)', marginTop: 2 }}>Reason: {l.reason}</div>}
                      <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
                        Old: {JSON.stringify(l.old_value)} → New: {JSON.stringify(l.new_value)}
                      </div>
                    </div>
                  ))
              )}
            </div>
          </div>
        </div>
      )}

      {followupTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="glass-card modal-box" style={{ maxWidth: 440 }}>
            <h3 style={{ margin: '0 0 10px' }}>Follow-Up Note — @{formatUsername(followupTarget.email)}</h3>
            <form onSubmit={handleSaveFollowup} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <textarea className="input-field" rows={3} required placeholder="Internal collection follow-up note…" value={followupNote} onChange={(e) => setFollowupNote(e.target.value)} />
              <input className="input-field" type="date" value={followupDate} onChange={(e) => setFollowupDate(e.target.value)} />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setFollowupTarget(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary">Save Note</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {receiptTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="glass-card modal-box" style={{ maxWidth: 460 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <h3 style={{ margin: 0 }}>Payment Receipt — {receiptTarget.txn_code}</h3>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setReceiptTarget(null)}><X size={14} /></button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
              <div><strong>Paid By:</strong> @{formatUsername(memberMap.get(receiptTarget.paid_by)?.email)} ({receiptTarget.sender_role})</div>
              <div><strong>Received By:</strong> @{formatUsername(memberMap.get(receiptTarget.received_by)?.email)} ({receiptTarget.receiver_role})</div>
              <div><strong>Amount:</strong> ₹{Number(receiptTarget.amount).toLocaleString('en-IN')}</div>
              <div><strong>Method:</strong> {receiptTarget.payment_method} {receiptTarget.reference_utr ? `(${receiptTarget.reference_utr})` : ''}</div>
              <div><strong>Date / Time:</strong> {receiptTarget.payment_date} {receiptTarget.payment_time}</div>
              <div><strong>Status:</strong> {receiptTarget.status.toUpperCase()}</div>
              {receiptTarget.notes && <div><strong>Notes:</strong> {receiptTarget.notes}</div>}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => window.print()}><Printer size={13} /> Print</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
