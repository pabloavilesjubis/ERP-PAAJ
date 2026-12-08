import { describe, expect, it } from 'vitest';
import type { PrefacturaSnapshot } from '@/types/domain';
import { buildPrefacturaPdfData, cartToPrefacturaLines, emisorToPdf, prefacturaLinesToCart } from './prefactura';
import type { CartLine } from './payload';

const emisor = emisorToPdf({ emisor_nombre: 'MI EMPRESA SA', mh_nit: '0614-000000-000-0', emisor_nrc: '123456-7', emisor_email: 'e@e.com' });

const snap: PrefacturaSnapshot = {
  clienteId: null,
  createdAt: '2026-12-08T00:00:00Z',
  lines: [
    { productoId: 'a', nombre: 'Servicio gravado', tipo: 'servicio', uniMedida: 59, cantidad: 2, precioUnitario: 100 },
    { productoId: 'b', nombre: 'Servicio exento', tipo: 'servicio', uniMedida: 59, cantidad: 1, precioUnitario: 50, exento: true },
  ],
};

describe('prefactura snapshot ↔ carrito', () => {
  it('roundtrip preserva precio y exento', () => {
    const cart = prefacturaLinesToCart(snap.lines);
    expect(cart.map(l => l.producto.exento ?? false)).toEqual([false, true]);
    expect(cart.map(l => l.precioUnitario)).toEqual([100, 50]);
    const back = cartToPrefacturaLines(cart);
    expect(back[0]!.nombre).toBe('Servicio gravado');
    expect(back[1]!.exento).toBe(true);
  });
});

describe('PDF de prefactura (sin sello)', () => {
  it('marca borrador, sin sello, y clasifica exento/gravado', () => {
    const d = buildPrefacturaPdfData({ tipo: 'ccf', snapshot: snap, cliente: null, emisor, fecha: '2026-12-08' });
    expect(d.borrador).toBe(true);
    expect(d.selloRecibido).toBeNull();
    expect(d.numeroControl).toBe('PREFACTURA');
    expect(d.totales.totalGravada).toBe(200);
    expect(d.totales.totalExenta).toBe(50);
    // CCF: IVA 13% solo sobre lo gravado (200)
    expect(d.totales.iva).toBeCloseTo(26, 2);
  });
});
