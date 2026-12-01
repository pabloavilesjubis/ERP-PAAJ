import { describe, expect, it } from 'vitest';
import { buildQrUrl, fechaEmision } from '../src/beon/pdf.js';
import type { DteRecord } from '../src/beon/storage.js';

const rec = (over: Partial<DteRecord>) => ({ ambiente: '01', codigo_generacion: 'AC0A9B08-DE7D-4C7B-8325-1E69F45B06C2', fec_emi: '2026-11-30', dte_json: null, ...over }) as DteRecord;

describe('fecha de emisión en el QR del MH', () => {
  it('con fec_emi como Date de Postgres sale YYYY-MM-DD', () => {
    expect(fechaEmision(rec({ fec_emi: new Date(2026, 10, 30) as unknown as string }))).toBe('2026-11-30');
  });
  it('la fecha firmada en el DTE manda', () => {
    expect(buildQrUrl(rec({ fec_emi: '2026-12-01', dte_json: { identificacion: { fecEmi: '2026-11-30' } } as unknown as DteRecord['dte_json'] })))
      .toBe('https://admin.factura.gob.sv/consultaPublica?ambiente=01&codGen=AC0A9B08-DE7D-4C7B-8325-1E69F45B06C2&fechaEmi=2026-11-30');
  });
});
