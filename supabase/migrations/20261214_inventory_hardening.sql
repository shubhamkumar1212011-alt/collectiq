-- 1. Enforce unique active SKU per business (prevents duplicate part codes)
CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_items_business_sku
  ON public.inventory_items (business_id, lower(trim(sku)))
  WHERE is_active = true AND trim(sku) <> '';

-- 2. Track synced sales files to prevent accidental double-deduction
CREATE TABLE IF NOT EXISTS public.inventory_sync_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  file_hash TEXT NOT NULL,
  file_name TEXT NOT NULL,
  rows_processed INT NOT NULL DEFAULT 0,
  synced_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (business_id, file_hash)
);

ALTER TABLE public.inventory_sync_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Members can view sync logs" ON public.inventory_sync_logs;
CREATE POLICY "Members can view sync logs"
  ON public.inventory_sync_logs FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.business_members bm
      WHERE bm.business_id = inventory_sync_logs.business_id
        AND bm.user_id = auth.uid()
        AND bm.status = 'active'
    )
  );

DROP POLICY IF EXISTS "Members can insert sync logs" ON public.inventory_sync_logs;
CREATE POLICY "Members can insert sync logs"
  ON public.inventory_sync_logs FOR INSERT
  WITH CHECK (
    synced_by = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.business_members bm
      WHERE bm.business_id = inventory_sync_logs.business_id
        AND bm.user_id = auth.uid()
        AND bm.status = 'active'
    )
  );
