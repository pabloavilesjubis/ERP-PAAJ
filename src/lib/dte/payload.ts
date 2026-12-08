import { findActividad } from '@/lib/catalogos/mh';
import { faltantesCcf } from './receptor-ccf';
import type { Contribuyente, Producto } from '@/types/domain';
import type { DteTipo } from './client';

/**
 * Helpers para convertir el carrito del POS al shape que espera el dte-service
 * (que a su vez los pasa a sus builders y a AJV). AJV en el dte-service es la
 * fuente de verdad; aquí solo se frena antes un CCF/NC cuyo receptor no tiene
 * los datos mínimos (receptor-ccf.ts), en vez de rellenarlos con datos falsos.
 */

export interface CartLine {
  producto: Producto;
  cantidad: number;
  /** Precio unitario al momento de agregarse (puede haber sido editado). */
  precioUnitario: number;
  /** 'mas_iva': el precio es sin IVA; 'con_iva': lo incluye. Sin valor: según el documento (como antes). */
  modo?: 'mas_iva' | 'con_iva';
  /** Lo que el cajero está escribiendo en el precio (para aceptar "12." o "12,5") */
  precioTexto?: string;
}

/**
 * Pasa las líneas del carrito a la convención de precio de cada documento:
 * factura de consumidor (FCF) con IVA incluido, CCF y NC sin IVA. Una línea
 * «precio + IVA» en una FCF se cobra con el 13 % encima; una «IVA incluido» en
 * un CCF se lleva a su base sin IVA. La FSE no lleva IVA.
 */
export function lineasParaDte(lines: CartLine[], tipo: DteTipo): CartLine[] {
  return lines.map(l => {
    // Un ítem exento no tiene IVA: no hay conversión de precio que aplicar.
    if (l.producto.exento) return l;
    if (!l.modo || tipo === 'fse') return l;
    if (tipo === 'fcf' && l.modo === 'mas_iva') return { ...l, precioUnitario: round2(l.precioUnitario * (1 + IVA_RATE)) };
    if (tipo !== 'fcf' && l.modo === 'con_iva') return { ...l, precioUnitario: round2(l.precioUnitario / (1 + IVA_RATE)) };
    return l;
  });
}

const IVA_RATE = 0.13;

/** Cálculo de totales del carrito. */
export function calcCartTotals(lines: CartLine[], tipo: DteTipo): {
  subtotal: number;       // gravado + exento (en la convención del tipo)
  iva: number;            // IVA aplicable SOLO sobre lo gravado (implícito en FCF, agregado en CCF/NC)
  total: number;          // monto a pagar
  gravado: number;        // base gravada
  exento: number;         // base exenta (ítems marcados "Exento de IVA")
  noSuj: number;          // base no sujeta (hoy siempre 0; reservado)
} {
  const lineTotal = (l: CartLine) => round2(l.precioUnitario * l.cantidad);
  // La FSE (sujeto excluido) no distingue exento: todo es "compra".
  const esExento = (l: CartLine) => tipo !== 'fse' && !!l.producto.exento;
  const gravado = round2(lines.filter(l => !esExento(l)).reduce((s, l) => s + lineTotal(l), 0));
  const exento = round2(lines.filter(l => esExento(l)).reduce((s, l) => s + lineTotal(l), 0));
  const subtotal = round2(gravado + exento);
  const noSuj = 0;

  if (tipo === 'fcf') {
    // FCF: precios CON IVA — el IVA (solo sobre lo gravado) es implícito.
    const iva = round2((gravado * IVA_RATE) / (1 + IVA_RATE));
    return { subtotal, iva, total: subtotal, gravado, exento, noSuj };
  }
  if (tipo === 'fse') {
    return { subtotal, iva: 0, total: subtotal, gravado, exento, noSuj };
  }
  // CCF / NC: precios SIN IVA — se suma 13% solo a lo gravado.
  const iva = round2(gravado * IVA_RATE);
  return { subtotal, iva, total: round2(subtotal + iva), gravado, exento, noSuj };
}

/* ─────────────────────── Builders por tipo de DTE ─────────────────────── */

export function buildFcfData(args: {
  /**
   * Consecutivo opcional. Si se omite, dte-service lo reserva atómicamente
   * desde su storage (SoT único). Solo pasalo si querés un override explícito
   * — y entonces el server lo VALIDA contra ultimo_consumido.
   */
  consecutivo?: number;
  lines: CartLine[];
  receptor?: Contribuyente | null;
}): Record<string, unknown> {
  const items = args.lines.map(l => {
    const precioUni = round2(l.precioUnitario);
    const monto = round2(precioUni * l.cantidad);
    const exento = !!l.producto.exento;
    return {
      tipoItem: l.producto.tipo === 'servicio' ? 2 : 1,
      cantidad: l.cantidad,
      codigo: l.producto.codigo ?? null,
      codTributo: null,
      numeroDocumento: null,
      uniMedida: l.producto.uniMedida,
      descripcion: l.producto.nombre,
      precioUni,
      montoDescu: 0,
      ventaNoSuj: 0,
      ventaExenta: exento ? monto : 0,
      ventaGravada: exento ? 0 : monto,
      tributos: null,
      psv: 0,
      noGravado: 0,
    };
  });
  return {
    consecutivo: args.consecutivo,
    items,
    receptor: args.receptor ? receptorFcfFromContribuyente(args.receptor) : null,
  };
}

export function buildCcfData(args: {
  /**
   * Consecutivo opcional. Si se omite, dte-service lo reserva atómicamente
   * desde su storage (SoT único). Solo pasalo si querés un override explícito
   * — y entonces el server lo VALIDA contra ultimo_consumido.
   */
  consecutivo?: number;
  lines: CartLine[];
  receptor: Contribuyente;
}): Record<string, unknown> {
  const items = args.lines.map(l => {
    const precioSinIva = round2(l.precioUnitario);
    const monto = round2(precioSinIva * l.cantidad);
    const exento = !!l.producto.exento;
    return {
      tipoItem: l.producto.tipo === 'servicio' ? 2 : 1,
      cantidad: l.cantidad,
      codigo: l.producto.codigo ?? null,
      codTributo: null,
      numeroDocumento: null,
      uniMedida: l.producto.uniMedida,
      descripcion: l.producto.nombre,
      precioUni: precioSinIva,
      montoDescu: 0,
      ventaNoSuj: 0,
      ventaExenta: exento ? monto : 0,
      ventaGravada: exento ? 0 : monto,
      // Un ítem exento NO lleva tributo IVA (el schema exige tributos=null si
      // ventaGravada=0; y array con IVA '20' si es gravado).
      tributos: exento ? null : ['20'],
      psv: 0,
      noGravado: 0,
    };
  });
  return {
    consecutivo: args.consecutivo,
    items,
    receptor: receptorCcfFromContribuyente(args.receptor),
  };
}

export interface NcReference {
  /** codigoGeneracion del CCF original. */
  ccfCodigo: string;
  /** Fecha de emisión del CCF original (YYYY-MM-DD). */
  ccfFecha: string;
}

export function buildNcData(args: {
  /**
   * Consecutivo opcional. Si se omite, dte-service lo reserva atómicamente
   * desde su storage (SoT único). Solo pasalo si querés un override explícito
   * — y entonces el server lo VALIDA contra ultimo_consumido.
   */
  consecutivo?: number;
  lines: CartLine[];
  receptor: Contribuyente;
  ncRef: NcReference;
}): Record<string, unknown> {
  // NC = CCF + documentoRelacionado obligatorio apuntando al CCF original.
  const base = buildCcfData({
    consecutivo: args.consecutivo,
    lines: args.lines,
    receptor: args.receptor,
  });
  return {
    ...base,
    documentoRelacionado: [
      {
        tipoDocumento: '03',          // CCF electrónico
        tipoGeneracion: 2,            // 2 = electrónico
        numeroDocumento: args.ncRef.ccfCodigo,
        fechaEmision: args.ncRef.ccfFecha,
      },
    ],
  };
}

export function buildFseData(args: {
  /**
   * Consecutivo opcional. Si se omite, dte-service lo reserva atómicamente
   * desde su storage (SoT único). Solo pasalo si querés un override explícito
   * — y entonces el server lo VALIDA contra ultimo_consumido.
   */
  consecutivo?: number;
  lines: CartLine[];
  sujetoExcluido: Contribuyente;
  reteRenta?: number;
}): Record<string, unknown> {
  const items = args.lines.map(l => {
    const precio = round2(l.precioUnitario);
    return {
      tipoItem: l.producto.tipo === 'servicio' ? 2 : 1,
      cantidad: l.cantidad,
      codigo: l.producto.codigo ?? null,
      uniMedida: l.producto.uniMedida,
      descripcion: l.producto.nombre,
      precioUni: precio,
      montoDescu: 0,
      compra: round2(precio * l.cantidad),
    };
  });
  return {
    consecutivo: args.consecutivo,
    sujetoExcluido: receptorFseFromContribuyente(args.sujetoExcluido),
    items,
    reteRenta: args.reteRenta ?? 0,
  };
}

/* ─────────────────────── Conversores Contribuyente → Receptor ─────────────────────── */

function receptorFcfFromContribuyente(c: Contribuyente): Record<string, unknown> {
  // Para FCF la mayoría de campos son opcionales. Sólo poblamos lo disponible.
  const dui = (c.dui ?? '').replace(/-/g, '');
  const nit = (c.nit ?? '').replace(/-/g, '');
  const actividad = resolveActividad(c);
  return {
    tipoDocumento: dui ? '13' : (nit ? '36' : null),
    numDocumento: dui || nit || null,
    nrc: (c.nrc ?? '').replace(/-/g, '') || null,
    nombre: c.nombre,
    codActividad: actividad?.codigo ?? null,
    descActividad: actividad?.nombre ?? null,
    direccion: addressFromContribuyente(c),
    telefono: c.telefono || null,
    correo: c.email || null,
  };
}

function receptorCcfFromContribuyente(c: Contribuyente): Record<string, unknown> {
  // Sin datos inventados: un CCF con correo o dirección de relleno sale
  // sellado con información falsa del cliente.
  const faltan = faltantesCcf(c);
  if (faltan.length) throw new Error(`Al cliente ${c.nombre || ''} le faltan datos para CCF: ${faltan.join(', ')}. Complétalos en Contribuyentes.`);
  const actividad = resolveActividad(c)!;
  return {
    nit: (c.nit ?? '').replace(/\D/g, ''),
    nrc: (c.nrc ?? '').replace(/\D/g, ''),
    nombre: c.nombre.trim(),
    codActividad: actividad.codigo,
    descActividad: actividad.nombre.slice(0, 150),
    nombreComercial: null,
    telefono: c.telefono?.trim() || null,
    correo: c.email!.trim(),
    direccion: addressFromContribuyente(c),
  };
}

function receptorFseFromContribuyente(c: Contribuyente): Record<string, unknown> {
  const dui = (c.dui ?? '').replace(/-/g, '');
  const nit = (c.nit ?? '').replace(/-/g, '');
  const actividad = resolveActividad(c);
  // FSE típico: persona natural por DUI. Fallback a NIT si no hay DUI.
  return {
    tipoDocumento: dui ? '13' : '36',
    numDocumento: dui || nit,
    nombre: c.nombre,
    codActividad: actividad?.codigo ?? null,
    descActividad: actividad?.nombre ?? null,
    telefono: c.telefono || null,
    correo: c.email || null,
    direccion: addressFromContribuyente(c) ?? {
      departamento: '06', municipio: '14', complemento: 'San Salvador',
    },
  };
}

/** Resuelve la actividad económica usando el catálogo MH si codActividad
 *  está presente; cae al `giro` libre si no, o devuelve undefined. */
function resolveActividad(c: Contribuyente): { codigo: string; nombre: string } | undefined {
  if (c.codActividad) {
    const fromCatalog = findActividad(c.codActividad);
    if (fromCatalog) return fromCatalog;
    return { codigo: c.codActividad, nombre: c.giro || 'Actividad económica' };
  }
  if (c.giro) {
    return { codigo: '00000', nombre: c.giro };  // sin código MH; el giro queda como nombre
  }
  return undefined;
}

/** Convierte los campos de dirección estructurada a la forma del schema MH.
 *  Si faltan departamento/municipio devuelve null para que el caller decida. */
function addressFromContribuyente(c: Contribuyente): {
  departamento: string; municipio: string; complemento: string;
} | null {
  if (!c.departamento || !c.municipio) return null;
  return {
    departamento: c.departamento,
    municipio: c.municipio,
    complemento: (c.direccion ?? '').slice(0, 200) || c.nombre,
  };
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
