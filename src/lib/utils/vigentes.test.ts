import { describe, expect, it } from 'vitest';
import type { VentaConsumidor } from '@/types/domain';
import { buildAnexoConsumidorFinal } from './anexo-consumidor-final';
import { vigentes, esPrefactura } from './vigentes';

const venta = (id: string, monto: string, anulado?: boolean) => ({
  id, fecha: '2026-11-30', descripcion: 'Venta', monto,
  metadata: { numeroControl: `DTE-01-M001P000-00000000000000${id}`, codigoGeneracion: `CG-${id}`, selloRecibido: `S-${id}`, ...(anulado ? { anulado: true } : {}) },
}) as unknown as VentaConsumidor;

describe('ventas invalidadas', () => {
  const ventas = [venta('1', '100.00'), venta('2', '3138.89', true)];
  it('no suman en los totales', () => {
    expect(vigentes(ventas).map(v => v.id)).toEqual(['1']);
  });
  it('no van al anexo de consumidor final', () => {
    const r = buildAnexoConsumidorFinal({ month: 10, year: 2026, ventas });
    expect(r.rowCount).toBe(1);
    expect(r.totalAmount).toBeCloseTo(100, 2);
  });
});

describe('prefacturas (borradores)', () => {
  const pref = {
    id: 'p1', fecha: '2026-11-30', descripcion: 'PREFACTURA: 1× X', monto: '50.00',
    metadata: { prefactura: { clienteId: null, createdAt: '2026-11-30T00:00:00Z', lines: [] } },
  } as unknown as VentaConsumidor;
  const real = venta('9', '100.00');

  it('esPrefactura detecta el borrador', () => {
    expect(esPrefactura(pref)).toBe(true);
    expect(esPrefactura(real)).toBe(false);
  });
  it('no cuentan como vigentes (no suman en totales)', () => {
    expect(vigentes([pref, real]).map(v => v.id)).toEqual(['9']);
  });
  it('no van al anexo de consumidor final', () => {
    const r = buildAnexoConsumidorFinal({ month: 10, year: 2026, ventas: [pref, real] });
    expect(r.rowCount).toBe(1);
  });
});
