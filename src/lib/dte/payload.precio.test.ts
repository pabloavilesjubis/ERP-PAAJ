import { describe, expect, it } from 'vitest';
import type { Producto } from '@/types/domain';
import { buildCcfData, buildFcfData, calcCartTotals, lineasParaDte, type CartLine } from './payload';

const prod = { id: 'p', nombre: 'Servicio', tipo: 'servicio', precioUnitario: '100', uniMedida: 99, activo: true } as Producto;
const prodExento = { ...prod, id: 'e', nombre: 'Servicio exento', exento: true } as Producto;
const linea = (modo?: 'mas_iva' | 'con_iva', precio = 100): CartLine => ({ producto: prod, cantidad: 1, precioUnitario: precio, modo });
const lineaExenta = (precio = 100): CartLine => ({ producto: prodExento, cantidad: 1, precioUnitario: precio });
const receptorCompleto = {
  nombre: 'Cliente SA', nit: '06141234567890', nrc: '123456', codActividad: '47711', giro: 'Comercio',
  departamento: '06', municipio: '14', direccion: 'Calle 1', email: 'c@c.com', tipo: 'Cliente',
} as never;

describe('precio + IVA o IVA incluido', () => {
  it('servicio «más IVA» en factura de consumidor: se cobra con el 13 % encima', () => {
    const t = calcCartTotals(lineasParaDte([linea('mas_iva')], 'fcf'), 'fcf');
    expect(t.total).toBe(113);
    expect(t.iva).toBe(13);
  });
  it('«IVA incluido» en CCF: la base es el precio sin IVA', () => {
    const t = calcCartTotals(lineasParaDte([linea('con_iva', 113)], 'ccf'), 'ccf');
    expect(t.subtotal).toBe(100);
    expect(t.total).toBe(113);
  });
  it('sin modo: igual que antes (FCF con IVA incluido, CCF sin IVA)', () => {
    expect(calcCartTotals(lineasParaDte([linea()], 'fcf'), 'fcf').total).toBe(100);
    expect(calcCartTotals(lineasParaDte([linea()], 'ccf'), 'ccf').total).toBe(113);
  });
});

describe('ítems exentos de IVA', () => {
  it('un ítem exento no suma IVA y queda como base exenta (CCF)', () => {
    const t = calcCartTotals(lineasParaDte([lineaExenta(100)], 'ccf'), 'ccf');
    expect(t.exento).toBe(100);
    expect(t.gravado).toBe(0);
    expect(t.iva).toBe(0);
    expect(t.total).toBe(100);
  });
  it('mezcla gravado + exento: IVA solo sobre lo gravado (CCF)', () => {
    const t = calcCartTotals(lineasParaDte([linea(undefined, 100), lineaExenta(50)], 'ccf'), 'ccf');
    expect(t.gravado).toBe(100);
    expect(t.exento).toBe(50);
    expect(t.iva).toBe(13);
    expect(t.total).toBe(163);   // 100 + 13 IVA + 50 exento
  });
  it('no aplica conversión de precio «más IVA» a un exento (FCF)', () => {
    const l = { ...lineaExenta(100), modo: 'mas_iva' as const };
    const t = calcCartTotals(lineasParaDte([l], 'fcf'), 'fcf');
    expect(t.total).toBe(100);   // no se le suma el 13 %
    expect(t.iva).toBe(0);
  });
  it('el DTE lleva el monto en ventaExenta y sin tributo IVA', () => {
    const [fcfItem] = (buildFcfData({ lines: lineasParaDte([lineaExenta(100)], 'fcf') }).items as Array<Record<string, unknown>>);
    expect(fcfItem.ventaExenta).toBe(100);
    expect(fcfItem.ventaGravada).toBe(0);
    const [ccfItem] = (buildCcfData({ lines: lineasParaDte([lineaExenta(100)], 'ccf'), receptor: receptorCompleto }).items as Array<Record<string, unknown>>);
    expect(ccfItem.ventaExenta).toBe(100);
    expect(ccfItem.ventaGravada).toBe(0);
    expect(ccfItem.tributos).toBeNull();
  });
});
