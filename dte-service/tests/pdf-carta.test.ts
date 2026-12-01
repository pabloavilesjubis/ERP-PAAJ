import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import QRCode from 'qrcode';
import { describe, expect, it } from 'vitest';
import { renderCarta } from '../src/beon/pdf-carta.js';
import type { DteRecord } from '../src/beon/storage.js';

const rec = (tipoDte: string, dte: Record<string, unknown>, extra: Partial<DteRecord> = {}) => ({
  tipo_dte: tipoDte, estado: 'EMITIDO', ambiente: '01', codigo_generacion: '1A2B3C4D-0000-4000-8000-00000000ABCD',
  numero_control: `DTE-${tipoDte}-M001P001-000000000000001`, sello_recibido: '2026' + 'A'.repeat(36), fh_procesamiento: null,
  fec_emi: '2026-11-30', hor_emi: '10:00:00', dte_json: { identificacion: { tipoDte, version: 1 }, ...dte }, ...extra,
}) as unknown as DteRecord;

async function render(r: DteRecord): Promise<Buffer> {
  const dir = mkdtempSync(path.join(tmpdir(), 'carta-'));
  const file = path.join(dir, 'x.pdf');
  await renderCarta(file, r, await QRCode.toDataURL('https://admin.factura.gob.sv/consultaPublica', { margin: 0 }));
  return readFileSync(file);
}

describe('PDF carta del DTE (servidor)', () => {
  const emisor = { nombre: 'EMPRESA SA DE CV', nit: '06140101261234', nrc: '1234567', descActividad: 'Servicios', direccion: { departamento: '06', complemento: 'San Salvador' }, correo: 'fe@test.sv' };
  for (const [tipo, extra] of [
    ['01', { receptor: null, resumen: { totalGravada: 113, subTotal: 113, totalIva: 13, totalPagar: 113 } }],
    ['03', { receptor: { nombre: 'CLIENTE SA', nit: '06140101269999', nrc: '7654321' }, resumen: { totalGravada: 100, subTotal: 100, tributos: [{ codigo: '20', valor: 13 }], montoTotalOperacion: 113, totalPagar: 113 } }],
    ['11', { receptor: { nombre: 'ACME INC', nombrePais: 'Estados Unidos', tipoDocumento: '37', numDocumento: 'X1', tipoPersona: 2 }, resumen: { totalGravada: 500, montoTotalOperacion: 500, totalPagar: 500, codIncoterms: '10', descIncoterms: 'DAP' } }],
    ['14', { sujetoExcluido: { nombre: 'JUAN PEREZ', tipoDocumento: '13', numDocumento: '012345678' }, resumen: { totalCompra: 100, subTotal: 100, reteRenta: 10, totalPagar: 90 } }],
  ] as const) {
    it(`genera el PDF del tipo ${tipo}`, async () => {
      const pdf = await render(rec(tipo, { emisor, cuerpoDocumento: [{ numItem: 1, descripcion: 'Servicio', cantidad: 1, precioUni: 100, ventaGravada: 100, compra: 100 }], ...extra }));
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(pdf.length).toBeGreaterThan(3000);
    });
  }

  it('pagina un detalle largo y soporta anulado', async () => {
    const cuerpo = Array.from({ length: 70 }, (_, i) => ({ numItem: i + 1, descripcion: `Artículo ${i + 1}`, cantidad: 1, precioUni: 1, ventaGravada: 1 }));
    const pdf = await render(rec('03', { emisor, receptor: { nombre: 'C' }, cuerpoDocumento: cuerpo, resumen: { totalPagar: 79.1 } }, { estado: 'ANULADO' }));
    expect((pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThan(1);
  });
});
