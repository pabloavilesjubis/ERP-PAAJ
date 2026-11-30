-- Factura de exportación (tipo 11): correlativos y DTEs emitidos
ALTER TABLE tenant_correlativos DROP CONSTRAINT IF EXISTS tenant_correlativos_tipo_dte_check;
ALTER TABLE tenant_correlativos ADD CONSTRAINT tenant_correlativos_tipo_dte_check
  CHECK (tipo_dte IN ('01', '03', '05', '11', '14'));

ALTER TABLE dtes DROP CONSTRAINT IF EXISTS dtes_tipo_dte_check;
ALTER TABLE dtes ADD CONSTRAINT dtes_tipo_dte_check
  CHECK (tipo_dte IN ('01', '03', '05', '11', '14'));
