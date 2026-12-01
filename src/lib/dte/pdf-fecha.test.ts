import { describe, expect, it } from 'vitest';
import { extractPdfData } from './pdf';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jws = `${b64({ alg: 'RS512' })}.${b64({ identificacion: { fecEmi: '2026-11-30', horEmi: '18:25:26', ambiente: '01' }, resumen: {} })}.firma`;

describe('fecha del PDF y del QR', () => {
  it('usa la fecha firmada en el DTE aunque la venta tenga otra', () => {
    const d = extractPdfData({ tipo: 'ccf', codigoGeneracion: 'AC0A9B08-DE7D-4C7B-8325-1E69F45B06C2', numeroControl: 'DTE-03-M001P001-000000000000001',
      selloRecibido: 'S', fecha: '2026-12-01', cliente: 'Cliente', total: 678, documentoJws: jws, anulado: false });
    expect(d.fecha).toBe('2026-11-30');
  });
});
