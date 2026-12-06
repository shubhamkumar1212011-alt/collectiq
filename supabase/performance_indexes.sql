-- CollectIQ Composite Indexes for Fast Ledger, Overdue, and Follow-Up Queries
CREATE INDEX IF NOT EXISTS idx_invoices_biz_due ON invoices (business_id, due_date);
CREATE INDEX IF NOT EXISTS idx_invoices_biz_status ON invoices (business_id, status);
CREATE INDEX IF NOT EXISTS idx_invoices_customer ON invoices (customer_id);
CREATE INDEX IF NOT EXISTS idx_followups_biz_sent ON follow_ups (business_id, sent_at DESC);
