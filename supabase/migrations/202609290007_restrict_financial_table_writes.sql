-- Financial mutations must pass through SECURITY DEFINER RPCs that validate
-- business invariants and write the corresponding audit records.
revoke all on public.billing_periods, public.settlement_bills, public.settlement_bill_items,
  public.payments, public.loans, public.loan_transactions
  from public, anon, authenticated;

grant select on public.billing_periods, public.settlement_bills, public.settlement_bill_items,
  public.payments, public.loans, public.loan_transactions
  to authenticated;

drop policy if exists periods_manager_insert on public.billing_periods;
drop policy if exists bills_manager_insert on public.settlement_bills;
drop policy if exists bills_manager_update on public.settlement_bills;
drop policy if exists bill_items_manager_insert on public.settlement_bill_items;
drop policy if exists payments_manager_insert on public.payments;
drop policy if exists loans_manager_insert on public.loans;
drop policy if exists loans_manager_update on public.loans;
drop policy if exists loan_transactions_manager_insert on public.loan_transactions;
