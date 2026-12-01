import { describe, expect, it } from 'vitest';
import { computeTaxSummary } from './tax';
import { clienteRetieneRenta, retencionRentaDe } from './retencion-clientes';
import type { VentaConsumidor, VentaContribuyente } from '@/types/domain';

const vc = (monto: string, anulado = false): VentaConsumidor =>
  ({ id: monto, fecha: '2026-11-30', descripcion: '', monto, metadata: anulado ? { anulado: true } : {} }) as VentaConsumidor;
const vt = (gravado: string, meta: Record<string, unknown> = {}, fecha = '2026-11-30'): VentaContribuyente =>
  ({ id: gravado + fecha, fecha, cliente: 'AIRBOX SA DE CV', nrc: '2370214', descripcion: '', gravado, exento: '0.00', metadata: { tipoDocumento: '03', nit: '06140101000000', ...meta } }) as VentaContribuyente;

describe('resumen fiscal', () => {
  it('la factura de consumidor trae el IVA incluido y las invalidadas no suman', () => {
    const s = computeTaxSummary({ ventasConsumidor: [vc('113.00'), vc('3138.89', true)], ventasContribuyente: [], compras: [], month: 10, year: 2026 });
    expect(s.totalVentasConsumidor).toBeCloseTo(100, 2);
    expect(s.ivaDebito).toBeCloseTo(13, 2);
    expect(s.pagoACuenta).toBeCloseTo(1.75, 2);
    expect(s.countVc).toBe(1);
  });
  it('la nota de crédito resta', () => {
    const s = computeTaxSummary({ ventasConsumidor: [], ventasContribuyente: [vt('100.00'), vt('40.00', { tipoDocumento: '05' })], compras: [], month: 10, year: 2026 });
    expect(s.totalVentasContribuyenteGravado).toBeCloseTo(60, 2);
    expect(s.ivaDebito).toBeCloseTo(7.8, 2);
  });
  it('en modo año suma todo el año', () => {
    const s = computeTaxSummary({ ventasConsumidor: [], ventasContribuyente: [vt('100.00'), vt('100.00', {}, '2026-01-05')], compras: [], month: 10, year: 2026, mode: 'annual' });
    expect(s.totalVentas).toBeCloseTo(200, 2);
  });
});

describe('retención de renta del cliente', () => {
  it('si su último CCF vigente tuvo retención, el nuevo también', () => {
    const hist = [vt('2777.78', { retencionRenta: '277.78' }, '2026-09-29')];
    expect(clienteRetieneRenta(hist, { nit: '0614-010100-000-0', nrc: '', nombre: '' })).toBe(true);
    expect(clienteRetieneRenta(hist, { nit: '', nrc: '237021-4', nombre: '' })).toBe(true);
    expect(clienteRetieneRenta(hist, { nit: '99999999999999', nrc: '1', nombre: 'OTRO' })).toBe(false);
    expect(retencionRentaDe(2777.78)).toBe('277.78');
  });
  it('si su último CCF no la tuvo, no se aplica', () => {
    const hist = [vt('100.00', { retencionRenta: '10.00' }, '2026-08-01'), vt('100.00', {}, '2026-10-01')];
    expect(clienteRetieneRenta(hist, { nit: '06140101000000' })).toBe(false);
  });
});
