-- TATKAL PRO: Complete Financial Transactions, Ledger Audit Trail & Collection Follow-ups
-- Preserves existing payment_settlements, quota_accounts, record_user_payment, and get_user_billing_summary.

CREATE SEQUENCE IF NOT EXISTS public.financial_txn_seq START 1001;

CREATE TABLE IF NOT EXISTS public.financial_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  txn_code text NOT NULL UNIQUE DEFAULT ('TXN-' || to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYYMMDD') || '-' || lpad(nextval('public.financial_txn_seq')::text, 4, '0')),
  paid_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  received_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  sender_role text NOT NULL,
  receiver_role text NOT NULL,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  payment_method text NOT NULL CHECK (payment_method IN ('Cash', 'UPI', 'Other')),
  reference_utr text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'completed' CHECK (status IN ('pending', 'completed', 'rejected', 'cancelled', 'reversed')),
  txn_type text NOT NULL DEFAULT 'payment' CHECK (txn_type IN ('payment', 'reversal', 'adjustment')),
  reversed_tx_id uuid REFERENCES public.financial_transactions(id) ON DELETE SET NULL,
  idempotency_key text UNIQUE,
  legacy_settlement_id uuid UNIQUE REFERENCES public.payment_settlements(id) ON DELETE SET NULL,
  payment_date date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date,
  payment_time time(0) NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::time(0),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (paid_by <> received_by)
);

CREATE INDEX IF NOT EXISTS financial_tx_paid_by_idx ON public.financial_transactions(paid_by, created_at DESC);
CREATE INDEX IF NOT EXISTS financial_tx_received_by_idx ON public.financial_transactions(received_by, created_at DESC);
CREATE INDEX IF NOT EXISTS financial_tx_status_idx ON public.financial_transactions(status, created_at DESC);
CREATE INDEX IF NOT EXISTS financial_tx_date_idx ON public.financial_transactions(payment_date DESC);

CREATE TABLE IF NOT EXISTS public.financial_audit_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  transaction_id uuid NOT NULL REFERENCES public.financial_transactions(id) ON DELETE CASCADE,
  action text NOT NULL,
  changed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reason text NOT NULL DEFAULT '',
  old_value jsonb,
  new_value jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS financial_audit_tx_idx ON public.financial_audit_logs(transaction_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.collection_followups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  follow_up_note text NOT NULL,
  next_follow_up_date date,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS collection_followups_account_idx ON public.collection_followups(account_id, created_at DESC);

-- Strict RLS
REVOKE ALL ON public.financial_transactions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.financial_transactions TO authenticated;
ALTER TABLE public.financial_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS financial_transactions_select_policy ON public.financial_transactions;
CREATE POLICY financial_transactions_select_policy ON public.financial_transactions
  FOR SELECT TO authenticated
  USING (
    public.current_user_is_active()
    AND (
      paid_by = (SELECT auth.uid())
      OR received_by = (SELECT auth.uid())
      OR public.can_access_user(paid_by)
      OR public.can_access_user(received_by)
    )
  );

REVOKE ALL ON public.financial_audit_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.financial_audit_logs TO authenticated;
ALTER TABLE public.financial_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS financial_audit_logs_select_policy ON public.financial_audit_logs;
CREATE POLICY financial_audit_logs_select_policy ON public.financial_audit_logs
  FOR SELECT TO authenticated
  USING (
    public.current_user_is_active()
    AND EXISTS (
      SELECT 1 FROM public.financial_transactions ft
      WHERE ft.id = financial_audit_logs.transaction_id
        AND (
          ft.paid_by = (SELECT auth.uid())
          OR ft.received_by = (SELECT auth.uid())
          OR public.can_access_user(ft.paid_by)
          OR public.can_access_user(ft.received_by)
        )
    )
  );

REVOKE ALL ON public.collection_followups FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.collection_followups TO authenticated;
ALTER TABLE public.collection_followups ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS collection_followups_select_policy ON public.collection_followups;
CREATE POLICY collection_followups_select_policy ON public.collection_followups
  FOR SELECT TO authenticated
  USING (
    public.current_user_is_active()
    AND (
      account_id = (SELECT auth.uid())
      OR public.can_access_user(account_id)
    )
  );

-- Idempotent backfill of existing payment_settlements (zero data loss)
INSERT INTO public.financial_transactions (
  paid_by, received_by, sender_role, receiver_role, amount, payment_method,
  reference_utr, notes, status, txn_type, legacy_settlement_id,
  payment_date, payment_time, created_by, created_at, updated_at
)
SELECT
  ps.user_id,
  COALESCE(ps.recorded_by, p_sender.parent_id, (SELECT id FROM public.profiles WHERE role = 'owner' ORDER BY created_at ASC LIMIT 1)),
  COALESCE(p_sender.role::text, 'seller'),
  COALESCE(p_recv.role::text, 'owner'),
  ps.amount_paid,
  'Other',
  'LEGACY-' || left(ps.id::text, 8),
  ps.notes,
  'completed',
  'payment',
  ps.id,
  (ps.created_at AT TIME ZONE 'Asia/Kolkata')::date,
  (ps.created_at AT TIME ZONE 'Asia/Kolkata')::time(0),
  ps.recorded_by,
  ps.created_at,
  ps.created_at
FROM public.payment_settlements ps
JOIN public.profiles p_sender ON p_sender.id = ps.user_id
LEFT JOIN public.profiles p_recv ON p_recv.id = COALESCE(ps.recorded_by, p_sender.parent_id)
WHERE COALESCE(ps.recorded_by, p_sender.parent_id) IS NOT NULL
  AND COALESCE(ps.recorded_by, p_sender.parent_id) <> ps.user_id
  AND NOT EXISTS (
    SELECT 1 FROM public.financial_transactions ft WHERE ft.legacy_settlement_id = ps.id
  );

-- Atomic RPC: record_financial_transaction (Manual Cash/UPI/Other, supports pending or completed, duplicate-safe)
CREATE OR REPLACE FUNCTION public.record_financial_transaction(
  p_paid_by uuid,
  p_received_by uuid,
  p_amount numeric,
  p_payment_method text DEFAULT 'UPI',
  p_reference_utr text DEFAULT '',
  p_notes text DEFAULT '',
  p_status text DEFAULT 'completed',
  p_payment_date date DEFAULT NULL,
  p_payment_time time DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_actor public.profiles%ROWTYPE;
  v_sender public.profiles%ROWTYPE;
  v_receiver public.profiles%ROWTYPE;
  v_clean_amount numeric(14,2) := round(COALESCE(p_amount, 0), 2);
  v_method text := CASE
    WHEN lower(trim(COALESCE(p_payment_method, ''))) = 'cash' THEN 'Cash'
    WHEN lower(trim(COALESCE(p_payment_method, ''))) = 'upi' THEN 'UPI'
    ELSE 'Other'
  END;
  v_status text := CASE
    WHEN lower(trim(COALESCE(p_status, 'completed'))) = 'pending' THEN 'pending'
    ELSE 'completed'
  END;
  v_tx public.financial_transactions%ROWTYPE;
  v_existing public.financial_transactions%ROWTYPE;
  v_billing_before jsonb;
  v_rate numeric(12,2) := 0;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  IF NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Caller account or branch is blocked';
  END IF;

  SELECT * INTO v_actor FROM public.profiles WHERE id = v_actor_id;
  SELECT * INTO v_sender FROM public.profiles WHERE id = p_paid_by;
  SELECT * INTO v_receiver FROM public.profiles WHERE id = p_received_by;

  IF v_sender.id IS NULL OR v_receiver.id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: Sender or receiver account not found';
  END IF;
  IF p_paid_by = p_received_by THEN
    RAISE EXCEPTION 'INVALID_PARTIES: Sender and receiver cannot be the same account';
  END IF;
  IF v_clean_amount <= 0 OR v_clean_amount > 100000000 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: Payment amount must be between ₹0.01 and ₹10,00,00,000';
  END IF;

  -- Authorization:
  -- 1) Seller/downline can submit a 'pending' payment from themselves (paid_by = actor) to their parent/owner.
  -- 2) Receiver (upline) or Owner can record 'completed' or 'pending' payments for accessible accounts.
  IF v_actor.role <> 'owner' THEN
    IF v_actor_id = p_paid_by THEN
      IF v_status = 'completed' THEN
        RAISE EXCEPTION 'FORBIDDEN: Only receiver or Owner can mark a payment Completed; submit as Pending for verification';
      END IF;
      IF v_sender.parent_id IS DISTINCT FROM p_received_by AND v_receiver.role <> 'owner' THEN
        RAISE EXCEPTION 'FORBIDDEN: You can only record payments to your upline or Owner';
      END IF;
    ELSIF NOT (v_actor_id = p_received_by AND public.can_access_user(p_paid_by)) THEN
      RAISE EXCEPTION 'FORBIDDEN: You are not authorized to record this transaction';
    END IF;
  END IF;

  -- Duplicate prevention via idempotency_key or identical rapid entry within 60 seconds
  IF NULLIF(trim(COALESCE(p_idempotency_key, '')), '') IS NOT NULL THEN
    SELECT * INTO v_existing FROM public.financial_transactions WHERE idempotency_key = trim(p_idempotency_key);
    IF v_existing.id IS NOT NULL THEN
      RETURN jsonb_build_object('ok', true, 'duplicate_prevented', true, 'transaction', to_jsonb(v_existing));
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.financial_transactions
    WHERE paid_by = p_paid_by
      AND received_by = p_received_by
      AND amount = v_clean_amount
      AND payment_method = v_method
      AND status IN ('pending', 'completed')
      AND created_at > now() - interval '30 seconds'
  ) THEN
    RAISE EXCEPTION 'DUPLICATE_PREVENTED: An identical payment of ₹% (%s) was just recorded within 30 seconds', v_clean_amount, v_method;
  END IF;

  IF v_status = 'completed' THEN
    PERFORM 1 FROM public.quota_accounts WHERE user_id = p_paid_by FOR UPDATE;
    v_billing_before := public.get_user_billing_summary(p_paid_by);
    v_rate := COALESCE((v_billing_before->>'rate_per_key')::numeric, 0);

    UPDATE public.quota_accounts
    SET total_paid = total_paid + v_clean_amount
    WHERE user_id = p_paid_by;

    INSERT INTO public.payment_settlements (
      user_id, recorded_by, amount_paid, rate_applied, keys_credited, previous_due_amount, notes
    )
    VALUES (
      p_paid_by,
      v_actor_id,
      v_clean_amount,
      v_rate,
      0,
      COALESCE((v_billing_before->>'due_amount')::numeric, 0),
      trim(COALESCE(p_notes, '') || CASE WHEN NULLIF(trim(COALESCE(p_reference_utr, '')), '') IS NOT NULL THEN ' [Ref: ' || trim(p_reference_utr) || ']' ELSE '' END)
    )
    RETURNING id INTO v_existing.legacy_settlement_id;
  END IF;

  INSERT INTO public.financial_transactions (
    paid_by, received_by, sender_role, receiver_role, amount, payment_method,
    reference_utr, notes, status, txn_type, idempotency_key, legacy_settlement_id,
    payment_date, payment_time, created_by
  )
  VALUES (
    p_paid_by,
    p_received_by,
    v_sender.role::text,
    v_receiver.role::text,
    v_clean_amount,
    v_method,
    trim(COALESCE(p_reference_utr, '')),
    trim(COALESCE(p_notes, '')),
    v_status,
    'payment',
    NULLIF(trim(COALESCE(p_idempotency_key, '')), ''),
    v_existing.legacy_settlement_id,
    COALESCE(p_payment_date, (now() AT TIME ZONE 'Asia/Kolkata')::date),
    COALESCE(p_payment_time, (now() AT TIME ZONE 'Asia/Kolkata')::time(0)),
    v_actor_id
  )
  RETURNING * INTO v_tx;

  INSERT INTO public.financial_audit_logs (transaction_id, action, changed_by, reason, old_value, new_value)
  VALUES (
    v_tx.id,
    'CREATED',
    v_actor_id,
    trim(COALESCE(p_notes, '')),
    NULL,
    jsonb_build_object('status', v_tx.status, 'amount', v_tx.amount, 'method', v_tx.payment_method, 'txn_code', v_tx.txn_code)
  );

  RETURN jsonb_build_object('ok', true, 'duplicate_prevented', false, 'transaction', to_jsonb(v_tx));
END;
$$;

-- Atomic RPC: update_financial_transaction_status (pending -> completed | rejected | cancelled; blocks editing completed)
CREATE OR REPLACE FUNCTION public.update_financial_transaction_status(
  p_tx_id uuid,
  p_new_status text,
  p_reason text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_actor public.profiles%ROWTYPE;
  v_tx public.financial_transactions%ROWTYPE;
  v_target_status text := lower(trim(COALESCE(p_new_status, '')));
  v_billing_before jsonb;
  v_rate numeric(12,2) := 0;
  v_settlement_id uuid;
BEGIN
  IF v_actor_id IS NULL THEN RAISE EXCEPTION 'UNAUTHENTICATED'; END IF;
  IF NOT public.current_user_is_active() THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;

  SELECT * INTO v_actor FROM public.profiles WHERE id = v_actor_id;
  SELECT * INTO v_tx FROM public.financial_transactions WHERE id = p_tx_id FOR UPDATE;
  IF v_tx.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND: Transaction not found'; END IF;

  IF v_tx.status <> 'pending' THEN
    RAISE EXCEPTION 'IMMUTABLE_TRANSACTION: Only pending transactions can change status directly (completed payments require Reversal)';
  END IF;
  IF v_target_status NOT IN ('completed', 'rejected', 'cancelled') THEN
    RAISE EXCEPTION 'INVALID_STATUS: Allowed target statuses are completed, rejected, cancelled';
  END IF;

  IF v_actor.role <> 'owner' THEN
    IF v_target_status IN ('completed', 'rejected') AND v_actor_id <> v_tx.received_by THEN
      RAISE EXCEPTION 'FORBIDDEN: Only receiver or Owner can approve or reject a pending payment';
    END IF;
    IF v_target_status = 'cancelled' AND v_actor_id <> v_tx.paid_by AND v_actor_id <> v_tx.received_by THEN
      RAISE EXCEPTION 'FORBIDDEN: Not authorized to cancel this pending payment';
    END IF;
  END IF;

  IF v_target_status = 'completed' THEN
    PERFORM 1 FROM public.quota_accounts WHERE user_id = v_tx.paid_by FOR UPDATE;
    v_billing_before := public.get_user_billing_summary(v_tx.paid_by);
    v_rate := COALESCE((v_billing_before->>'rate_per_key')::numeric, 0);

    UPDATE public.quota_accounts
    SET total_paid = total_paid + v_tx.amount
    WHERE user_id = v_tx.paid_by;

    INSERT INTO public.payment_settlements (
      user_id, recorded_by, amount_paid, rate_applied, keys_credited, previous_due_amount, notes
    )
    VALUES (
      v_tx.paid_by, v_actor_id, v_tx.amount, v_rate, 0,
      COALESCE((v_billing_before->>'due_amount')::numeric, 0),
      trim(v_tx.notes || CASE WHEN v_tx.reference_utr <> '' THEN ' [Ref: ' || v_tx.reference_utr || ']' ELSE '' END)
    )
    RETURNING id INTO v_settlement_id;
  END IF;

  UPDATE public.financial_transactions
  SET status = v_target_status,
      legacy_settlement_id = COALESCE(legacy_settlement_id, v_settlement_id),
      updated_at = now()
  WHERE id = p_tx_id;

  INSERT INTO public.financial_audit_logs (transaction_id, action, changed_by, reason, old_value, new_value)
  VALUES (
    p_tx_id,
    'STATUS_CHANGED',
    v_actor_id,
    trim(COALESCE(p_reason, '')),
    jsonb_build_object('status', v_tx.status),
    jsonb_build_object('status', v_target_status)
  );

  RETURN jsonb_build_object('ok', true, 'id', p_tx_id, 'status', v_target_status);
END;
$$;

-- Atomic RPC: reverse_financial_transaction (completed -> reversed + reversal entry + audit log)
CREATE OR REPLACE FUNCTION public.reverse_financial_transaction(
  p_tx_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_actor public.profiles%ROWTYPE;
  v_tx public.financial_transactions%ROWTYPE;
  v_rev public.financial_transactions%ROWTYPE;
  v_clean_reason text := trim(COALESCE(p_reason, ''));
BEGIN
  IF v_actor_id IS NULL THEN RAISE EXCEPTION 'UNAUTHENTICATED'; END IF;
  IF NOT public.current_user_is_active() THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF v_clean_reason = '' THEN RAISE EXCEPTION 'REASON_REQUIRED: Correction/reversal reason is required'; END IF;

  SELECT * INTO v_actor FROM public.profiles WHERE id = v_actor_id;
  SELECT * INTO v_tx FROM public.financial_transactions WHERE id = p_tx_id FOR UPDATE;
  IF v_tx.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF v_tx.status <> 'completed' OR v_tx.txn_type <> 'payment' THEN
    RAISE EXCEPTION 'INVALID_REVERSAL: Only completed payment transactions can be reversed';
  END IF;
  IF v_actor.role <> 'owner' AND v_actor_id <> v_tx.received_by THEN
    RAISE EXCEPTION 'FORBIDDEN: Only receiver or Owner can reverse a completed payment';
  END IF;

  PERFORM 1 FROM public.quota_accounts WHERE user_id = v_tx.paid_by FOR UPDATE;
  UPDATE public.quota_accounts
  SET total_paid = GREATEST(0, total_paid - v_tx.amount)
  WHERE user_id = v_tx.paid_by;

  UPDATE public.financial_transactions
  SET status = 'reversed', updated_at = now()
  WHERE id = p_tx_id;

  INSERT INTO public.financial_transactions (
    paid_by, received_by, sender_role, receiver_role, amount, payment_method,
    reference_utr, notes, status, txn_type, reversed_tx_id, created_by
  )
  VALUES (
    v_tx.received_by, v_tx.paid_by, v_tx.receiver_role, v_tx.sender_role,
    v_tx.amount, v_tx.payment_method, v_tx.reference_utr,
    'Reversal of ' || v_tx.txn_code || ': ' || v_clean_reason,
    'completed', 'reversal', v_tx.id, v_actor_id
  )
  RETURNING * INTO v_rev;

  INSERT INTO public.financial_audit_logs (transaction_id, action, changed_by, reason, old_value, new_value)
  VALUES (
    v_tx.id,
    'REVERSED',
    v_actor_id,
    v_clean_reason,
    jsonb_build_object('status', 'completed', 'amount', v_tx.amount),
    jsonb_build_object('status', 'reversed', 'reversal_txn_code', v_rev.txn_code)
  );

  RETURN jsonb_build_object('ok', true, 'reversed_id', v_tx.id, 'reversal_txn', to_jsonb(v_rev));
END;
$$;

-- Atomic RPC: save_collection_followup
CREATE OR REPLACE FUNCTION public.save_collection_followup(
  p_account_id uuid,
  p_note text,
  p_next_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_row public.collection_followups%ROWTYPE;
BEGIN
  IF v_actor_id IS NULL THEN RAISE EXCEPTION 'UNAUTHENTICATED'; END IF;
  IF NOT public.current_user_is_active() THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF NOT public.can_access_user(p_account_id) THEN RAISE EXCEPTION 'FORBIDDEN: Account outside your hierarchy'; END IF;
  IF trim(COALESCE(p_note, '')) = '' THEN RAISE EXCEPTION 'NOTE_REQUIRED'; END IF;

  INSERT INTO public.collection_followups (account_id, created_by, follow_up_note, next_follow_up_date)
  VALUES (p_account_id, v_actor_id, trim(p_note), p_next_date)
  RETURNING * INTO v_row;

  RETURN jsonb_build_object('ok', true, 'followup', to_jsonb(v_row));
END;
$$;

REVOKE ALL ON FUNCTION public.record_financial_transaction(uuid, uuid, numeric, text, text, text, text, date, time, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_financial_transaction(uuid, uuid, numeric, text, text, text, text, date, time, text) TO authenticated;

REVOKE ALL ON FUNCTION public.update_financial_transaction_status(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_financial_transaction_status(uuid, text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.reverse_financial_transaction(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reverse_financial_transaction(uuid, text) TO authenticated;

REVOKE ALL ON FUNCTION public.save_collection_followup(uuid, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_collection_followup(uuid, text, date) TO authenticated;
