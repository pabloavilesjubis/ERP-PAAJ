-- =============================================================================
-- 031_fcf_exento — Las facturas de consumidor final (FCF) pueden ser total o
-- parcialmente EXENTAS de IVA (productos/servicios marcados «Exento»). La posición
-- fiscal (débito del F07) y el asiento de cada venta asumían que todo el monto de una
-- FCF trae 13 % incluido (monto − monto/1.13), así que una FCF exenta generaba IVA
-- débito inexistente y lo registraba en «IVA débito fiscal» en vez de «Ventas exentas».
--
-- Fuente de verdad por venta (igual que desgloseFcf en el frontend):
--   IVA    = ventas.iva (lo guarda el POS / la sincronización del DTE); si falta
--            (venta manual) → 13 % incluido sobre el monto.
--   exento = metadata.exento; si falta y hay IVA → monto − IVA×113/13 (diferencias
--            < 0.05 son redondeo, no venta exenta); sin IVA conocido → 0.
--
-- Al final se vuelven a contabilizar las FCF con parte exenta (sync_document revierte
-- el asiento viejo y crea el correcto). Si un período está cerrado, try_sync_document
-- deja el documento en 'error' con el motivo y NO toca el asiento anterior.
-- =============================================================================

CREATE OR REPLACE FUNCTION accounting.fcf_iva(p_monto NUMERIC, p_iva NUMERIC)
RETURNS NUMERIC LANGUAGE sql IMMUTABLE AS $f$
  SELECT coalesce(p_iva, coalesce(p_monto, 0) - round(coalesce(p_monto, 0) / 1.13, 2));
$f$;

CREATE OR REPLACE FUNCTION accounting.fcf_exento(p_monto NUMERIC, p_iva NUMERIC, p_meta JSONB)
RETURNS NUMERIC LANGUAGE sql IMMUTABLE AS $f$
  SELECT CASE
    WHEN coalesce(p_meta->>'exento', '') ~ '^\s*-?[0-9]+(\.[0-9]+)?\s*$'
      THEN least(greatest(round((p_meta->>'exento')::NUMERIC, 2), 0), coalesce(p_monto, 0))
    WHEN p_iva IS NOT NULL THEN (
      SELECT CASE WHEN x < 0.05 THEN 0 ELSE x END
        FROM (SELECT round(coalesce(p_monto, 0) - p_iva * 113 / 13, 2) AS x) t)
    ELSE 0
  END;
$f$;

CREATE OR REPLACE FUNCTION accounting.fiscal_month_raw(p_tenant BIGINT, p_period DATE)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE
  v_from DATE := date_trunc('month', p_period)::DATE;
  v_to   DATE := (date_trunc('month', p_period) + INTERVAL '1 month - 1 day')::DATE;
  s      accounting.fiscal_settings;
  v      RECORD;
  c      RECORD;
  v_isr_payroll NUMERIC := 0;
BEGIN
  SELECT * INTO s FROM accounting.fiscal_settings WHERE tenant_id = p_tenant;

  -- Ventas: FCF con IVA incluido; CCF/NC separados; anuladas fuera
  SELECT
    coalesce(sum(sg * debito), 0) AS debito,
    coalesce(sum(sg * neto), 0) AS ventas_netas,
    coalesce(sum(sg * neto) FILTER (WHERE rrenta = 0), 0) AS base_pago_cuenta,
    coalesce(sum(sg * riva), 0) AS ret_iva_clientes,
    coalesce(sum(sg * rrenta), 0) AS ret_renta_clientes,
    count(*) AS docs
  INTO v
  FROM (
    SELECT CASE WHEN coalesce(vt.metadata->>'tipoDocumento', d.tipo_dte, '') = '05' THEN -1 ELSE 1 END AS sg,
           CASE WHEN vt.kind = 'consumidor' AND vt.gravado IS NULL
                THEN accounting.fcf_iva(vt.monto, vt.iva)
                ELSE coalesce(vt.iva, round(coalesce(vt.gravado, 0) * 0.13, 2)) END AS debito,
           CASE WHEN vt.kind = 'consumidor' AND vt.gravado IS NULL
                THEN coalesce(vt.monto, 0) - accounting.fcf_iva(vt.monto, vt.iva)
                ELSE coalesce(vt.gravado, 0) + coalesce(vt.exento, 0) END AS neto,
           coalesce(accounting.num(d.dte_json->'resumen'->>'ivaRete1'), 0) + accounting.num(vt.metadata->>'ivaRetenido') AS riva,
           accounting.num(vt.metadata->>'retencionRenta') AS rrenta
    FROM public.ventas vt LEFT JOIN public.dtes d ON d.id = vt.dte_id
    WHERE vt.tenant_id = p_tenant AND vt.fecha BETWEEN v_from AND v_to
      AND NOT coalesce((vt.metadata->>'anulado')::BOOLEAN, false)
  ) x;

  -- Compras
  SELECT
    coalesce(sum(sg * coalesce(iva, 0)), 0) AS credito,
    coalesce(sum(sg * accounting.num(metadata->>'ivaPercibido')), 0) AS percepcion,
    coalesce(sum(sg * accounting.num(metadata->>'ivaRetenido')), 0) AS ret_iva_hechas,
    coalesce(sum(sg * accounting.num(metadata->>'retencionRenta')), 0) AS isr_compras,
    count(*) AS docs
  INTO c
  FROM (SELECT *, CASE WHEN metadata->>'tipoDocumento' = '05' THEN -1 ELSE 1 END AS sg FROM public.compras
         WHERE tenant_id = p_tenant AND fecha BETWEEN v_from AND v_to AND NOT coalesce((metadata->>'anulado')::BOOLEAN, false)) y;

  -- Renta retenida en planillas y liquidaciones (si el módulo existe)
  IF to_regclass('payroll.payrolls') IS NOT NULL THEN
    EXECUTE $q$
      SELECT coalesce((SELECT sum(isr) FROM payroll.payrolls WHERE tenant_id = $1 AND status = 'emitida' AND payment_date BETWEEN $2 AND $3), 0)
           + coalesce((SELECT sum(isr) FROM payroll.terminations WHERE tenant_id = $1 AND status = 'registrada' AND termination_date BETWEEN $2 AND $3), 0)
    $q$ INTO v_isr_payroll USING p_tenant, v_from, v_to;
  END IF;

  RETURN jsonb_build_object(
    'period', v_from,
    'ventas_docs', v.docs, 'compras_docs', c.docs,
    'debito', round(v.debito, 2), 'ventas_netas', round(v.ventas_netas, 2), 'base_pago_cuenta', round(v.base_pago_cuenta, 2),
    'ret_iva_clientes', round(v.ret_iva_clientes, 2), 'ret_renta_clientes', round(v.ret_renta_clientes, 2),
    'credito', round(c.credito, 2), 'percepcion', round(c.percepcion, 2), 'ret_iva_hechas', round(c.ret_iva_hechas, 2),
    'isr_compras', round(c.isr_compras, 2), 'isr_planilla', round(v_isr_payroll, 2),
    'pago_a_cuenta', round(v.base_pago_cuenta * coalesce(s.pago_a_cuenta_rate, 0.0175), 2));
END;
$$;

CREATE OR REPLACE FUNCTION accounting.plan_venta(p_tenant BIGINT, p_id BIGINT)
RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE
  v        public.ventas%ROWTYPE;
  s        accounting.settings;
  d        public.dtes%ROWTYPE;
  v_tipo   TEXT;
  v_nc     BOOLEAN;
  v_cond   INT;
  v_grav   NUMERIC(14,2);
  v_exen   NUMERIC(14,2);
  v_iva    NUMERIC(14,2);
  v_rrenta NUMERIC(14,2);
  v_riva   NUMERIC(14,2);
  v_total  NUMERIC(14,2);
  v_party  BIGINT;
  v_ref    TEXT;
  v_name   TEXT;
  v_debit_role TEXT;
  v_income BIGINT;
  v_lines  JSONB := '[]';
  v_sign   INT;
  v_doc    JSONB := NULL;
  v_days   INT;
BEGIN
  SELECT * INTO v FROM public.ventas WHERE id = p_id AND tenant_id = p_tenant;
  IF NOT FOUND THEN RETURN jsonb_build_object('skip', 'deleted'); END IF;
  s := accounting.get_settings(p_tenant);
  IF coalesce((v.metadata->>'anulado')::BOOLEAN, false) THEN RETURN jsonb_build_object('skip', 'anulado', 'date', v.fecha); END IF;
  IF s.posting_start_date IS NOT NULL AND v.fecha < s.posting_start_date THEN
    RETURN jsonb_build_object('skip', 'antes_del_inicio', 'date', v.fecha);
  END IF;

  IF v.dte_id IS NOT NULL THEN SELECT * INTO d FROM public.dtes WHERE id = v.dte_id; END IF;
  v_tipo := coalesce(NULLIF(v.metadata->>'tipoDocumento', ''), d.tipo_dte, CASE WHEN v.kind = 'consumidor' THEN '01' ELSE '03' END);
  v_nc := v_tipo = '05';
  v_cond := coalesce(NULLIF(d.dte_json->'resumen'->>'condicionOperacion', '')::INT,
                     NULLIF(v.metadata->>'condicionOperacion', '')::INT, 1);

  IF v.kind = 'consumidor' AND v.gravado IS NULL THEN
    -- FCF: el monto incluye IVA sólo en su parte gravada; la parte exenta no lleva IVA (031)
    v_total := coalesce(v.monto, 0);
    v_iva := accounting.fcf_iva(v.monto, v.iva);
    v_exen := accounting.fcf_exento(v.monto, v.iva, v.metadata);
    v_grav := v_total - v_iva - v_exen;
  ELSE
    v_grav := coalesce(v.gravado, 0);
    v_exen := coalesce(v.exento, 0);
    v_iva := coalesce(v.iva, round(v_grav * 0.13, 2));
    IF v.kind = 'consumidor' THEN v_iva := coalesce(v.iva, 0); END IF;
    v_total := v_grav + v_exen + v_iva;
  END IF;
  v_rrenta := accounting.num(v.metadata->>'retencionRenta');
  v_riva := coalesce(accounting.num(d.dte_json->'resumen'->>'ivaRete1'), 0) + accounting.num(v.metadata->>'ivaRetenido');
  IF v_total = 0 THEN RETURN jsonb_build_object('skip', 'monto_cero', 'date', v.fecha); END IF;

  v_ref := coalesce(NULLIF(v.metadata->>'numeroControl', ''), d.numero_control, NULLIF(v.metadata->>'numeroDocumento', ''),
                    NULLIF(v.metadata->>'codigoGeneracion', ''), 'Venta ' || v.id);
  v_name := coalesce(NULLIF(btrim(v.cliente_nombre), ''), NULLIF(btrim(v.metadata->>'cliente'), ''),
                     CASE WHEN v.kind = 'consumidor' THEN 'Consumidor final' ELSE 'Cliente sin nombre' END);
  v_party := accounting.match_party(p_tenant, coalesce(v.cliente_nit, v.metadata->>'nit'), v.cliente_nrc, NULL,
                                    CASE WHEN v.kind = 'contribuyente' THEN v_name END);

  -- Debe: crédito → CxC; contado → según configuración (caja / banco / CxC)
  v_debit_role := CASE WHEN v_cond = 2 OR v_nc THEN 'receivables' ELSE s.sales_cash_role END;
  v_income := coalesce((SELECT income_account_id FROM accounting.party_accounts WHERE tenant_id = p_tenant AND party_id = v_party),
                       accounting.role_account(p_tenant, 'income_sales'));
  v_sign := CASE WHEN v_nc THEN -1 ELSE 1 END;

  -- Neto a cobrar = total − retenciones que nos hace el cliente
  v_lines := jsonb_build_array(
    jsonb_build_object('role', v_debit_role, 'account_id', accounting.role_account(p_tenant, v_debit_role),
                       'amount', v_sign * (v_total - v_rrenta - v_riva), 'party_id', v_party, 'description', v_name),
    jsonb_build_object('account_id', CASE WHEN v_riva <> 0 THEN accounting.role_account(p_tenant, 'vat_withheld_by_customers') END,
                       'amount', v_sign * v_riva, 'description', 'IVA retenido por el cliente'),
    jsonb_build_object('account_id', CASE WHEN v_rrenta <> 0 THEN accounting.role_account(p_tenant, 'income_tax_withheld_by_customers') END,
                       'amount', v_sign * v_rrenta, 'description', 'Renta retenida por el cliente'),
    jsonb_build_object('account_id', CASE WHEN v_nc THEN coalesce(accounting.role_account_opt(p_tenant, 'sales_returns'), v_income) ELSE v_income END,
                       'amount', -v_sign * v_grav, 'description', CASE WHEN v_nc THEN 'Nota de crédito' ELSE 'Ventas gravadas' END),
    jsonb_build_object('account_id', CASE WHEN v_exen <> 0 THEN accounting.role_account(p_tenant, 'income_exempt') END,
                       'amount', -v_sign * v_exen, 'description', 'Ventas exentas'),
    jsonb_build_object('account_id', CASE WHEN v_iva <> 0 THEN accounting.role_account(p_tenant, 'vat_debit') END,
                       'amount', -v_sign * v_iva, 'description', 'IVA débito fiscal')
  );

  IF v_debit_role = 'receivables' THEN
    v_days := coalesce((SELECT credit_days FROM accounting.party_accounts WHERE tenant_id = p_tenant AND party_id = v_party), s.default_credit_days);
    v_doc := jsonb_build_object('kind', 'cxc', 'party_id', v_party, 'party_name', v_name,
      'party_nit', coalesce(v.cliente_nit, v.metadata->>'nit'), 'party_nrc', v.cliente_nrc,
      'doc_type', v_tipo, 'doc_number', v_ref, 'doc_date', v.fecha,
      'due_date', CASE WHEN v_cond = 2 THEN v.fecha + v_days ELSE v.fecha END,
      'amount', v_sign * (v_total - v_rrenta - v_riva), 'description', NULLIF(v.descripcion, ''));
  END IF;

  RETURN jsonb_build_object('date', v.fecha,
    'concept', CASE WHEN v_nc THEN 'Nota de crédito ' ELSE CASE v_tipo WHEN '01' THEN 'Factura ' WHEN '03' THEN 'CCF ' ELSE 'Venta ' END END || v_ref || ' · ' || v_name,
    'ref', v_ref, 'lines', accounting.amount_lines(v_lines), 'doc', v_doc);
END;
$$;

-- Re-contabilizar las FCF que tienen parte exenta (sólo las ya contabilizadas o con error).
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT v.tenant_id, v.id
      FROM public.ventas v
      JOIN accounting.document_postings p ON p.tenant_id = v.tenant_id AND p.module = 'ventas' AND p.source_id = v.id
     WHERE v.kind = 'consumidor' AND v.gravado IS NULL
       AND accounting.fcf_exento(v.monto, v.iva, v.metadata) > 0
  LOOP
    PERFORM accounting.try_sync_document(r.tenant_id, 'ventas', r.id);
  END LOOP;
END $$;
