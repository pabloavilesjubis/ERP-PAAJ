import type { Config } from '../../config.js';
import { buildNumeroControl } from '../numero-control.js';
import type { CondicionOperacion, PagoEntry } from '../types.js';
import { buildIdentificacion, emisorFromConfig, round2, totalEnLetras } from './common.js';

/** Receptor en el extranjero. codPais: CAT-020 v1.2 (ISO de 2 letras: GT, HN, US…). */
export interface ReceptorFEX {
  nombre: string;
  codPais: string;
  nombrePais: string;
  complemento: string;
  tipoDocumento: string;            // '37' = otro (id tributario extranjero), '03' = pasaporte, '36' = NIT
  numDocumento: string;
  nombreComercial: string | null;
  tipoPersona: 1 | 2;               // 1 = natural, 2 = jurídica
  descActividad: string;
  telefono: string | null;
  correo: string | null;
}

export interface ItemFEX {
  numItem: number;
  cantidad: number;
  codigo: string | null;
  uniMedida: number;
  descripcion: string;
  precioUni: number;
  montoDescu: number;
  ventaGravada: number;
  tributos: string[] | null;        // exportación gravada a tasa 0 %: ['C3']
  noGravado: number;
}

export interface FexInput {
  consecutivo: number;
  receptor: ReceptorFEX;
  items: Array<Omit<ItemFEX, 'numItem' | 'tributos'> & { tributos?: string[] | null }>;
  /** 1 = bienes, 2 = servicios, 3 = ambos. Con servicios no van recinto fiscal ni régimen. */
  tipoItemExpor: 1 | 2 | 3;
  recintoFiscal?: string | null;
  regimen?: string | null;
  codIncoterms?: string | null;
  descIncoterms?: string | null;
  flete?: number;
  seguro?: number;
  condicionOperacion?: CondicionOperacion;
  pagos?: PagoEntry[] | null;
  observaciones?: string | null;
  fecEmi?: Date;
  /** Emitida en contingencia (modelo diferido): tipo CAT-005 y motivo. */
  contingencia?: { tipo: 1 | 2 | 3 | 4 | 5; motivo: string | null };
}

/**
 * Factura de Exportación (tipoDte=11, versión 1). La exportación va gravada a
 * tasa 0 %: cada línea lleva el tributo C3 y el documento no suma IVA.
 */
export function buildFex(cfg: Config, input: FexInput) {
  const numeroControl = buildNumeroControl({
    tipoDte: '11', establecimiento: cfg.PUNTO_VENTA_ESTABLECIMIENTO, puntoVenta: cfg.PUNTO_VENTA_PUNTO, consecutivo: input.consecutivo,
  });
  const base = buildIdentificacion({ cfg, tipoDte: '11' as never, version: 1, numeroControl, fecEmi: input.fecEmi });
  // El esquema FEX escribe el motivo como «motivoContigencia»
  const { motivoContin: _omit, ...ident } = base;
  const identificacion = {
    ...ident,
    ...(input.contingencia ? { tipoModelo: 2, tipoOperacion: 2, tipoContingencia: input.contingencia.tipo } : {}),
    motivoContigencia: input.contingencia?.motivo ?? null,
  };

  const cuerpoDocumento: ItemFEX[] = input.items.map((it, i) => ({
    numItem: i + 1, cantidad: it.cantidad, codigo: it.codigo, uniMedida: it.uniMedida, descripcion: it.descripcion,
    precioUni: it.precioUni, montoDescu: it.montoDescu, ventaGravada: it.ventaGravada,
    tributos: it.tributos === undefined ? (it.noGravado === 0 ? ['C3'] : null) : it.tributos,
    noGravado: it.noGravado,
  }));
  const totalGravada = round2(cuerpoDocumento.reduce((s, it) => s + it.ventaGravada, 0));
  const totalNoGravado = round2(cuerpoDocumento.reduce((s, it) => s + it.noGravado, 0));
  const flete = round2(input.flete ?? 0);
  const seguro = round2(input.seguro ?? 0);
  const montoTotalOperacion = round2(totalGravada + flete + seguro);
  const totalPagar = round2(montoTotalOperacion + totalNoGravado);
  const servicios = input.tipoItemExpor === 2;

  return {
    identificacion,
    emisor: {
      ...emisorFromConfig(cfg),
      telefono: cfg.EMISOR_TELEFONO ?? '',
      tipoItemExpor: input.tipoItemExpor,
      recintoFiscal: servicios ? null : (input.recintoFiscal ?? null),
      regimen: servicios ? null : (input.regimen ?? null),
    },
    receptor: input.receptor,
    otrosDocumentos: null,
    ventaTercero: null,
    cuerpoDocumento,
    resumen: {
      totalGravada,
      descuento: 0,
      porcentajeDescuento: 0,
      totalDescu: 0,
      seguro,
      flete,
      montoTotalOperacion,
      totalNoGravado,
      totalPagar,
      totalLetras: totalEnLetras(totalPagar),
      condicionOperacion: input.condicionOperacion ?? 1,
      pagos: input.pagos ?? null,
      codIncoterms: input.codIncoterms ?? null,
      descIncoterms: input.descIncoterms ?? null,
      observaciones: input.observaciones ?? null,
      numPagoElectronico: null,
    },
    apendice: null,
  };
}
