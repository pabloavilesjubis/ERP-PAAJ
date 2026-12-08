import type { Contribuyente, PrefacturaLinea, PrefacturaSnapshot, Producto } from '@/types/domain';
import { downloadDtePdf, pdfDataFromDteJson, type PdfData } from './pdf';
import { calcCartTotals, lineasParaDte, type CartLine } from './payload';
import type { DteTipo } from './client';

/**
 * Prefactura = borrador interno del POS que aún NO se transmite al MH (sin
 * sello). Se guarda como una venta con metadata.prefactura y luego puede
 * promoverse a FCF/CCF (emisión real) o descargarse como PDF sin validez fiscal.
 *
 * Aquí viven las conversiones carrito ↔ snapshot y la generación del PDF.
 */

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Carrito del POS → snapshot persistible. */
export function cartToPrefacturaLines(cart: CartLine[]): PrefacturaLinea[] {
  return cart.map(l => ({
    productoId: l.producto.id,
    codigo: l.producto.codigo,
    nombre: l.producto.nombre,
    tipo: l.producto.tipo,
    uniMedida: l.producto.uniMedida,
    cantidad: l.cantidad,
    precioUnitario: l.precioUnitario,
    modo: l.modo,
    exento: l.producto.exento,
  }));
}

/**
 * Snapshot → carrito. Reconstruye un `Producto` mínimo desde el snapshot (no
 * depende de que el producto siga existiendo en el catálogo), preservando el
 * precio y la marca de exento con que se guardó.
 */
export function prefacturaLinesToCart(lines: PrefacturaLinea[]): CartLine[] {
  return lines.map(l => {
    const producto: Producto = {
      id: l.productoId,
      codigo: l.codigo,
      nombre: l.nombre,
      tipo: l.tipo,
      precioUnitario: l.precioUnitario.toFixed(2),
      uniMedida: l.uniMedida,
      activo: true,
      precioModo: l.modo,
      exento: l.exento,
    };
    return { producto, cantidad: l.cantidad, precioUnitario: l.precioUnitario, modo: l.modo };
  });
}

/** Mapea el emisor de /v2/company al shape que usa el PDF. */
export interface EmisorCompany {
  emisor_nombre?: string | null;
  emisor_nombre_comercial?: string | null;
  mh_nit?: string | null;
  emisor_nrc?: string | null;
  emisor_cod_actividad?: string | null;
  emisor_desc_actividad?: string | null;
  emisor_complemento?: string | null;
  emisor_departamento?: string | null;
  emisor_municipio?: string | null;
  emisor_telefono?: string | null;
  emisor_email?: string | null;
}

export function emisorToPdf(em: EmisorCompany | null | undefined): PdfData['emisor'] {
  return {
    nombre: em?.emisor_nombre ?? 'Mi empresa',
    nombreComercial: em?.emisor_nombre_comercial ?? null,
    nit: (em?.mh_nit ?? '').replace(/\D/g, ''),
    nrc: (em?.emisor_nrc ?? '').replace(/\D/g, ''),
    actividad: em?.emisor_desc_actividad ?? '',
    codActividad: em?.emisor_cod_actividad ?? undefined,
    direccion: em?.emisor_complemento ?? '',
    telefono: em?.emisor_telefono ?? undefined,
    correo: em?.emisor_email ?? '',
    departamento: em?.emisor_departamento ?? undefined,
    municipio: em?.emisor_municipio ?? undefined,
  };
}

/**
 * Construye el PdfData de una prefactura (marca borrador = true: sin sello ni
 * QR del MH). `tipo` define solo la convención de precios/plantilla del preview
 * (FCF: IVA incluido · CCF: IVA aparte); la prefactura en sí es neutra hasta que
 * se promueva. No valida al receptor (a diferencia de la emisión real).
 */
export function buildPrefacturaPdfData(args: {
  tipo: 'fcf' | 'ccf';
  snapshot: PrefacturaSnapshot;
  cliente: Contribuyente | null;
  emisor: PdfData['emisor'];
  fecha: string;
}): PdfData {
  const cart = prefacturaLinesToCart(args.snapshot.lines);
  const dteLines = lineasParaDte(cart, args.tipo as DteTipo);
  const totals = calcCartTotals(dteLines, args.tipo as DteTipo);

  const cuerpoDocumento = dteLines.map(l => {
    const monto = round2(l.precioUnitario * l.cantidad);
    const exento = !!l.producto.exento;
    return {
      descripcion: l.producto.nombre,
      cantidad: l.cantidad,
      precioUni: round2(l.precioUnitario),
      uniMedida: l.producto.uniMedida,
      codigo: l.producto.codigo ?? null,
      montoDescu: 0,
      ventaNoSuj: 0,
      ventaExenta: exento ? monto : 0,
      ventaGravada: exento ? 0 : monto,
    };
  });

  const c = args.cliente;
  const receptor = c ? {
    nombre: c.nombre,
    nit: (c.nit ?? '').replace(/\D/g, '') || null,
    nrc: (c.nrc ?? '').replace(/\D/g, '') || null,
    numDocumento: (c.dui ?? '').replace(/\D/g, '') || null,
    correo: c.email || null,
    telefono: c.telefono || null,
  } : undefined;

  const parsed: Record<string, unknown> = {
    identificacion: { tipoDte: args.tipo === 'ccf' ? '03' : '01', fecEmi: args.fecha, ambiente: '01' },
    receptor,
    cuerpoDocumento,
    resumen: {
      totalGravada: totals.gravado,
      totalExenta: totals.exento,
      totalNoSuj: 0,
      totalIva: args.tipo === 'fcf' ? totals.iva : undefined,
      tributos: args.tipo === 'ccf' && totals.iva > 0 ? [{ codigo: '20', valor: totals.iva }] : null,
      subTotalVentas: totals.subtotal,
      montoTotalOperacion: totals.total,
      totalPagar: totals.total,
    },
  };

  const pdfData = pdfDataFromDteJson(parsed, {
    tipo: args.tipo,
    codigoGeneracion: '',
    numeroControl: 'PREFACTURA',
    selloRecibido: null,
    fecha: args.fecha,
    cliente: c?.nombre ?? 'Consumidor final',
    total: totals.total,
    anulado: false,
    ambiente: '01',
  });
  pdfData.emisor = args.emisor;
  pdfData.borrador = true;
  return pdfData;
}

/** Genera y descarga el PDF de una prefactura (sin sello). */
export async function downloadPrefacturaPdf(args: Parameters<typeof buildPrefacturaPdfData>[0]): Promise<void> {
  await downloadDtePdf(buildPrefacturaPdfData(args));
}
