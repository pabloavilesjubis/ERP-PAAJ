import { describe, expect, it } from 'vitest';
import type { Producto } from '@/types/domain';
import { calcCartTotals, lineasParaDte, type CartLine } from './payload';

const prod = { id: 'p', nombre: 'Servicio', tipo: 'servicio', precioUnitario: '100', uniMedida: 99, activo: true } as Producto;
const linea = (modo?: 'mas_iva' | 'con_iva', precio = 100): CartLine => ({ producto: prod, cantidad: 1, precioUnitario: precio, modo });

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
