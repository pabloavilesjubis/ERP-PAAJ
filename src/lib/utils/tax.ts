import { IVA_RATE, PAGO_CUENTA_RATE } from '@/config/constants';
import type { Compra, VentaConsumidor, VentaContribuyente } from '@/types/domain';
import { matchesPeriod, num } from './format';
import { vigentes } from './vigentes';

/**
 * Desglose de una factura de consumidor final (FCF, monto con IVA incluido) en su parte
 * EXENTA, GRAVADA (neta, sin IVA) e IVA. Una FCF puede ser total o parcialmente exenta
 * (ítems marcados «Exento de IVA»): esa parte NO lleva 13 %, así que nunca se puede
 * sacar el IVA como monto × 13/113 sin mirar el documento.
 *
 * Fuente de verdad, en orden:
 *  1. metadata.exento (+ metadata.iva) — lo guarda el POS y la sincronización de DTE.
 *  2. metadata.iva sin exento (DTE viejos): la parte con IVA es iva × 113/13 y el resto
 *     es exento (p. ej. iva = 0 → todo exento).
 *  3. Sin datos del DTE (venta manual): todo gravado con IVA incluido.
 */
export interface DesgloseFcf {
  total: number;
  exento: number;
  /** Venta gravada SIN IVA (base imponible). */
  gravado: number;
  iva: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const tieneValor = (x: unknown) => x != null && String(x).trim() !== '';

export function desgloseFcf(v: Pick<VentaConsumidor, 'monto' | 'metadata'>): DesgloseFcf {
  const total = num(v.monto);
  const m = v.metadata ?? {};
  let exento: number;
  let iva: number;
  if (tieneValor(m.exento)) {
    exento = Math.min(Math.max(num(m.exento), 0), total);
    iva = tieneValor(m.iva) ? num(m.iva) : ((total - exento) * IVA_RATE) / (1 + IVA_RATE);
  } else if (tieneValor(m.iva)) {
    iva = num(m.iva);
    const gravadoConIva = (iva * (1 + IVA_RATE)) / IVA_RATE;
    exento = total - gravadoConIva;
    // El IVA viene redondeado a centavos: diferencias de centavos no son una venta exenta.
    if (exento < 0.05) exento = 0;
  } else {
    exento = 0;
    iva = (total * IVA_RATE) / (1 + IVA_RATE);
  }
  exento = round2(exento);
  iva = round2(iva);
  return { total, exento, gravado: round2(total - exento - iva), iva };
}

/** Suma los desgloses de varias FCF. */
export function sumarDesgloseFcf(rows: Array<Pick<VentaConsumidor, 'monto' | 'metadata'>>): DesgloseFcf {
  return rows.reduce<DesgloseFcf>((acc, r) => {
    const d = desgloseFcf(r);
    return { total: acc.total + d.total, exento: acc.exento + d.exento, gravado: acc.gravado + d.gravado, iva: acc.iva + d.iva };
  }, { total: 0, exento: 0, gravado: 0, iva: 0 });
}

export interface TaxSummary {
  /** Ventas a consumidor final SIN IVA (gravadas netas + exentas). */
  totalVentasConsumidor: number;
  totalVentasConsumidorGravado: number;
  totalVentasConsumidorExento: number;
  totalVentasContribuyenteGravado: number;
  totalVentasContribuyenteExento: number;
  totalVentasContribuyente: number;
  totalVentas: number;
  totalCompras: number;
  ivaDebito: number;
  ivaCredito: number;
  ivaNeto: number;
  /** Total de ventas CCF que tuvieron retención de Renta — excluidas del 1.75%. */
  ventasConRetencion: number;
  /** Suma de los montos retenidos por clientes Sujetos de Retención. */
  totalRetenidoRenta: number;
  /** Base efectiva sobre la que se calcula el 1.75%. */
  basePagoACuenta: number;
  pagoACuenta: number;
  totalDeclarar: number;
  countVc: number;
  countVt: number;
  countVtConRetencion: number;
  countCp: number;
}

export function computeTaxSummary(args: {
  ventasConsumidor: VentaConsumidor[];
  ventasContribuyente: VentaContribuyente[];
  compras: Compra[];
  month: number;
  year: number;
  mode?: 'monthly' | 'annual';
}): TaxSummary {
  const { ventasConsumidor, ventasContribuyente, compras, month, year, mode = 'monthly' } = args;

  // Las invalidadas ante el MH no suman (igual que la posición fiscal del servidor)
  const vc = vigentes(ventasConsumidor).filter(r => matchesPeriod(r.fecha, mode, month, year));
  const vt = vigentes(ventasContribuyente).filter(r => matchesPeriod(r.fecha, mode, month, year));
  const cp = vigentes(compras).filter(r => matchesPeriod(r.fecha, mode, month, year));
  // Una nota de crédito (05) resta
  const sg = (r: VentaContribuyente) => (r.metadata?.tipoDocumento === '05' ? -1 : 1);

  // La factura de consumidor final trae el IVA incluido sólo en su parte gravada: la parte
  // exenta no lleva IVA (desgloseFcf).
  const fcf = sumarDesgloseFcf(vc);
  const totalVentasConsumidorGravado = fcf.gravado;
  const totalVentasConsumidorExento = fcf.exento;
  const totalVentasConsumidor = fcf.gravado + fcf.exento;
  const totalVentasContribuyenteGravado = vt.reduce((s, r) => s + sg(r) * num(r.gravado), 0);
  const totalVentasContribuyenteExento = vt.reduce((s, r) => s + sg(r) * num(r.exento), 0);
  const totalVentasContribuyente = totalVentasContribuyenteGravado + totalVentasContribuyenteExento;
  const totalVentas = totalVentasConsumidor + totalVentasContribuyente;
  const totalCompras = cp.reduce((s, r) => s + num(r.monto), 0);

  const ivaDebito = fcf.iva + totalVentasContribuyenteGravado * IVA_RATE;
  const ivaCredito = cp.reduce((s, r) => s + num(r.ivaCredito), 0);
  const ivaNeto = ivaDebito - ivaCredito;

  // Pago a Cuenta del 1.75% (sobre ventas sin IVA): las ventas CCF que tuvieron retención de
  // Renta NO entran en la base — porque el cliente ya retuvo ISR de manera anticipada
  // (sería doble tributación aplicar el 1.75% sobre lo mismo).
  const ventasCCFConRetencion = vt.filter(r => num(r.metadata?.retencionRenta ?? 0) > 0);
  const ventasConRetencion = ventasCCFConRetencion
    .reduce((s, r) => s + sg(r) * (num(r.gravado) + num(r.exento)), 0);
  const totalRetenidoRenta = vt
    .reduce((s, r) => s + sg(r) * num(r.metadata?.retencionRenta ?? 0), 0);

  const basePagoACuenta = Math.max(totalVentas - ventasConRetencion, 0);
  const pagoACuenta = basePagoACuenta * PAGO_CUENTA_RATE;
  const totalDeclarar = Math.max(ivaNeto, 0) + pagoACuenta;

  return {
    totalVentasConsumidor,
    totalVentasConsumidorGravado,
    totalVentasConsumidorExento,
    totalVentasContribuyenteGravado,
    totalVentasContribuyenteExento,
    totalVentasContribuyente,
    totalVentas,
    totalCompras,
    ivaDebito,
    ivaCredito,
    ivaNeto,
    ventasConRetencion,
    totalRetenidoRenta,
    basePagoACuenta,
    pagoACuenta,
    totalDeclarar,
    countVc: vc.length,
    countVt: vt.length,
    countVtConRetencion: ventasCCFConRetencion.length,
    countCp: cp.length,
  };
}

export function ivaIncluidoToCredito(montoTotal: number): number {
  return (montoTotal * IVA_RATE) / (1 + IVA_RATE);
}

export function baseSinIva(montoConIva: number): number {
  return montoConIva / (1 + IVA_RATE);
}
