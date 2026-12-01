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

import { validateAgainstSchema } from '../src/dte/validate.js';
describe('esquema de invalidación', () => {
  const evento = (numeroControl: string, tipoDte: string) => ({
    identificacion: { version: 2, ambiente: '01', codigoGeneracion: '604E2CF0-3205-4BF9-976A-12C71BFBEE37', fecAnula: '2026-11-30', horAnula: '22:40:00' },
    emisor: { nit: '06140101000000', nombre: 'EMPRESA DE PRUEBA', tipoEstablecimiento: '01', nomEstablecimiento: 'PRUEBA', codEstableMH: null, codEstable: 'M001', codPuntoVentaMH: null, codPuntoVenta: 'P001', telefono: '22222222', correo: 'a@b.com' },
    documento: { tipoDte, codigoGeneracion: 'B3F22DEB-4B71-4867-B675-E3049E030D5E', selloRecibido: '2026AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', numeroControl, fecEmi: '2026-11-30', montoIva: 0, codigoGeneracionR: null, tipoDocumento: '13', numDocumento: '012345678', nombre: 'Persona de Prueba', telefono: '70000000', correo: 'm@b.com' },
    motivo: { tipoAnulacion: 2, motivoAnulacion: 'Se rescinde la operacion', nombreResponsable: 'EMPRESA DE PRUEBA', tipDocResponsable: '36', numDocResponsable: '06140101000000', nombreSolicita: 'EMPRESA DE PRUEBA', tipDocSolicita: '36', numDocSolicita: '06140101000000' },
  });
  it('acepta la FSE (tipo 14) y el CCF', () => {
    expect(() => validateAgainstSchema('anulacion', evento('DTE-14-M001P001-000000000000013', '14'))).not.toThrow();
    expect(() => validateAgainstSchema('anulacion', evento('DTE-03-M001P001-000000000000067', '03'))).not.toThrow();
  });
  it('rechaza un número de control mal formado', () => {
    expect(() => validateAgainstSchema('anulacion', evento('DTE-14-M001P001-13', '14'))).toThrow();
  });
});
