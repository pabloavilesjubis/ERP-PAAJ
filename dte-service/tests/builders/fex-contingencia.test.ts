import { describe, expect, it } from 'vitest';
import { buildFex } from '../../src/dte/builders/fex.js';
import { buildContingencia } from '../../src/dte/builders/contingencia.js';
import { buildAnulacion } from '../../src/dte/builders/anulacion.js';
import { validateAgainstSchema } from '../../src/dte/validate.js';
import type { Config } from '../../src/config.js';

const cfg: Config = {
  NODE_ENV: 'test', LOG_LEVEL: 'info', PORT: 3000,
  MH_ENV: 'sandbox',
  MH_NIT: '06140000000000', MH_PASSWORD: 'x',
  FIRMADOR_URL: 'http://x', FIRMADOR_NIT: '06140000000000', FIRMADOR_PASSWORD: 'x',
  EMISOR_NRC: '123456-7', EMISOR_NOMBRE: 'TEST SA DE CV',
  EMISOR_COD_ACTIVIDAD: '47711', EMISOR_DESC_ACTIVIDAD: 'Comercio',
  EMISOR_NOMBRE_COMERCIAL: 'TEST', EMISOR_TIPO_ESTABLECIMIENTO: '02',
  EMISOR_DEPARTAMENTO: '06', EMISOR_MUNICIPIO: '14', EMISOR_COMPLEMENTO: 'Calle X',
  EMISOR_TELEFONO: '22220000', EMISOR_EMAIL: 'test@test.sv',
  PUNTO_VENTA_ESTABLECIMIENTO: 'C001', PUNTO_VENTA_PUNTO: '0001',
  STORAGE_DIR: '/tmp/dte-test', BEON_ALLOWED_ORIGINS: '',
};
const receptor = {
  nombre: 'CLIENTE DEL EXTERIOR SA', codPais: '9483', nombrePais: 'Guatemala', complemento: 'Zona 10, Ciudad de Guatemala',
  tipoDocumento: '37', numDocumento: '1234567K', nombreComercial: null, tipoPersona: 2 as const, descActividad: 'Comercio',
  telefono: '50222222222', correo: 'compras@example.com',
};

describe('factura de exportación', () => {
  it('servicio exportado: tasa 0 % (C3), sin recinto ni régimen, cumple el esquema', () => {
    const dte = buildFex({ ...cfg, EMISOR_NRC: '1234567', EMISOR_NOMBRE_COMERCIAL: 'EMPRESA DE PRUEBA' }, { consecutivo: 1, receptor, tipoItemExpor: 2, items: [
      { cantidad: 2, codigo: null, uniMedida: 99, descripcion: 'Flete internacional', precioUni: 150, montoDescu: 0, ventaGravada: 300, noGravado: 0 },
    ], pagos: [{ codigo: '01', montoPago: 300, referencia: null, plazo: null, periodo: null }] });
    expect(dte.identificacion.numeroControl).toMatch(/^DTE-11-/);
    expect(dte.cuerpoDocumento[0]!.tributos).toEqual(['C3']);
    expect(dte.resumen.totalPagar).toBe(300);
    expect(dte.emisor.recintoFiscal).toBeNull();
    expect(() => validateAgainstSchema('fex', dte)).not.toThrow();
  });
});

describe('evento de contingencia', () => {
  it('lista los DTE y cumple el esquema', () => {
    const ev = buildContingencia(cfg, {
      documentos: [{ codigoGeneracion: '0EE1D031-EE4E-48A7-AF98-B36C48851F93', tipoDoc: '01' }],
      inicio: new Date(2026, 11, 1, 8, 0, 0), fin: new Date(2026, 11, 1, 9, 0, 0), tipoContingencia: 3, motivoContingencia: 'Falla de internet',
      responsable: { nombre: 'RESPONSABLE', tipoDocumento: '13', numeroDocumento: '012345678' },
    });
    expect(ev.detalleDTE).toHaveLength(1);
    expect(() => validateAgainstSchema('contingencia', ev)).not.toThrow();
  });
});

describe('anulación de factura a consumidor anónimo', () => {
  it('receptor null y teléfono/correo presentes', () => {
    const ev = buildAnulacion(cfg, {
      tipoDte: '01', codigoGeneracion: '0EE1D031-EE4E-48A7-AF98-B36C48851F93', selloRecibido: '2026FD6839ECD82449C8AA91EDEAA2735F4ASEFB',
      numeroControl: 'DTE-01-M001P001-000000000000001', fecEmi: '2026-11-30', montoIva: 1.5,
      tipoDocumentoReceptor: null, numDocumentoReceptor: null, nombreReceptor: null,
      tipoAnulacion: 2, motivoAnulacion: 'Rescision de la operacion', nombreResponsable: 'RESPONSABLE', tipDocResponsable: '13',
      numDocResponsable: '012345678', nombreSolicita: 'RESPONSABLE', tipDocSolicita: '13', numDocSolicita: '012345678',
    });
    expect(ev.documento).toMatchObject({ tipoDocumento: null, telefono: null, correo: null });
    expect(ev.emisor.nomEstablecimiento).toBeTruthy();
    expect(() => validateAgainstSchema('anulacion', ev)).not.toThrow();
  });
});
