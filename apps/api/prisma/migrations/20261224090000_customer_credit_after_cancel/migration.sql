-- Saldo a favor of a customer, in one single place (the API and the trigger
-- that protects it used different rules for cancelled orders).
--
-- credited by received returns − used by orders. What a CANCELLED order used
-- goes back to the customer, but never more than what is still theirs of that
-- order: its payments minus what its returns already gave back. Example: paid
-- 100 of saldo a favor, 50 returned (50 credited), cancelled → 50 more, not 100.
--
-- Only functions change: no row is touched. The previous version of the API
-- works with them too.
CREATE FUNCTION customer_credit_available(target TEXT) RETURNS NUMERIC LANGUAGE sql STABLE AS $$
  SELECT
    COALESCE((
      SELECT SUM(r."settledAmount") FROM public.sales_returns r
      WHERE r."customerId" = target AND r.status::text = 'RECEIVED' AND r.settlement::text = 'CREDIT'
    ), 0)
    - COALESCE((
      SELECT SUM(CASE WHEN used.cancelled THEN used.credit - LEAST(used.credit, GREATEST(used.paid - used.settled, 0)) ELSE used.credit END)
      FROM (
        SELECT
          o.status::text = 'CANCELLED' AS cancelled,
          SUM(p.amount) FILTER (WHERE p.medium::text = 'CREDIT_BALANCE') AS credit,
          SUM(p.amount) AS paid,
          COALESCE((
            SELECT SUM(s."settledAmount") FROM public.sales_returns s
            WHERE s."salesOrderId" = o.id AND s.status::text = 'RECEIVED'
          ), 0) AS settled
        FROM public.sales_orders o
        JOIN public.sales_order_payments p ON p."salesOrderId" = o.id
        WHERE o."customerId" = target
        GROUP BY o.id, o.status
        HAVING bool_or(p.medium::text = 'CREDIT_BALANCE')
      ) used
    ), 0)
$$;

CREATE OR REPLACE FUNCTION sales_order_payments_customer_credit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  customer TEXT;
  available NUMERIC;
BEGIN
  IF NEW.medium::text <> 'CREDIT_BALANCE' THEN
    RETURN NEW;
  END IF;
  SELECT "customerId" INTO customer FROM public.sales_orders WHERE id = NEW."salesOrderId";
  PERFORM 1 FROM public.customers WHERE id = customer FOR UPDATE;
  -- Read after the lock, with this payment already counted.
  available := public.customer_credit_available(customer);
  IF available < 0 THEN
    RAISE EXCEPTION 'El saldo a favor del cliente no alcanza: faltan %', -available
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
