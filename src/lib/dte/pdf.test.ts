import { describe, expect, it } from 'vitest';
import { buildDtePdf, extractPdfData, type PdfData } from './pdf';

const base: PdfData = {
  tipo: 'ccf', codigoGeneracion: '1A2B3C4D-0000-4000-8000-00000000ABCD', numeroControl: 'DTE-03-M001P001-000000000000001',
  selloRecibido: '2026' + 'A'.repeat(36), fecha: '2026-10-30', horaEmision: '10:00:00', ambiente: '01', anulado: false,
  emisor: { nombre: 'EMPRESA DE PRUEBA SA DE CV', nit: '06140101261234', nrc: '1234567', actividad: 'Servicios', direccion: 'San Salvador', correo: 'fe@test.sv' },
  receptor: { nombre: 'CLIENTE SA DE CV', nit: '06140101269999', nrc: '7654321' },
  items: [{ descripcion: 'Servicio', cantidad: 1, precioUni: 100, total: 100 }],
  totales: { subtotal: 100, iva: 13, total: 113 },
  totalEnLetras: 'CIENTO TRECE 00/100 DÓLARES',
};
const text = async (d: PdfData) => (await buildDtePdf(d)).output();

describe('PDF carta del DTE', () => {
  it('trae la identificación que exige la representación gráfica', async () => {
    const t = await text(base);
    for (const s of ['COMPROBANTE DE', 'DITO FISCAL', 'AMBIENTE DE PRODUCCI', 'VENTAS GRAVADAS', 'DTE-03-M001P001-000000000000001', '1A2B3C4D-0000-4000-8000-00000000ABCD',
      'Modelo de facturaci'.toUpperCase().slice(0, 10), 'TOTAL A PAGAR', '$113.00', 'gina 1 de 1']) expect(t).toContain(s);
  });

  it('pagina el detalle largo y marca el anulado', async () => {
    const many = { ...base, anulado: true, items: Array.from({ length: 60 }, (_, i) => ({ descripcion: `Artículo ${i + 1}`, cantidad: 1, precioUni: 1, total: 1 })) };
    const doc = await buildDtePdf(many);
    expect(doc.getNumberOfPages()).toBeGreaterThan(1);
    const t = doc.output();
    expect(t).toContain('DOCUMENTO ANULADO');
    expect(t).toContain('continuaci');
  });

  it('toma el tipo real del JSON firmado (FEX y sujeto excluido)', async () => {
    const jws = (o: unknown) => `e30.${btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/=+$/, '')}.x`;
    const fex = extractPdfData({
      tipo: 'ccf', codigoGeneracion: 'A', numeroControl: 'DTE-11-M001P001-000000000000001', selloRecibido: null,
      fecha: '2026-11-30', cliente: 'X', total: 500, anulado: false,
      documentoJws: jws({
        identificacion: { tipoDte: '11', version: 1, ambiente: '00' },
        emisor: { nombre: 'EXPORTA SA', tipoItemExpor: 2 },
        receptor: { nombre: 'ACME INC', nombrePais: 'Estados Unidos', complemento: 'Miami', tipoDocumento: '37', numDocumento: 'EIN-1', tipoPersona: 2 },
        cuerpoDocumento: [{ descripcion: 'Servicio', cantidad: 1, precioUni: 500, ventaGravada: 500, noGravado: 0 }],
        resumen: { totalGravada: 500, montoTotalOperacion: 500, totalNoGravado: 0, totalPagar: 500, flete: 0, seguro: 0, codIncoterms: '10', descIncoterms: 'DAP' },
      }),
    });
    expect(fex.tipo).toBe('fex');
    expect(fex.receptor?.pais).toBe('Estados Unidos');
    const tf = (await buildDtePdf(fex)).output();
    for (const s of ['FACTURA DE', 'EXPORTACI', 'Estados Unidos', 'INCOTERMS', 'SIN VALIDEZ']) expect(tf).toContain(s);

    const fse = extractPdfData({
      tipo: 'fcf', codigoGeneracion: 'B', numeroControl: 'DTE-14-M001P001-000000000000001', selloRecibido: null,
      fecha: '2026-11-30', cliente: 'Y', total: 90, anulado: false,
      documentoJws: jws({
        identificacion: { tipoDte: '14', version: 1, ambiente: '01' },
        emisor: { nombre: 'COMPRADORA SA' },
        sujetoExcluido: { nombre: 'JUAN PEREZ', tipoDocumento: '13', numDocumento: '012345678', descActividad: 'Agricultor' },
        cuerpoDocumento: [{ descripcion: 'Maíz', cantidad: 10, precioUni: 10, compra: 100 }],
        resumen: { totalCompra: 100, subTotal: 100, reteRenta: 10, totalPagar: 90 },
      }),
    });
    expect(fse.tipo).toBe('fse');
    const ts = (await buildDtePdf(fse)).output();
    for (const s of ['SUJETO EXCLUIDO', 'JUAN PEREZ', '01234567-8', 'Total de compras']) expect(ts).toContain(s);
  });
});
