import { describe, expect, it } from 'vitest';
import { conDatosDelDteGuardado, type AnulacionInput } from '../src/dte/builders/anulacion.js';

const input = {
  tipoDte: '03', codigoGeneracion: 'BC4B576B-083D-4FEE-9987-A478C87F30E5', selloRecibido: 'X', numeroControl: 'DTE-03-X',
  fecEmi: '2026-12-01', montoIva: 310.92, tipoAnulacion: 2, motivoAnulacion: 'Duplicado',
  nombreResponsable: 'A', tipDocResponsable: '36', numDocResponsable: '1', nombreSolicita: 'A', tipDocSolicita: '36', numDocSolicita: '1',
} as AnulacionInput;

describe('anulación con los datos del DTE guardado', () => {
  it('la fecha firmada en el DTE manda sobre la del navegador', () => {
    const r = conDatosDelDteGuardado(input, {
      tipo_dte: '03', numero_control: 'DTE-03-M001P001-000000000000067', sello_recibido: '2026E68F',
      fec_emi: new Date(2026, 10, 30), dte_json: { identificacion: { fecEmi: '2026-11-30' } },
    });
    expect(r.fecEmi).toBe('2026-11-30');
    expect(r.numeroControl).toBe('DTE-03-M001P001-000000000000067');
    expect(r.selloRecibido).toBe('2026E68F');
    expect(r.motivoAnulacion).toBe('Duplicado');
  });
  it('sin JSON firmado usa la columna (Date de Postgres en hora local)', () => {
    expect(conDatosDelDteGuardado(input, { tipo_dte: '03', numero_control: 'N', sello_recibido: null, fec_emi: new Date(2026, 10, 30) }).fecEmi).toBe('2026-11-30');
  });
  it('sin DTE guardado deja lo que mandó el cliente', () => {
    expect(conDatosDelDteGuardado(input, null).fecEmi).toBe('2026-12-01');
  });
});
