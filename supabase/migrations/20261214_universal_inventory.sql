-- ============================================================================
-- CollectIQ Universal Stock & Valuation Engine
-- Features: Multi-Tenant RLS, Lot/Batch Tracking (FIFO), Weighted Average Cost,
--           Last Purchase Cost, Multi-Currency Landed Cost, Tamper-Proof Audit Log
-- ============================================================================

-- 1. Universal Inventory Items Master
CREATE TABLE IF NOT EXISTS public.inventory_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(trim(name)) >= 1),
  sku TEXT DEFAULT '',
  category TEXT DEFAULT 'General',
  unit TEXT NOT NULL DEFAULT 'pcs',
  location TEXT DEFAULT 'Main Store',
  purchase_price NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (purchase_price >= 0), -- Weighted Average Cost
  last_purchase_price NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (last_purchase_price >= 0), -- Latest Lot Cost
  selling_price NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (selling_price >= 0),
  current_stock NUMERIC(14, 3) NOT NULL DEFAULT 0 CHECK (current_stock >= 0),
  min_stock_alert NUMERIC(14, 3) NOT NULL DEFAULT 5 CHECK (min_stock_alert >= 0),
  specs JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT true,
  last_restocked_at TIMESTAMPTZ,
  last_sold_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_inventory_items_business ON public.inventory_items(business_id) WHERE is_active = true;
CREATE INDEX IF NOT EXISTS idx_inventory_items_sku ON public.inventory_items(business_id, lower(sku)) WHERE sku <> '';
CREATE INDEX IF NOT EXISTS idx_inventory_items_specs ON public.inventory_items USING GIN (specs);

-- 2. Lot / Batch Tracking Table (Tracks Exact Cost per Shipment/Purchase Lot)
CREATE TABLE IF NOT EXISTS public.inventory_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  item_id UUID NOT NULL REFERENCES public.inventory_items(id) ON DELETE CASCADE,
  batch_code TEXT NOT NULL DEFAULT '',
  qty_received NUMERIC(14, 3) NOT NULL CHECK (qty_received > 0),
  qty_remaining NUMERIC(14, 3) NOT NULL CHECK (qty_remaining >= 0),
  unit_cost_local NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (unit_cost_local >= 0),
  source_currency TEXT NOT NULL DEFAULT 'INR',
  source_unit_cost NUMERIC(14, 2),
  fx_rate NUMERIC(14, 6) NOT NULL DEFAULT 1 CHECK (fx_rate > 0),
  supplier_name TEXT DEFAULT '',
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES auth.users(id)
);

CREATE INDEX IF NOT EXISTS idx_inventory_batches_fifo ON public.inventory_batches(item_id, received_at ASC) WHERE qty_remaining > 0;

-- 3. Immutable Double-Entry Stock Movements Audit Ledger
CREATE TABLE IF NOT EXISTS public.stock_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  item_id UUID NOT NULL REFERENCES public.inventory_items(id) ON DELETE RESTRICT,
  movement_type TEXT NOT NULL CHECK (
    movement_type IN ('IN_PURCHASE', 'OUT_SALE', 'ADJUSTMENT', 'RETURN_IN', 'DAMAGE_OUT')
  ),
  qty_delta NUMERIC(14, 3) NOT NULL CHECK (qty_delta <> 0),
  unit_cost_local NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (unit_cost_local >= 0),
  realized_cogs NUMERIC(14, 2) NOT NULL DEFAULT 0, -- Exact FIFO cost of goods sold
  source_currency TEXT NOT NULL DEFAULT 'INR',
  source_unit_cost NUMERIC(14, 2),
  fx_rate NUMERIC(14, 6) NOT NULL DEFAULT 1 CHECK (fx_rate > 0),
  unit_sale_price NUMERIC(14, 2),
  reference_no TEXT DEFAULT '',
  party_name TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  balance_after NUMERIC(14, 3),
  created_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stock_movements_business_date ON public.stock_movements(business_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stock_movements_item ON public.stock_movements(item_id, created_at DESC);

-- 4. Atomic Trigger: Handles FIFO Lots, Weighted Average Cost, Last Cost & Stock Balance
CREATE OR REPLACE FUNCTION public.fn_apply_stock_movement()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item RECORD;
  v_batch RECORD;
  v_new_stock NUMERIC(14, 3);
  v_new_avg_cost NUMERIC(14, 2);
  v_new_last_cost NUMERIC(14, 2);
  v_effective_unit_cost NUMERIC(14, 2);
  v_remaining_to_deduct NUMERIC(14, 3);
  v_take_qty NUMERIC(14, 3);
  v_total_cogs NUMERIC(14, 2) := 0;
  v_remaining_batch_value NUMERIC(14, 2) := 0;
  v_remaining_batch_qty NUMERIC(14, 3) := 0;
BEGIN
  -- Lock item row to prevent race conditions under concurrent counter sales
  SELECT * INTO v_item
  FROM public.inventory_items
  WHERE id = NEW.item_id AND business_id = NEW.business_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Inventory item not found in this business workspace';
  END IF;

  -- Enforce strict sign direction
  IF NEW.movement_type IN ('IN_PURCHASE', 'RETURN_IN') AND NEW.qty_delta <= 0 THEN
    RAISE EXCEPTION 'Inbound movement (%) requires positive qty_delta', NEW.movement_type;
  END IF;

  IF NEW.movement_type IN ('OUT_SALE', 'DAMAGE_OUT') AND NEW.qty_delta >= 0 THEN
    RAISE EXCEPTION 'Outbound movement (%) requires negative qty_delta', NEW.movement_type;
  END IF;

  v_new_stock := v_item.current_stock + NEW.qty_delta;
  IF v_new_stock < 0 THEN
    RAISE EXCEPTION 'Insufficient stock for "%": available %, requested change %',
      v_item.name, v_item.current_stock, NEW.qty_delta;
  END IF;

  v_new_avg_cost := v_item.purchase_price;
  v_new_last_cost := v_item.last_purchase_price;

  -- CASE A: Inbound Stock (Create new Lot/Batch + Update Weighted Average & Last Cost)
  IF NEW.qty_delta > 0 THEN
    v_effective_unit_cost := COALESCE(
      NULLIF(NEW.unit_cost_local, 0),
      CASE WHEN NEW.source_unit_cost IS NOT NULL AND NEW.source_unit_cost > 0
        THEN ROUND(NEW.source_unit_cost * NEW.fx_rate, 2)
        ELSE v_item.purchase_price
      END
    );

    INSERT INTO public.inventory_batches (
      business_id, item_id, batch_code, qty_received, qty_remaining,
      unit_cost_local, source_currency, source_unit_cost, fx_rate, supplier_name, created_by
    ) VALUES (
      NEW.business_id,
      NEW.item_id,
      COALESCE(NULLIF(trim(NEW.reference_no), ''), 'LOT-' || to_char(now(), 'YYYYMMDD-HH24MI')),
      NEW.qty_delta,
      NEW.qty_delta,
      v_effective_unit_cost,
      COALESCE(NULLIF(trim(NEW.source_currency), ''), 'INR'),
      NEW.source_unit_cost,
      NEW.fx_rate,
      COALESCE(NEW.party_name, ''),
      NEW.created_by
    );

    IF v_new_stock > 0 AND v_effective_unit_cost > 0 THEN
      v_new_avg_cost := ROUND(
        ((v_item.current_stock * v_item.purchase_price) + (NEW.qty_delta * v_effective_unit_cost)) / v_new_stock,
        2
      );
      IF NEW.movement_type = 'IN_PURCHASE' THEN
        v_new_last_cost := v_effective_unit_cost;
      END IF;
    END IF;

    NEW.unit_cost_local := v_effective_unit_cost;
  END IF;

  -- CASE B: Outbound Stock (Deduct from Oldest Lots First via FIFO & compute exact COGS)
  IF NEW.qty_delta < 0 THEN
    v_remaining_to_deduct := ABS(NEW.qty_delta);

    FOR v_batch IN
      SELECT id, qty_remaining, unit_cost_local
      FROM public.inventory_batches
      WHERE item_id = NEW.item_id AND qty_remaining > 0
      ORDER BY received_at ASC, id ASC
      FOR UPDATE
    LOOP
      EXIT WHEN v_remaining_to_deduct <= 0;
      v_take_qty := LEAST(v_batch.qty_remaining, v_remaining_to_deduct);

      UPDATE public.inventory_batches
      SET qty_remaining = qty_remaining - v_take_qty
      WHERE id = v_batch.id;

      v_total_cogs := v_total_cogs + (v_take_qty * v_batch.unit_cost_local);
      v_remaining_to_deduct := v_remaining_to_deduct - v_take_qty;
    END LOOP;

    -- Fallback if opening stock existed before batch tracking
    IF v_remaining_to_deduct > 0 THEN
      v_total_cogs := v_total_cogs + (v_remaining_to_deduct * v_item.purchase_price);
    END IF;

    NEW.realized_cogs := ROUND(v_total_cogs, 2);
    NEW.unit_cost_local := CASE WHEN ABS(NEW.qty_delta) > 0 THEN ROUND(v_total_cogs / ABS(NEW.qty_delta), 2) ELSE v_item.purchase_price END;

    -- Recalculate remaining weighted average cost from active batches
    SELECT COALESCE(SUM(qty_remaining * unit_cost_local), 0), COALESCE(SUM(qty_remaining), 0)
    INTO v_remaining_batch_value, v_remaining_batch_qty
    FROM public.inventory_batches
    WHERE item_id = NEW.item_id AND qty_remaining > 0;

    IF v_remaining_batch_qty > 0 THEN
      v_new_avg_cost := ROUND(v_remaining_batch_value / v_remaining_batch_qty, 2);
    END IF;
  END IF;

  NEW.balance_after := v_new_stock;

  UPDATE public.inventory_items
  SET
    current_stock = v_new_stock,
    purchase_price = v_new_avg_cost,
    last_purchase_price = v_new_last_cost,
    last_restocked_at = CASE WHEN NEW.movement_type = 'IN_PURCHASE' THEN now() ELSE last_restocked_at END,
    last_sold_at = CASE WHEN NEW.movement_type = 'OUT_SALE' THEN now() ELSE last_sold_at END,
    updated_at = now()
  WHERE id = v_item.id;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_apply_stock_movement ON public.stock_movements;
CREATE TRIGGER trg_apply_stock_movement
  BEFORE INSERT ON public.stock_movements
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_apply_stock_movement();

-- 5. Immutable Audit Log Protection (Blocks UPDATE/DELETE on stock_movements)
CREATE OR REPLACE FUNCTION public.fn_block_stock_movement_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Stock movement audit logs are immutable and cannot be updated or deleted. Record an ADJUSTMENT entry instead.';
END;
$$;

DROP TRIGGER IF EXISTS trg_immutable_stock_movements ON public.stock_movements;
CREATE TRIGGER trg_immutable_stock_movements
  BEFORE UPDATE OR DELETE ON public.stock_movements
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_block_stock_movement_mutation();

-- 6. Enable Row-Level Security (RLS)
ALTER TABLE public.inventory_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;

-- Inventory Items Policies
DROP POLICY IF EXISTS "Members can view inventory items" ON public.inventory_items;
CREATE POLICY "Members can view inventory items"
  ON public.inventory_items FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.business_members bm
      WHERE bm.business_id = inventory_items.business_id
        AND bm.user_id = auth.uid()
        AND bm.status = 'active'
    )
  );

DROP POLICY IF EXISTS "Owner or accountant can insert inventory items" ON public.inventory_items;
CREATE POLICY "Owner or accountant can insert inventory items"
  ON public.inventory_items FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.business_members bm
      WHERE bm.business_id = inventory_items.business_id
        AND bm.user_id = auth.uid()
        AND bm.status = 'active'
        AND bm.role IN ('owner', 'accountant')
    )
  );

DROP POLICY IF EXISTS "Owner or accountant can update inventory items" ON public.inventory_items;
CREATE POLICY "Owner or accountant can update inventory items"
  ON public.inventory_items FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM public.business_members bm
      WHERE bm.business_id = inventory_items.business_id
        AND bm.user_id = auth.uid()
        AND bm.status = 'active'
        AND bm.role IN ('owner', 'accountant')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.business_members bm
      WHERE bm.business_id = inventory_items.business_id
        AND bm.user_id = auth.uid()
        AND bm.status = 'active'
        AND bm.role IN ('owner', 'accountant')
    )
  );

DROP POLICY IF EXISTS "Only owner can delete inventory items" ON public.inventory_items;
CREATE POLICY "Only owner can delete inventory items"
  ON public.inventory_items FOR DELETE
  USING (
    EXISTS (
      SELECT 1 FROM public.business_members bm
      WHERE bm.business_id = inventory_items.business_id
        AND bm.user_id = auth.uid()
        AND bm.status = 'active'
        AND bm.role = 'owner'
    )
  );

-- Inventory Batches Policies (Only Owner & Accountant can see lot-level purchase costs)
DROP POLICY IF EXISTS "Owner or accountant can view inventory batches" ON public.inventory_batches;
CREATE POLICY "Owner or accountant can view inventory batches"
  ON public.inventory_batches FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.business_members bm
      WHERE bm.business_id = inventory_batches.business_id
        AND bm.user_id = auth.uid()
        AND bm.status = 'active'
        AND bm.role IN ('owner', 'accountant')
    )
  );

-- Stock Movements Policies (Append-only)
DROP POLICY IF EXISTS "Members can view stock movements" ON public.stock_movements;
CREATE POLICY "Members can view stock movements"
  ON public.stock_movements FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.business_members bm
      WHERE bm.business_id = stock_movements.business_id
        AND bm.user_id = auth.uid()
        AND bm.status = 'active'
    )
  );

DROP POLICY IF EXISTS "Members can append stock movements" ON public.stock_movements;
CREATE POLICY "Members can append stock movements"
  ON public.stock_movements FOR INSERT
  WITH CHECK (
    created_by = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.business_members bm
      WHERE bm.business_id = stock_movements.business_id
        AND bm.user_id = auth.uid()
        AND bm.status = 'active'
        AND (
          bm.role IN ('owner', 'accountant')
          OR (bm.role = 'collector' AND movement_type IN ('OUT_SALE', 'IN_PURCHASE', 'RETURN_IN'))
        )
    )
  );

-- 7. Cost-Masked View for Counter/Collector Staff (Hides Purchase & Last Lot Cost)
CREATE OR REPLACE VIEW public.inventory_staff_view
WITH (security_invoker = true)
AS
SELECT
  i.id,
  i.business_id,
  i.name,
  i.sku,
  i.category,
  i.unit,
  i.location,
  CASE
    WHEN EXISTS (
      SELECT 1 FROM public.business_members bm
      WHERE bm.business_id = i.business_id
        AND bm.user_id = auth.uid()
        AND bm.status = 'active'
        AND bm.role IN ('owner', 'accountant')
    ) THEN i.purchase_price
    ELSE NULL
  END AS purchase_price,
  CASE
    WHEN EXISTS (
      SELECT 1 FROM public.business_members bm
      WHERE bm.business_id = i.business_id
        AND bm.user_id = auth.uid()
        AND bm.status = 'active'
        AND bm.role IN ('owner', 'accountant')
    ) THEN i.last_purchase_price
    ELSE NULL
  END AS last_purchase_price,
  i.selling_price,
  i.current_stock,
  i.min_stock_alert,
  i.specs,
  i.is_active,
  i.last_restocked_at,
  i.last_sold_at,
  i.created_at,
  i.updated_at
FROM public.inventory_items i
WHERE i.is_active = true;
