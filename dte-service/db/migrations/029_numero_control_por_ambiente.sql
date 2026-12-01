-- El número de control es único por empresa Y ambiente: las pruebas (00) y
-- producción (01) llevan correlativos independientes (producción empieza en 1).
ALTER TABLE dtes DROP CONSTRAINT IF EXISTS dtes_tenant_id_numero_control_key;
DROP INDEX IF EXISTS dtes_tenant_id_numero_control_key;
CREATE UNIQUE INDEX IF NOT EXISTS dtes_tenant_ambiente_numero_control_key ON dtes (tenant_id, ambiente, numero_control);
