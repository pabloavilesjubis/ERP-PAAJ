import jsPDF from 'jspdf';
import QRCode from 'qrcode';
import { findDepartamento, findMunicipio } from '@/lib/catalogos/mh';

/**
 * Generadores de representación gráfica del DTE:
 *   - downloadDtePdf:    PDF Letter formal, para envío al cliente / archivo
 *   - downloadDteTicket: ticket 80mm para impresora térmica de POS
 *
 * El DTE legalmente es el JSON firmado + sello. El PDF/ticket es sólo la
 * representación visual con QR de consulta pública del MH para verificación.
 *
 * El PDF carta sigue un único formato para todos los tipos (FCF 01, CCF 03,
 * NC 05, ND 06, FEX 11, FSE 14): encabezado con el logo del emisor, bloque de
 * identificación del DTE con QR, datos fiscales completos de emisor y receptor
 * (o sujeto excluido), detalle con las columnas de ventas no sujetas / exentas /
 * gravadas y el resumen con todas las líneas del JSON. El mismo diseño lo
 * reproduce dte-service/src/beon/pdf.ts para el PDF que se adjunta por correo.
 */

/* ───────────────────────── Tipos ───────────────────────── */

export type PdfTipo = 'fcf' | 'ccf' | 'nc' | 'nd' | 'fex' | 'fse';

export interface PdfData {
  tipo: PdfTipo;
  codigoGeneracion: string;
  numeroControl: string;
  selloRecibido: string | null;
  fecha: string;                          // YYYY-MM-DD
  horaEmision?: string;
  ambiente: '00' | '01';                  // 00=test, 01=prod
  anulado: boolean;
  /** Prefactura / borrador interno: aún no transmitido al MH (sin sello ni QR
   *  válido). Dibuja marca de agua "PREFACTURA · SIN VALIDEZ FISCAL". */
  borrador?: boolean;
  /** Versión del JSON (identificacion.version). */
  version?: number;
  /** Fecha/hora de procesamiento del MH, si se conoce. */
  fhProcesamiento?: string | null;
  emisor: {
    nombre: string;
    nombreComercial?: string | null;
    nit: string;
    nrc: string;
    actividad: string;
    codActividad?: string;
    direccion: string;
    telefono?: string;
    correo: string;
    departamento?: string;
    municipio?: string;
    tipoEstablecimiento?: string | null;
    codEstable?: string | null;
    codPuntoVenta?: string | null;
    /** FEX: 1 bienes, 2 servicios, 3 ambos. */
    tipoItemExpor?: number | null;
    recintoFiscal?: string | null;
    regimen?: string | null;
  };
  receptor: {
    nombre: string;
    nombreComercial?: string | null;
    nit?: string | null;
    nrc?: string | null;
    dui?: string | null;
    /** Tipo de documento del MH (13 DUI, 36 NIT, 37 otro…) cuando viene numDocumento. */
    tipoDocumento?: string | null;
    direccion?: string | null;
    actividad?: string | null;
    codActividad?: string | null;
    correo?: string | null;
    telefono?: string | null;
    /** FEX: país del receptor y tipo de persona (1 natural, 2 jurídica). */
    pais?: string | null;
    tipoPersona?: number | null;
  } | null;
  items: Array<{
    descripcion: string;
    cantidad: number;
    precioUni: number;
    total: number;
    /** Código de unidad de medida CAT-014 (59 = unidad). */
    uniMedida?: number;
    descuento?: number;
    codigo?: string | null;
    ventaNoSuj?: number;
    ventaExenta?: number;
    ventaGravada?: number;
    /** FEX: otros montos no gravados de la línea. */
    noGravado?: number;
  }>;
  totales: {
    subtotal: number;
    iva: number;
    total: number;
    descuento?: number;
    retencionRenta?: number;
    /** IVA retenido 1% por el cliente (gran contribuyente). */
    retencionIva?: number;
    ivaPercibido?: number;
    totalNoSuj?: number;
    totalExenta?: number;
    totalGravada?: number;
    subTotalVentas?: number;
    montoTotalOperacion?: number;
    totalNoGravado?: number;
    flete?: number;
    seguro?: number;
  };
  /** 1 contado, 2 crédito, 3 otro (CAT-016). */
  condicionOperacion?: number;
  /** 1 previo, 2 diferido. */
  tipoModelo?: number;
  /** 1 transmisión normal, 2 contingencia. */
  tipoOperacion?: number;
  observaciones?: string | null;
  /** Número leído de letras del total — útil para la representación gráfica. */
  totalEnLetras?: string;
  pagos?: Array<{ codigo: string; monto: number; referencia?: string | null; plazo?: string | null; periodo?: number | null }>;
  /** FEX: Incoterms (código y descripción). */
  incoterms?: string | null;
  /** NC / ND: documentos que modifican. */
  documentosRelacionados?: Array<{ tipo: string; numero: string; fecha: string }>;
  extension?: { nombEntrega?: string | null; docuEntrega?: string | null; nombRecibe?: string | null; docuRecibe?: string | null } | null;
}

/**
 * Modo de salida del PDF/ticket:
 *  - 'download' (default): descarga el archivo
 *  - 'print': abre en nueva pestaña con autoPrint → diálogo de impresión inmediato
 */
export interface PdfOutputOpts {
  mode?: 'download' | 'print';
}

/* ───────────────────────── Paleta (ticket) ───────────────────────── */

const PALETTE = {
  brand:       [11, 35, 87] as const,
  brandLight:  [234, 242, 253] as const,
  accent:      [20, 102, 216] as const,
  bgLight:     [245, 247, 251] as const,
  border:      [214, 221, 234] as const,
  textDark:    [22, 33, 58] as const,
  textMuted:   [91, 103, 130] as const,
  success:     [40, 167, 69] as const,
  danger:      [176, 42, 55] as const,
  warning:     [180, 83, 9] as const,
  white:       [255, 255, 255] as const,
};

const TIPO_LABEL: Record<PdfTipo, string> = {
  fcf: 'Factura',
  ccf: 'Comprobante de Crédito Fiscal',
  nc:  'Nota de Crédito',
  nd:  'Nota de Débito',
  fex: 'Factura de Exportación',
  fse: 'Factura de Sujeto Excluido',
};

const TIPO_CODIGO: Record<PdfTipo, string> = { fcf: '01', ccf: '03', nc: '05', nd: '06', fex: '11', fse: '14' };
const TIPO_VERSION: Record<PdfTipo, number> = { fcf: 1, ccf: 3, nc: 3, nd: 3, fex: 1, fse: 1 };
const TIPO_POR_CODIGO: Record<string, PdfTipo> = { '01': 'fcf', '03': 'ccf', '05': 'nc', '06': 'nd', '11': 'fex', '14': 'fse' };

/* ───────────────────────── Extracción desde JWS ───────────────────────── */

export function extractPdfData(args: {
  tipo: PdfTipo;
  codigoGeneracion: string;
  numeroControl: string;
  selloRecibido: string | null;
  fecha: string;
  cliente: string;
  total: number;
  documentoJws?: string;
  anulado: boolean;
  ambiente?: '00' | '01';
}): PdfData {
  let parsed: Record<string, unknown> | null = null;
  if (args.documentoJws) {
    const parts = args.documentoJws.split('.');
    if (parts.length === 3 && parts[1]) {
      try {
        // CRÍTICO: el JWS payload es JSON UTF-8 base64url-encoded. atob() da
        // un byte-string donde cada char es 1 byte. Si lo parseamos directo,
        // los chars multi-byte (á, é, í, ó, ú, ñ, ¿) salen rotos en el PDF.
        // Pasamos por TextDecoder('utf-8') para reconstruir el string real.
        const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
        const decoded = new TextDecoder('utf-8').decode(bytes);
        parsed = JSON.parse(decoded);
      } catch { /* fallback al shape mínimo */ }
    }
  }
  return pdfDataFromDteJson(parsed, args);
}

/** Arma PdfData desde el JSON canónico del DTE (o desde el shape mínimo si no hay JSON). */
export function pdfDataFromDteJson(parsed: Record<string, unknown> | null, args: Parameters<typeof extractPdfData>[0]): PdfData {
  type Obj = Record<string, unknown>;
  const ident = (parsed?.identificacion as Obj | undefined) ?? {};
  // El tipo real sale del JSON firmado: así un FEX o FSE nunca se dibuja como CCF/FCF
  const tipo: PdfTipo = TIPO_POR_CODIGO[String(ident.tipoDte ?? '')] ?? args.tipo;
  const emisor = (parsed?.emisor as Obj | undefined) ?? {};
  const receptorRaw = (parsed?.receptor as Obj | undefined) ?? (parsed?.sujetoExcluido as Obj | undefined);
  const cuerpo = (parsed?.cuerpoDocumento as Obj[] | undefined) ?? [];
  const resumen = (parsed?.resumen as Obj | undefined) ?? {};
  const extension = (parsed?.extension as Obj | undefined) ?? null;
  const direccionObj = (emisor.direccion as Obj | undefined) ?? {};
  const str = (v: unknown) => (v === undefined || v === null || v === '' ? null : String(v));
  const numOr = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : Number(v));

  const emisorData: PdfData['emisor'] = {
    nombre: String(emisor.nombre ?? 'Emisor'),
    nombreComercial: str(emisor.nombreComercial),
    nit: String(emisor.nit ?? ''),
    nrc: String(emisor.nrc ?? ''),
    actividad: String(emisor.descActividad ?? ''),
    codActividad: str(emisor.codActividad) ?? undefined,
    direccion: String(direccionObj.complemento ?? ''),
    telefono: str(emisor.telefono) ?? undefined,
    correo: String(emisor.correo ?? ''),
    departamento: str(direccionObj.departamento) ?? undefined,
    municipio: str(direccionObj.municipio) ?? undefined,
    tipoEstablecimiento: str(emisor.tipoEstablecimiento),
    codEstable: str(emisor.codEstableMH ?? emisor.codEstable),
    codPuntoVenta: str(emisor.codPuntoVentaMH ?? emisor.codPuntoVenta),
    tipoItemExpor: numOr(emisor.tipoItemExpor) ?? null,
    recintoFiscal: str(emisor.recintoFiscal),
    regimen: str(emisor.regimen),
  };

  let receptor: PdfData['receptor'] = null;
  if (receptorRaw) {
    const dir = receptorRaw.direccion as Obj | undefined;
    const direccion = dir
      ? [dir.complemento, findMunicipio(String(dir.departamento ?? ''), String(dir.municipio ?? ''))?.nombre,
        findDepartamento(String(dir.departamento ?? ''))?.nombre].filter(Boolean).join(', ')
      : [receptorRaw.complemento, receptorRaw.nombrePais].filter(Boolean).join(', ') || null;
    receptor = {
      nombre: String(receptorRaw.nombre ?? args.cliente),
      nombreComercial: str(receptorRaw.nombreComercial),
      nit: str(receptorRaw.nit),
      nrc: str(receptorRaw.nrc),
      dui: str(receptorRaw.numDocumento),
      tipoDocumento: str(receptorRaw.tipoDocumento),
      direccion,
      actividad: str(receptorRaw.descActividad),
      codActividad: str(receptorRaw.codActividad),
      correo: str(receptorRaw.correo),
      telefono: str(receptorRaw.telefono),
      pais: str(receptorRaw.nombrePais),
      tipoPersona: numOr(receptorRaw.tipoPersona) ?? null,
    };
  } else if (args.cliente && args.cliente !== 'Consumidor anónimo') {
    receptor = { nombre: args.cliente };
  }

  const items: PdfData['items'] = cuerpo.length > 0
    ? cuerpo.map(it => {
      const gravada = Number(it.ventaGravada ?? it.compra ?? 0);
      const exenta = Number(it.ventaExenta ?? 0);
      const noSuj = Number(it.ventaNoSuj ?? 0);
      return {
        descripcion: String(it.descripcion ?? ''),
        cantidad: Number(it.cantidad ?? 1),
        precioUni: Number(it.precioUni ?? 0),
        total: gravada + exenta + noSuj,
        uniMedida: it.uniMedida !== undefined ? Number(it.uniMedida) : undefined,
        descuento: Number(it.montoDescu ?? 0) || undefined,
        codigo: str(it.codigo),
        ventaNoSuj: noSuj,
        ventaExenta: exenta,
        ventaGravada: gravada,
        noGravado: Number(it.noGravado ?? 0),
      };
    })
    : [{ descripcion: 'Sin detalle disponible', cantidad: 1, precioUni: args.total, total: args.total, ventaGravada: args.total }];

  const ivaFromResumen = Number(resumen.totalIva ?? 0);
  const tributos = (resumen.tributos as Obj[] | null | undefined) ?? [];
  const ivaFromTributos = tributos
    .filter(t => t.codigo === '20')
    .reduce((s, t) => s + Number(t.valor ?? 0), 0);
  // Un totalIva = 0 en el DTE es un dato (venta exenta), no un faltante: sólo se estima el
  // 13 % incluido cuando el DTE no trae el IVA, y sólo sobre la parte GRAVADA.
  const gravadaItems = items.reduce((s, it) => s + Number(it.ventaGravada ?? 0), 0);
  const ivaCalc = resumen.totalIva != null
    ? ivaFromResumen
    : ivaFromTributos || (tipo === 'fcf' ? +(gravadaItems * 0.13 / 1.13).toFixed(2) : 0);
  const sinIvaSeparado = tipo === 'fcf' || tipo === 'fex' || tipo === 'fse';

  const pagosRaw = (resumen.pagos as Obj[] | null | undefined) ?? [];
  const relacionados = (parsed?.documentoRelacionado as Obj[] | null | undefined) ?? [];

  return {
    tipo,
    codigoGeneracion: args.codigoGeneracion || String(ident.codigoGeneracion ?? ''),
    numeroControl: args.numeroControl || String(ident.numeroControl ?? ''),
    selloRecibido: args.selloRecibido,
    // La fecha firmada en el DTE manda (es la que valida el QR del MH); la de la venta es respaldo
    fecha: (typeof ident.fecEmi === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(ident.fecEmi)) ? ident.fecEmi : args.fecha,
    horaEmision: str(ident.horEmi) ?? undefined,
    ambiente: args.ambiente ?? (String(ident.ambiente ?? '01') as '00' | '01'),
    anulado: args.anulado,
    version: numOr(ident.version),
    emisor: emisorData,
    receptor,
    items,
    totales: {
      subtotal: Number(resumen.subTotal ?? resumen.totalCompra ?? (sinIvaSeparado ? args.total : args.total - ivaCalc)),
      iva: tipo === 'fex' || tipo === 'fse' ? 0 : ivaCalc,
      total: Number(resumen.totalPagar ?? resumen.montoTotalOperacion ?? args.total),
      descuento: Number(resumen.totalDescu ?? resumen.descu ?? 0) || undefined,
      retencionRenta: Number(resumen.reteRenta ?? 0) || undefined,
      retencionIva: Number(resumen.ivaRete1 ?? 0) || undefined,
      ivaPercibido: Number(resumen.ivaPerci1 ?? 0) || undefined,
      totalNoSuj: numOr(resumen.totalNoSuj),
      totalExenta: numOr(resumen.totalExenta),
      totalGravada: numOr(resumen.totalGravada ?? resumen.totalCompra),
      subTotalVentas: numOr(resumen.subTotalVentas ?? resumen.totalGravada ?? resumen.totalCompra),
      montoTotalOperacion: numOr(resumen.montoTotalOperacion),
      totalNoGravado: numOr(resumen.totalNoGravado),
      flete: numOr(resumen.flete),
      seguro: numOr(resumen.seguro),
    },
    totalEnLetras: str(resumen.totalLetras) ?? undefined,
    condicionOperacion: resumen.condicionOperacion !== undefined ? Number(resumen.condicionOperacion) : undefined,
    tipoModelo: ident.tipoModelo !== undefined ? Number(ident.tipoModelo) : undefined,
    tipoOperacion: ident.tipoOperacion !== undefined ? Number(ident.tipoOperacion) : undefined,
    observaciones: str(resumen.observaciones ?? extension?.observaciones),
    pagos: pagosRaw.map(p => ({
      codigo: String(p.codigo ?? ''), monto: Number(p.montoPago ?? 0), referencia: str(p.referencia),
      plazo: str(p.plazo), periodo: numOr(p.periodo) ?? null,
    })),
    incoterms: [resumen.codIncoterms, resumen.descIncoterms].filter(Boolean).join(' · ') || null,
    documentosRelacionados: relacionados.map(d => ({
      tipo: String(d.tipoDocumento ?? ''), numero: String(d.numeroDocumento ?? ''), fecha: String(d.fechaEmision ?? ''),
    })),
    extension: extension ? {
      nombEntrega: str(extension.nombEntrega), docuEntrega: str(extension.docuEntrega),
      nombRecibe: str(extension.nombRecibe), docuRecibe: str(extension.docuRecibe),
    } : null,
  };
}

/* ───────────────────────── PDF Carta (formal) ───────────────────────── */

export async function downloadDtePdf(data: PdfData, opts?: PdfOutputOpts): Promise<void> {
  const doc = await buildDtePdf(data);
  outputDoc(doc, `${data.tipo.toUpperCase()}_${data.numeroControl}.pdf`, opts);
}

type RGB = readonly [number, number, number];
const C = {
  navy:     [11, 35, 87] as RGB,
  blue:     [20, 102, 216] as RGB,
  blueSoft: [234, 242, 253] as RGB,
  ink:      [22, 33, 58] as RGB,
  muted:    [91, 103, 130] as RGB,
  line:     [214, 221, 234] as RGB,
  lineSoft: [233, 237, 245] as RGB,
  bg:       [245, 247, 251] as RGB,
  white:    [255, 255, 255] as RGB,
  warn:     [180, 83, 9] as RGB,
  warnBg:   [255, 246, 229] as RGB,
  warnLine: [243, 199, 132] as RGB,
  ok:       [15, 107, 62] as RGB,
  okBg:     [232, 247, 239] as RGB,
  okLine:   [154, 217, 182] as RGB,
  danger:   [176, 42, 55] as RGB,
};

/** CAT-014 (las de uso común). */
const UNIDADES: Record<number, string> = {
  1: 'Metro', 2: 'Yarda', 6: 'Milímetro', 9: 'Km²', 13: 'Metro²', 15: 'Vara²', 18: 'Metro³', 20: 'Barril', 22: 'Galón',
  23: 'Litro', 24: 'Botella', 26: 'Mililitro', 30: 'Tonelada', 32: 'Quintal', 33: 'Arroba', 34: 'Kilogramo', 36: 'Libra',
  37: 'Onza troy', 38: 'Onza', 39: 'Gramo', 40: 'Miligramo', 42: 'Megawatt', 43: 'Kilowatt', 44: 'Watt', 49: 'Gigawatt-hora',
  50: 'Megawatt-hora', 51: 'Kilowatt-hora', 52: 'Watt-hora', 55: 'Millar', 56: 'Medio millar', 57: 'Ciento', 58: 'Docena',
  59: 'Unidad', 99: 'Otra',
};
const CONDICION: Record<number, string> = { 1: 'Contado', 2: 'A crédito', 3: 'Otro' };
const DOC_RECEPTOR: Record<string, string> = { '13': 'DUI', '36': 'NIT', '37': 'Otro documento', '03': 'Pasaporte', '02': 'Carné de residente' };
const ESTABLECIMIENTO: Record<string, string> = { '01': 'Sucursal / agencia', '02': 'Casa matriz', '04': 'Bodega', '07': 'Predio y/o patio', '20': 'Otro' };
const FORMA_PAGO: Record<string, string> = {
  '01': 'Billetes y monedas', '02': 'Tarjeta débito', '03': 'Tarjeta crédito', '04': 'Cheque', '05': 'Transferencia / depósito bancario',
  '08': 'Dinero electrónico', '09': 'Monedero electrónico', '11': 'Bitcoin', '12': 'Otras criptomonedas',
  '13': 'Cuentas por pagar del receptor', '14': 'Giro bancario', '99': 'Otros',
};
const PLAZO: Record<string, string> = { '01': 'días', '02': 'meses', '03': 'años' };
const ITEM_EXPOR: Record<number, string> = { 1: 'Bienes', 2: 'Servicios', 3: 'Bienes y servicios' };
const TIPO_DOC_REL: Record<string, string> = { '01': 'Factura', '03': 'CCF', '05': 'Nota de crédito', '06': 'Nota de débito', '07': 'Comprobante de retención', '11': 'FEX', '14': 'FSE' };

/** Logo del emisor para el PDF (lo fija BrandingProvider con el de Configuración). */
let pdfLogo: string | null = null;
let logoSeq = 0;
export function setDtePdfLogo(dataUrl: string | null): void {
  const seq = ++logoSeq;
  if (!dataUrl) { pdfLogo = null; return; }
  if (/^data:image\/(png|jpe?g)/i.test(dataUrl)) { pdfLogo = dataUrl; return; }
  pdfLogo = null;
  // SVG / WebP / GIF: jsPDF no los dibuja; se rasterizan a PNG en el navegador
  if (/^data:image\//i.test(dataUrl)) {
    void rasterizeLogo(dataUrl).then(png => { if (seq === logoSeq) pdfLogo = png; });
  }
}

async function rasterizeLogo(src: string): Promise<string | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('logo')); img.src = src; });
    const w = img.naturalWidth || 600, h = img.naturalHeight || 200;
    const scale = Math.min(4, 1200 / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } catch { return null; }
}

const fmtNit = (v?: string | null) => {
  const d = (v ?? '').replace(/\D/g, '');
  if (d.length === 9) return `${d.slice(0, 8)}-${d.slice(8)}`;   // DUI homologado como NIT
  return d.length === 14 ? `${d.slice(0, 4)}-${d.slice(4, 10)}-${d.slice(10, 13)}-${d.slice(13)}` : (v ?? '');
};
const fmtDui = (v?: string | null) => {
  const d = (v ?? '').replace(/\D/g, '');
  return d.length === 9 ? `${d.slice(0, 8)}-${d.slice(8)}` : (v ?? '');
};
const fmtNrc = (v?: string | null) => {
  const d = (v ?? '').replace(/\D/g, '');
  return d.length > 1 ? `${d.slice(0, -1)}-${d.slice(-1)}` : (v ?? '');
};
const fmtTel = (v?: string | null) => {
  const d = (v ?? '').replace(/\D/g, '');
  return d.length === 8 ? `${d.slice(0, 4)}-${d.slice(4)}` : (v ?? '');
};
const money = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const docReceptor = (r: NonNullable<PdfData['receptor']>): [string, string] => {
  const label = r.tipoDocumento ? (DOC_RECEPTOR[r.tipoDocumento] ?? 'Documento') : (r.dui ? 'DUI' : 'Documento');
  const value = r.tipoDocumento === '36' ? fmtNit(r.dui) : (!r.tipoDocumento || r.tipoDocumento === '13') ? fmtDui(r.dui) : (r.dui ?? '');
  return [label, value];
};

/** Arma el PDF carta del DTE (sin descargarlo). */
export async function buildDtePdf(data: PdfData): Promise<jsPDF> {
  const doc = new jsPDF({ unit: 'mm', format: 'letter' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 14;
  const CW = W - 2 * M;
  const color = (c: RGB) => doc.setTextColor(c[0], c[1], c[2]);
  const draw = (c: RGB, w = 0.2) => { doc.setDrawColor(c[0], c[1], c[2]); doc.setLineWidth(w); };
  const fill = (c: RGB) => doc.setFillColor(c[0], c[1], c[2]);
  const font = (style: 'normal' | 'bold', size: number, family = 'helvetica') => { doc.setFont(family, style); doc.setFontSize(size); };
  const PT = 0.3528;                       // pt → mm
  const label = (t: string, x: number, y: number, opts?: { align?: 'left' | 'right' | 'center'; c?: RGB; size?: number }) => {
    font('bold', opts?.size ?? 5.8); color(opts?.c ?? C.muted);
    // charSpace descuadra la alineación derecha/centrada de jsPDF: solo a la izquierda
    const align = opts?.align ?? 'left';
    doc.text(t.toUpperCase(), x, y, align === 'left' ? { charSpace: 0.2 } : { align });
  };
  const wrap = (t: string, w: number) => doc.splitTextToSize(t, w) as string[];

  const { tipo } = data;
  const esFse = tipo === 'fse';
  const esFex = tipo === 'fex';
  const esFcf = tipo === 'fcf';
  const ivaSeparado = tipo === 'ccf' || tipo === 'nc' || tipo === 'nd';

  /* ── Barra superior ── */
  const accentBar = () => {
    fill(C.navy); doc.rect(0, 0, W * 0.7, 2, 'F');
    fill(C.blue); doc.rect(W * 0.7, 0, W * 0.3, 2, 'F');
  };
  accentBar();

  /* ── Encabezado: logo + emisor a la izquierda, recuadro del documento a la derecha ── */
  let y = M;
  const boxW = 68;
  const leftW = CW - boxW - 8;
  let ly = y;
  if (pdfLogo) {
    try {
      const props = doc.getImageProperties(pdfLogo);
      const maxH = 17, maxW = Math.min(80, leftW);
      let h = maxH, w = (props.width / props.height) * h;
      if (w > maxW) { w = maxW; h = (props.height / props.width) * w; }
      doc.addImage(pdfLogo, M, ly, w, h);
      ly += h + 3;
    } catch { /* logo ilegible: solo texto */ }
  }
  const comercial = data.emisor.nombreComercial?.trim();
  font('bold', pdfLogo ? 10.5 : 14); color(C.navy);
  const nombreLines = wrap(pdfLogo ? data.emisor.nombre : (comercial || data.emisor.nombre), leftW);
  doc.text(nombreLines, M, ly + 3.6);
  ly += 3.6 + (nombreLines.length - 1) * (pdfLogo ? 4.4 : 5.6);
  if (!pdfLogo && comercial && comercial !== data.emisor.nombre) { font('normal', 8); color(C.muted); doc.text(data.emisor.nombre, M, ly + 4); ly += 4; }
  font('normal', 7.4); color(C.muted);
  doc.text(`NIT ${fmtNit(data.emisor.nit)}   ·   NRC ${fmtNrc(data.emisor.nrc)}`, M, ly + 4);
  ly += 4;

  // Recuadro del documento
  const bx = W - M - boxW;
  font('bold', 12.5);
  const titleLines = wrap(TIPO_LABEL[tipo].toUpperCase(), boxW - 8);
  const boxH = 7 + 4 + titleLines.length * 5 + 6;
  fill(C.white); draw(C.navy, 0.4);
  doc.roundedRect(bx, y, boxW, boxH, 2, 2, 'FD');
  fill(C.navy);
  doc.roundedRect(bx, y, boxW, 7, 2, 2, 'F');
  doc.rect(bx, y + 4, boxW, 3, 'F');
  label('Documento Tributario Electrónico', bx + boxW / 2, y + 4.6, { align: 'center', c: C.white, size: 6.2 });
  font('bold', 12.5); color(C.navy);
  let ty = y + 7 + 5.6;
  for (const l of titleLines) { doc.text(l, bx + boxW / 2, ty, { align: 'center' }); ty += 5; }
  font('normal', 6.8); color(C.muted);
  doc.text(`Tipo DTE ${TIPO_CODIGO[tipo]}  ·  Versión JSON ${data.version ?? TIPO_VERSION[tipo]}`, bx + boxW / 2, ty + 0.6, { align: 'center' });
  let ry = y + boxH + 2;
  const badge = (txt: string, fg: RGB, bg: RGB, ln: RGB) => {
    fill(bg); draw(ln, 0.3);
    doc.roundedRect(bx, ry, boxW, 6, 1.4, 1.4, 'FD');
    font('bold', 6); color(fg);
    doc.text(txt, bx + boxW / 2, ry + 4, { align: 'center' });
    ry += 7.5;
  };
  if (data.anulado) badge('DOCUMENTO ANULADO', C.danger, [253, 236, 238], [235, 160, 168]);
  if (data.borrador) badge('PREFACTURA · SIN VALIDEZ FISCAL · NO TRANSMITIDO AL MH', C.warn, C.warnBg, C.warnLine);
  else if (data.ambiente === '00') badge('AMBIENTE DE PRUEBAS · SIN VALIDEZ TRIBUTARIA', C.warn, C.warnBg, C.warnLine);
  else badge('AMBIENTE DE PRODUCCIÓN', C.ok, C.okBg, C.okLine);

  y = Math.max(ly, ry) + 3;

  /* ── Identificación del DTE + QR ── */
  const qrSize = 25;
  // Una prefactura no tiene aún un DTE transmitido: el QR del MH no resolvería,
  // así que no lo generamos (se dibuja un recuadro con la leyenda más abajo).
  const qr = data.borrador ? null : await QRCode.toDataURL(buildConsultaUrl(data), { width: 320, margin: 0, errorCorrectionLevel: 'M' });
  const idPad = 4;
  const gridW = CW - qrSize - idPad * 3;
  const c1 = gridW * 0.36, c2 = gridW * 0.30;
  const gx1 = M + idPad, gx2 = gx1 + c1, gx3 = gx2 + c2, c3 = gridW - c1 - c2;
  const rowH = 8;
  const idH = 4 * rowH + 4;
  fill(C.bg); draw(C.line, 0.25);
  doc.roundedRect(M, y, CW, idH, 2, 2, 'FD');
  const idField = (lbl: string, value: string, x: number, yy: number, w: number, opts?: { mono?: boolean; strong?: boolean }) => {
    label(lbl, x, yy);
    font(opts?.strong ? 'bold' : 'normal', opts?.mono ? 7.6 : 7.8, opts?.mono ? 'courier' : 'helvetica');
    color(opts?.strong ? C.navy : C.ink);
    doc.text(wrap(value || '—', w - 2)[0] ?? '—', x, yy + 3.7);
  };
  const iy = y + 4.4;
  const fechaHora = `${displayDate(data.fecha)}${data.horaEmision ? '   ' + data.horaEmision : ''}`;
  idField('Código de generación', data.codigoGeneracion, gx1, iy, c1 + c2, { mono: true, strong: true });
  idField('Fecha y hora de generación', fechaHora, gx3, iy, c3);
  idField('Número de control', data.numeroControl, gx1, iy + rowH, c1 + c2, { mono: true });
  idField('Moneda', 'USD · Dólar estadounidense', gx3, iy + rowH, c3);
  idField('Sello de recepción', data.selloRecibido ?? 'Pendiente de transmisión', gx1, iy + rowH * 2, c1 + c2, { mono: true });
  idField('Fecha de procesamiento MH', data.fhProcesamiento ?? '—', gx3, iy + rowH * 2, c3);
  idField('Modelo de facturación', data.tipoModelo === 2 ? 'Diferido' : 'Previo', gx1, iy + rowH * 3, c1);
  idField('Tipo de transmisión', data.tipoOperacion === 2 ? 'Contingencia' : 'Normal', gx2, iy + rowH * 3, c2);
  idField('Condición de la operación', CONDICION[data.condicionOperacion ?? 1] ?? 'Contado', gx3, iy + rowH * 3, c3);
  const qx = W - M - idPad - qrSize, qy = y + 2.6;
  fill(C.white); draw(C.line, 0.25);
  doc.roundedRect(qx - 1.2, qy - 1.2, qrSize + 2.4, qrSize + 2.4, 1, 1, 'FD');
  if (qr) {
    doc.addImage(qr, 'PNG', qx, qy, qrSize, qrSize);
    font('normal', 5.2); color(C.muted);
    doc.text('Verifique en el Ministerio de Hacienda', qx + qrSize / 2, qy + qrSize + 4, { align: 'center' });
  } else {
    font('bold', 6); color(C.warn);
    doc.text('PREFACTURA', qx + qrSize / 2, qy + qrSize / 2 - 1, { align: 'center' });
    font('normal', 4.6); color(C.muted);
    doc.text(['Documento interno', 'sin sello del MH'], qx + qrSize / 2, qy + qrSize / 2 + 2.5, { align: 'center' });
  }
  y += idH + 4;

  /* ── Emisor / Receptor (o sujeto excluido) ── */
  type Fld = { k: string; v: string; full?: boolean; mono?: boolean };
  const e = data.emisor;
  const ubic = [findMunicipio(e.departamento ?? '', e.municipio ?? '')?.nombre, findDepartamento(e.departamento ?? '')?.nombre].filter(Boolean).join(', ');
  const emisorFields: Fld[] = [
    { k: 'NIT', v: fmtNit(e.nit), mono: true },
    { k: 'NRC', v: fmtNrc(e.nrc), mono: true },
    { k: 'Actividad económica', v: [e.codActividad, e.actividad].filter(Boolean).join(' · '), full: true },
    { k: 'Nombre comercial', v: e.nombreComercial ?? '' },
    { k: 'Teléfono', v: fmtTel(e.telefono) },
    { k: 'Correo electrónico', v: e.correo, full: true },
    { k: 'Dirección', v: [e.direccion, ubic].filter(Boolean).join(', '), full: true },
  ];
  if (!esFse) {
    emisorFields.push(
      { k: 'Establecimiento', v: [e.tipoEstablecimiento ? ESTABLECIMIENTO[e.tipoEstablecimiento] ?? e.tipoEstablecimiento : '', e.codEstable].filter(Boolean).join(' · ') },
      { k: 'Punto de venta', v: e.codPuntoVenta ?? '', mono: true },
    );
  } else if (e.codEstable || e.codPuntoVenta) {
    emisorFields.push({ k: 'Establecimiento', v: e.codEstable ?? '', mono: true }, { k: 'Punto de venta', v: e.codPuntoVenta ?? '', mono: true });
  }
  if (esFex) {
    emisorFields.push(
      { k: 'Tipo de exportación', v: ITEM_EXPOR[e.tipoItemExpor ?? 0] ?? '' },
      { k: 'Recinto fiscal / régimen', v: [e.recintoFiscal, e.regimen].filter(Boolean).join(' · ') || 'No aplica' },
    );
  }

  const r = data.receptor;
  let receptorFields: Fld[];
  let receptorNombre: string;
  if (!r) {
    receptorNombre = 'CONSUMIDOR FINAL';
    receptorFields = [{ k: 'Documento', v: 'No requerido' }, { k: 'Correo electrónico', v: '' }];
  } else {
    receptorNombre = r.nombre;
    const [docLabel, docValue] = docReceptor(r);
    const actividad = [r.codActividad, r.actividad].filter(Boolean).join(' · ');
    if (ivaSeparado) {
      receptorFields = [
        { k: 'NIT', v: fmtNit(r.nit ?? r.dui), mono: true },
        { k: 'NRC', v: fmtNrc(r.nrc), mono: true },
        { k: 'Actividad económica', v: actividad, full: true },
        { k: 'Nombre comercial', v: r.nombreComercial ?? '' },
        { k: 'Teléfono', v: fmtTel(r.telefono) },
        { k: 'Correo electrónico', v: r.correo ?? '', full: true },
        { k: 'Dirección', v: r.direccion ?? '', full: true },
      ];
    } else if (esFex) {
      receptorFields = [
        { k: docLabel, v: docValue, mono: true },
        { k: 'Tipo de persona', v: r.tipoPersona === 2 ? 'Jurídica' : r.tipoPersona === 1 ? 'Natural' : '' },
        { k: 'País', v: r.pais ?? '' },
        { k: 'Nombre comercial', v: r.nombreComercial ?? '' },
        { k: 'Actividad económica', v: actividad, full: true },
        { k: 'Teléfono', v: r.telefono ?? '' },
        { k: 'Correo electrónico', v: r.correo ?? '' },
        { k: 'Dirección', v: r.direccion ?? '', full: true },
      ];
    } else {
      // FCF y sujeto excluido: identificación por documento
      receptorFields = [
        { k: 'Tipo de documento', v: r.dui || r.nit ? docLabel : '' },
        { k: 'N.º de documento', v: r.dui ? docValue : fmtNit(r.nit), mono: true },
        ...(esFse ? [] : [{ k: 'NRC', v: r.nrc ? fmtNrc(r.nrc) : 'No aplica', mono: !!r.nrc }]),
        { k: 'Actividad económica', v: actividad || (esFse ? '' : 'No aplica'), full: esFse },
        { k: 'Correo electrónico', v: r.correo ?? '' },
        { k: 'Teléfono', v: fmtTel(r.telefono) },
        { k: 'Dirección', v: r.direccion ?? '', full: true },
      ];
    }
  }

  const cardGap = 4;
  const cardW = (CW - cardGap) / 2;
  const cardPad = 3.5;
  const innerW = cardW - cardPad * 2;
  const colW = (innerW - 4) / 2;
  const layoutFields = (fields: Fld[]) => {
    const placed: Array<Fld & { x: number; dy: number; lines: string[] }> = [];
    let col = 0, dy = 0, rowMax = 0;
    for (const f of fields) {
      const w = f.full ? innerW : colW;
      if (f.full || col === 2) { if (col > 0) { dy += rowMax; col = 0; rowMax = 0; } }
      font('normal', 7.5, f.mono ? 'courier' : 'helvetica');
      const lines = wrap(f.v || '—', w - 1);
      placed.push({ ...f, x: col === 0 ? 0 : colW + 4, dy, lines });
      const h = 3.2 + lines.length * 3.2 + 1.2;
      rowMax = Math.max(rowMax, h);
      if (f.full) { dy += rowMax; rowMax = 0; col = 0; } else col++;
    }
    return { placed, height: dy + rowMax };
  };
  font('bold', 9.2);
  const nameH = (n: string) => wrap(n, innerW).length * 4 + 1.5;
  const eLay = layoutFields(emisorFields);
  const rLay = layoutFields(receptorFields);
  const cardH = 6 + 3.5 + Math.max(nameH(e.nombre) + eLay.height, nameH(receptorNombre) + rLay.height) + 1.5;

  const card = (x: number, titulo: string, sub: string, headBg: RGB, nombre: string, lay: ReturnType<typeof layoutFields>) => {
    fill(C.white); draw(C.line, 0.25);
    doc.roundedRect(x, y, cardW, cardH, 2, 2, 'FD');
    fill(headBg);
    doc.roundedRect(x, y, cardW, 6, 2, 2, 'F');
    doc.rect(x, y + 3, cardW, 3, 'F');
    label(titulo, x + cardPad, y + 4.1, { c: C.white, size: 6.3 });
    label(sub, x + cardW - cardPad, y + 4.1, { c: C.white, size: 6.3, align: 'right' });
    let cy = y + 6 + 4.4;
    font('bold', 9.2); color(C.navy);
    const nl = wrap(nombre, innerW);
    doc.text(nl, x + cardPad, cy);
    cy += nl.length * 4 - 4 + 1.5 + 2.6;
    for (const f of lay.placed) {
      const fx = x + cardPad + f.x, fy = cy + f.dy;
      label(f.k, fx, fy);
      font('normal', 7.5, f.mono ? 'courier' : 'helvetica'); color(C.ink);
      doc.text(f.lines, fx, fy + 3.3);
    }
  };
  const recTitulo = esFse ? 'Sujeto excluido' : 'Receptor';
  const recSub = esFse ? 'Proveedor' : esFex ? 'Cliente del exterior' : esFcf ? 'Consumidor final' : 'Contribuyente';
  card(M, 'Emisor', esFse ? 'Adquirente' : 'Contribuyente', C.navy, e.nombre, eLay);
  card(M + cardW + cardGap, recTitulo, recSub, C.blue, receptorNombre, rLay);
  y += cardH + 4;

  /* ── Documentos relacionados (NC / ND) ── */
  if (data.documentosRelacionados && data.documentosRelacionados.length > 0) {
    label('Documentos relacionados', M, y + 2);
    font('normal', 7.5); color(C.ink);
    const txt = data.documentosRelacionados
      .map(d => `${TIPO_DOC_REL[d.tipo] ?? d.tipo} ${d.numero}${d.fecha ? ' · ' + displayDate(d.fecha) : ''}`).join('     ');
    const lines = wrap(txt, CW);
    doc.text(lines, M, y + 5.6);
    y += 5.6 + lines.length * 3.3 + 2;
  }

  /* ── Detalle ── */
  type Col = { key: string; label: string; w: number; align: 'left' | 'right' | 'center' };
  const fixed: Col[] = [
    { key: 'n', label: 'N.º', w: 8, align: 'center' },
    { key: 'cant', label: 'Cant.', w: 12, align: 'right' },
    { key: 'uni', label: 'Unidad', w: 15, align: 'left' },
    { key: 'desc', label: 'Descripción', w: 0, align: 'left' },
    { key: 'precio', label: esFcf ? 'Precio unit. (IVA incl.)' : 'Precio unitario', w: 21, align: 'right' },
    { key: 'descu', label: 'Descuento', w: 17, align: 'right' },
  ];
  const amountCols: Col[] = esFse
    ? [{ key: 'gravada', label: 'Compra', w: 26, align: 'right' }]
    : esFex
      ? [{ key: 'nograv', label: 'Otros no gravados', w: 21, align: 'right' }, { key: 'gravada', label: 'Ventas gravadas', w: 23, align: 'right' }]
      : [
        { key: 'nosuj', label: 'Ventas no sujetas', w: 18, align: 'right' },
        { key: 'exenta', label: 'Ventas exentas', w: 18, align: 'right' },
        { key: 'gravada', label: 'Ventas gravadas', w: 22, align: 'right' },
      ];
  const cols = [...fixed, ...amountCols];
  cols.find(c => c.key === 'desc')!.w = CW - cols.reduce((s, c) => s + c.w, 0);
  const colX: Record<string, number> = {};
  { let cx = M; for (const c of cols) { colX[c.key] = cx; cx += c.w; } }
  const cellX = (c: Col) => c.align === 'right' ? colX[c.key] + c.w - 1.6 : c.align === 'center' ? colX[c.key] + c.w / 2 : colX[c.key] + 1.6;
  const descW = cols.find(c => c.key === 'desc')!.w - 3.2;

  const drawHead = () => {
    const hh = 8.4;
    fill(C.navy);
    doc.roundedRect(M, y, CW, hh, 1.6, 1.6, 'F');
    doc.rect(M, y + hh - 2, CW, 2, 'F');
    for (const c of cols) {
      font('bold', 5.6);
      const lines = wrap(c.label.toUpperCase(), c.w - 2.4);
      const startY = y + hh - 2.2 - (lines.length - 1) * 2.3;
      lines.forEach((l, i) => { color(C.white); doc.text(l, cellX(c), startY + i * 2.3, { align: c.align }); });
    }
    y += hh;
  };
  const FOOTER_TOP = H - 17;
  const continuation = () => {
    accentBar();
    font('bold', 8.5); color(C.navy);
    doc.text(TIPO_LABEL[tipo].toUpperCase(), M, y + 3);
    font('normal', 7.5); color(C.muted);
    doc.text(`${data.numeroControl}   ·   continuación`, W - M, y + 3, { align: 'right' });
    y += 7;
  };
  drawHead();
  const lineH = 7.6 * 1.15 * PT;
  data.items.forEach((it, i) => {
    font('normal', 7.6);
    const desc = it.codigo ? `${it.codigo} · ${it.descripcion}` : it.descripcion;
    const lines = wrap(desc, descW);
    const rh = 5.6 + (lines.length - 1) * lineH;
    if (y + rh > FOOTER_TOP - 8) { doc.addPage(); y = M; continuation(); drawHead(); }
    if (i % 2 === 1) { fill([250, 251, 253]); doc.rect(M, y, CW, rh, 'F'); }
    const ty2 = y + 3.8;
    const val: Record<string, string> = {
      n: String(i + 1),
      cant: formatQty(it.cantidad),
      uni: UNIDADES[it.uniMedida ?? 59] ?? String(it.uniMedida),
      precio: money(it.precioUni),
      descu: money(it.descuento ?? 0),
      nosuj: money(it.ventaNoSuj ?? 0),
      exenta: money(it.ventaExenta ?? 0),
      nograv: money(it.noGravado ?? 0),
      gravada: money(it.ventaGravada ?? it.total),
    };
    for (const c of cols) {
      if (c.key === 'desc') { font('normal', 7.6); color(C.ink); doc.text(lines, cellX(c), ty2); continue; }
      font(c.key === 'gravada' ? 'bold' : 'normal', 7.6); color(c.key === 'uni' ? C.muted : C.ink);
      doc.text(val[c.key], cellX(c), ty2, { align: c.align });
    }
    y += rh;
    draw(C.lineSoft, 0.2); doc.line(M, y, W - M, y);
  });
  // Fila de sumas
  const sum = (f: (it: PdfData['items'][number]) => number) => data.items.reduce((s, it) => s + f(it), 0);
  const t = data.totales;
  const sumas: Record<string, number> = {
    descu: sum(it => it.descuento ?? 0),
    nosuj: t.totalNoSuj ?? sum(it => it.ventaNoSuj ?? 0),
    exenta: t.totalExenta ?? sum(it => it.ventaExenta ?? 0),
    nograv: t.totalNoGravado ?? sum(it => it.noGravado ?? 0),
    gravada: t.totalGravada ?? sum(it => it.ventaGravada ?? it.total),
  };
  if (y + 7 > FOOTER_TOP - 4) { doc.addPage(); y = M; continuation(); }
  fill(C.bg); doc.rect(M, y, CW, 6.4, 'F');
  draw(C.navy, 0.45); doc.line(M, y, W - M, y);
  font('bold', 7.6); color(C.ink);
  doc.text('SUMAS', M + 1.6, y + 4.3);
  for (const c of cols) if (c.key in sumas) doc.text(money(sumas[c.key]), cellX(c), y + 4.3, { align: c.align });
  y += 6.4 + 4;

  /* ── Resumen ── */
  type Row = { k: string; v: number; kind?: 'sec' | 'minus' | 'plus' };
  const descTotal = t.descuento ?? sumas.descu;
  const subTotalVentas = t.subTotalVentas ?? (sumas.nosuj + sumas.exenta + sumas.gravada);
  const rows: Row[] = [];
  if (esFse) {
    rows.push({ k: 'Total de compras', v: subTotalVentas, kind: 'sec' });
    rows.push({ k: 'Descuentos', v: descTotal, kind: 'minus' });
    rows.push({ k: 'Sub-total', v: t.subtotal, kind: 'sec' });
    rows.push({ k: 'IVA retenido 1%', v: t.retencionIva ?? 0, kind: 'minus' });
    rows.push({ k: 'Retención de renta', v: t.retencionRenta ?? 0, kind: 'minus' });
  } else if (esFex) {
    rows.push({ k: 'Ventas gravadas (tasa 0 %)', v: sumas.gravada, kind: 'sec' });
    rows.push({ k: 'Descuentos', v: descTotal, kind: 'minus' });
    rows.push({ k: 'Flete', v: t.flete ?? 0, kind: 'plus' });
    rows.push({ k: 'Seguro', v: t.seguro ?? 0, kind: 'plus' });
    rows.push({ k: 'Monto total de la operación', v: t.montoTotalOperacion ?? t.subtotal, kind: 'sec' });
    rows.push({ k: 'Otros montos no gravados', v: t.totalNoGravado ?? 0, kind: 'plus' });
  } else {
    rows.push({ k: 'Sumatoria de ventas', v: subTotalVentas, kind: 'sec' });
    rows.push({ k: 'Descuentos', v: descTotal, kind: 'minus' });
    rows.push({ k: 'Sub-total', v: t.subtotal, kind: 'sec' });
    if (ivaSeparado) rows.push({ k: 'IVA 13 %', v: t.iva, kind: 'plus' });
    rows.push({ k: 'Monto total de la operación', v: t.montoTotalOperacion ?? (ivaSeparado ? t.subtotal + t.iva : t.subtotal), kind: 'sec' });
    if (ivaSeparado) rows.push({ k: 'IVA percibido 1 %', v: t.ivaPercibido ?? 0, kind: 'plus' });
    rows.push({ k: 'IVA retenido 1 %', v: t.retencionIva ?? 0, kind: 'minus' });
    rows.push({ k: 'Retención de renta', v: t.retencionRenta ?? 0, kind: 'minus' });
    rows.push({ k: 'Otros montos no afectos', v: t.totalNoGravado ?? 0, kind: 'plus' });
  }

  const tw = 74, tx = W - M - tw;
  const rH = 5;
  const noteH = esFcf ? 7 : 0;
  const totH = rows.length * rH + 9.5 + noteH;

  // Columna izquierda: letras, condición/pagos/observaciones, firmas
  const lw = CW - tw - 5;
  const pagosTxt = (data.pagos ?? []).filter(p => p.codigo).map(p =>
    `${FORMA_PAGO[p.codigo] ?? p.codigo}: ${money(p.monto)}${p.referencia ? ` · Ref. ${p.referencia}` : ''}${p.plazo && p.periodo ? ` · ${p.periodo} ${PLAZO[p.plazo] ?? ''}` : ''}`,
  ).join('\n') || '—';
  font('bold', 8);
  const letras = data.totalEnLetras || numeroALetras(t.total);
  const letrasLines = wrap(letras, lw - 7);
  font('normal', 7.5);
  const halfW = (lw - 7 - 4) / 2;
  const pagoLines = wrap(pagosTxt, halfW);
  const obsLines = wrap(data.observaciones || 'Sin observaciones', lw - 7);
  const incoLines = esFex ? wrap(data.incoterms || 'No aplica', halfW) : [];
  const box1H = 4 + 3 + letrasLines.length * 3.5 + 2;
  const condRowH = 3.3 + Math.max(1, pagoLines.length) * 3.25;
  const box2H = 3.4 + condRowH + (esFex ? 2 + 3.3 + incoLines.length * 3.25 : 0) + 2 + 3.3 + obsLines.length * 3.25 + 2.6;
  // El bloque de firmas (extensión) es opcional en el JSON: si no cabe en la hoja se omite antes de paginar
  const fits = (h: number) => y + Math.max(totH, h) <= FOOTER_TOP - 2;
  const baseLeftH = box1H + 2.5 + box2H;
  const conFirmas = fits(baseLeftH + 2.5 + 15.5) || !fits(baseLeftH) || !!(data.extension?.nombRecibe || data.extension?.nombEntrega);
  const box3H = conFirmas ? 15.5 : 0;
  const leftH = baseLeftH + (box3H ? 2.5 + box3H : 0);
  if (!fits(leftH)) { doc.addPage(); y = M; continuation(); }

  let by = y;
  const boxL = (h: number) => { fill(C.white); draw(C.line, 0.25); doc.roundedRect(M, by, lw, h, 2, 2, 'FD'); };
  boxL(box1H);
  label('Valor en letras', M + 3.5, by + 4);
  font('bold', 8); color(C.navy);
  doc.text(letrasLines, M + 3.5, by + 7.6);
  by += box1H + 2.5;
  boxL(box2H);
  let iy2 = by + 3.8;
  label('Condición de la operación', M + 3.5, iy2);
  label('Forma(s) de pago', M + 3.5 + halfW + 4, iy2);
  font('normal', 7.5); color(C.ink);
  doc.text(CONDICION[data.condicionOperacion ?? 1] ?? 'Contado', M + 3.5, iy2 + 3.3);
  doc.text(pagoLines, M + 3.5 + halfW + 4, iy2 + 3.3);
  iy2 += condRowH + 2;
  if (esFex) {
    label('Incoterms', M + 3.5, iy2);
    font('normal', 7.5); color(C.ink);
    doc.text(incoLines, M + 3.5, iy2 + 3.3);
    iy2 += 3.3 + incoLines.length * 3.25 + 2;
  }
  label('Observaciones', M + 3.5, iy2);
  font('normal', 7.5); color(C.ink);
  doc.text(obsLines, M + 3.5, iy2 + 3.3);
  by += box2H + 2.5;
  if (box3H) {
  boxL(box3H);
  label('Extensión — entrega y recepción', M + 3.5, by + 4);
  const sw = (lw - 7 - 6) / 2;
  const ext = data.extension ?? {};
  const firma = (x: number, nombre: string, rol: string, docu?: string | null) => {
    draw(C.ink, 0.25); doc.line(x, by + 9.4, x + sw, by + 9.4);
    font('bold', 6.8); color(C.ink);
    if (nombre) doc.text(wrap(nombre, sw)[0], x, by + 12);
    font('normal', 6.2); color(C.muted);
    doc.text(`${rol}${docu ? ` · Doc. ${docu}` : ''}`, x, by + 14.3);
  };
  firma(M + 3.5, ext.nombEntrega ?? '', 'Responsable por parte del emisor', ext.docuEntrega);
  firma(M + 3.5 + sw + 6, ext.nombRecibe ?? '', esFse ? 'Sujeto excluido' : 'Recibido por', ext.docuRecibe);
  }

  // Columna derecha: totales
  fill(C.white); draw(C.line, 0.25);
  doc.roundedRect(tx, y, tw, totH, 2, 2, 'FD');
  let ty3 = y;
  rows.forEach((row, i) => {
    if (row.kind === 'sec') {
      fill(C.bg);
      if (i === 0) { doc.roundedRect(tx + 0.15, ty3 + 0.15, tw - 0.3, rH, 1.8, 1.8, 'F'); doc.rect(tx + 0.15, ty3 + 2, tw - 0.3, rH - 1.85, 'F'); }
      else doc.rect(tx + 0.15, ty3, tw - 0.3, rH, 'F');
    }
    font(row.kind === 'sec' ? 'bold' : 'normal', 7.5); color(row.kind === 'sec' ? C.ink : C.muted);
    doc.text(row.k, tx + 3.5, ty3 + 3.4);
    const sign = row.kind === 'minus' ? '(-) ' : row.kind === 'plus' && i > 0 ? '(+) ' : '';
    color(C.ink);
    doc.text(`${sign}${money(row.v)}`, W - M - 3.5, ty3 + 3.4, { align: 'right' });
    ty3 += rH;
    draw(C.lineSoft, 0.2); doc.line(tx, ty3, W - M, ty3);
  });
  fill(C.navy);
  const gH = 9.5;
  if (noteH) doc.rect(tx, ty3, tw, gH, 'F');
  else { doc.roundedRect(tx, ty3, tw, gH, 2, 2, 'F'); doc.rect(tx, ty3, tw, 2, 'F'); }
  font('bold', 8); color(C.white);
  doc.text('TOTAL A PAGAR', tx + 3.5, ty3 + 6.1, { charSpace: 0.2 });
  font('bold', 12.5);
  doc.text(money(t.total), W - M - 3.5, ty3 + 6.6, { align: 'right' });
  ty3 += gH;
  if (noteH) {
    fill(C.blueSoft);
    doc.roundedRect(tx, ty3, tw, noteH, 2, 2, 'F'); doc.rect(tx, ty3, tw, 2, 'F');
    font('normal', 6.3); color(C.muted);
    doc.text(`Precios con IVA incluido. IVA 13 % contenido en`, tx + 3.5, ty3 + 3);
    doc.text(`las ventas gravadas: ${money(t.iva)}`, tx + 3.5, ty3 + 5.6);
  }
  y = Math.max(by + box3H, y + totH) + 4;
  void y;

  /* ── Marcas de agua ── */
  const watermark = (txt: string, c: RGB, op: number, size: number) => {
    for (let p = 1; p <= doc.getNumberOfPages(); p++) {
      doc.setPage(p);
      doc.saveGraphicsState();
      doc.setGState(new (doc as unknown as { GState: new (o: { opacity: number }) => unknown }).GState({ opacity: op }) as never);
      font('bold', size); color(c);
      doc.text(txt, W / 2, H / 2 + 20, { align: 'center', angle: 32 });
      doc.restoreGraphicsState();
    }
  };
  if (data.anulado) watermark('ANULADO', C.danger, 0.1, 84);
  else if (data.borrador) watermark('PREFACTURA', C.warn, 0.08, 70);
  else if (data.ambiente === '00') watermark('SIN VALIDEZ TRIBUTARIA', C.warn, 0.06, 44);

  /* ── Pie en todas las páginas ── */
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    draw(C.line, 0.25); doc.line(M, H - 15, W - M, H - 15);
    font('normal', 6.2); color(C.muted);
    doc.text(`Representación gráfica de un Documento Tributario Electrónico (${TIPO_LABEL[tipo]}) emitido conforme a la normativa del Ministerio de Hacienda`, M, H - 11.4);
    doc.text(`de El Salvador. Verifique su validez escaneando el código QR o en admin.factura.gob.sv/consultaPublica con el código de generación.`, M, H - 8.6);
    doc.text(`Página ${p} de ${pages}`, W - M, H - 11.4, { align: 'right' });
    font('normal', 6.2, 'courier');
    doc.text(data.numeroControl, W - M, H - 8.6, { align: 'right' });
  }
  return doc;
}

/** Total en letras (fallback cuando el JSON no trae resumen.totalLetras). */
export function numeroALetras(monto: number): string {
  const U = ['', 'UNO', 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE', 'DIEZ', 'ONCE', 'DOCE', 'TRECE', 'CATORCE', 'QUINCE',
    'DIECISÉIS', 'DIECISIETE', 'DIECIOCHO', 'DIECINUEVE', 'VEINTE', 'VEINTIUNO', 'VEINTIDÓS', 'VEINTITRÉS', 'VEINTICUATRO',
    'VEINTICINCO', 'VEINTISÉIS', 'VEINTISIETE', 'VEINTIOCHO', 'VEINTINUEVE'];
  const D = ['', '', '', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'];
  const CEN = ['', 'CIENTO', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS', 'QUINIENTOS', 'SEISCIENTOS', 'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS'];
  const cien = (n: number): string => {
    if (n === 100) return 'CIEN';
    const c = Math.floor(n / 100), r = n % 100;
    let s = CEN[c];
    if (r) s += (s ? ' ' : '') + (r < 30 ? U[r] : D[Math.floor(r / 10)] + (r % 10 ? ' Y ' + U[r % 10] : ''));
    return s;
  };
  const ent = (n: number): string => {
    if (n === 0) return 'CERO';
    const mill = Math.floor(n / 1e6), mil = Math.floor((n % 1e6) / 1000), res = n % 1000;
    let s = '';
    if (mill) s += mill === 1 ? 'UN MILLÓN' : cien(mill).replace(/UNO$/, 'UN') + ' MILLONES';
    if (mil) s += (s ? ' ' : '') + (mil === 1 ? 'MIL' : cien(mil).replace(/UNO$/, 'UN') + ' MIL');
    if (res) s += (s ? ' ' : '') + cien(res);
    return s;
  };
  const total = Math.round(monto * 100) / 100;
  const e = Math.floor(total), c = Math.round((total - e) * 100);
  return `${ent(e)} ${String(c).padStart(2, '0')}/100 DÓLARES`;
}

/* ───────────────────────── Ticket 80mm (térmico) ───────────────────────── */

export async function downloadDteTicket(data: PdfData, opts?: PdfOutputOpts): Promise<void> {
  const W = 80;  // 80mm = ancho estándar térmico
  // Altura larga; la térmica corta cuando termina el contenido. 200mm cabe
  // sobradamente para tickets típicos (hasta ~30 líneas de items).
  const doc = new jsPDF({ unit: 'mm', format: [W, 200], orientation: 'portrait' });
  const M = 3;
  let y = 5;

  const fill = (rgb: readonly [number, number, number]) => doc.setFillColor(rgb[0], rgb[1], rgb[2]);
  const text = (rgb: readonly [number, number, number]) => doc.setTextColor(rgb[0], rgb[1], rgb[2]);

  /* Header — nombre COMERCIAL grande arriba (lo que predomina), razón social
     pequeña debajo. Si no hay nombre comercial, sólo razón social. */
  text(PALETTE.textDark);
  doc.setFont('helvetica', 'bold');

  const hasComercial = !!(data.emisor.nombreComercial
    && data.emisor.nombreComercial.trim()
    && data.emisor.nombreComercial !== data.emisor.nombre);

  if (hasComercial) {
    doc.setFontSize(14);
    const comLines = doc.splitTextToSize(data.emisor.nombreComercial!.toUpperCase(), W - 2 * M);
    for (const line of comLines) {
      doc.text(line, W / 2, y, { align: 'center' });
      y += 5.5;
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    text(PALETTE.textMuted);
    const rsLines = doc.splitTextToSize(data.emisor.nombre, W - 2 * M);
    for (const line of rsLines) {
      doc.text(line, W / 2, y, { align: 'center' });
      y += 3;
    }
    text(PALETTE.textDark);
  } else {
    doc.setFontSize(11);
    const nameLines = doc.splitTextToSize(data.emisor.nombre.toUpperCase(), W - 2 * M);
    for (const line of nameLines) {
      doc.text(line, W / 2, y, { align: 'center' });
      y += 4.5;
    }
  }

  y += 1;
  doc.setFontSize(7);
  doc.setFont('helvetica', 'normal');
  doc.text(`NIT ${data.emisor.nit}   NRC ${data.emisor.nrc}`, W / 2, y, { align: 'center' }); y += 3;

  const dirLines = doc.splitTextToSize(data.emisor.direccion, W - 2 * M);
  for (const line of dirLines.slice(0, 2)) {
    doc.text(line, W / 2, y, { align: 'center' });
    y += 3;
  }
  if (data.emisor.telefono) {
    doc.text(`Tel ${data.emisor.telefono}`, W / 2, y, { align: 'center' });
    y += 3;
  }

  y += 1;
  drawDashed(doc, M, y, W - M); y += 3;

  /* Tipo DTE + ambiente */
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  text(PALETTE.brand);
  doc.text(TIPO_LABEL[data.tipo].toUpperCase(), W / 2, y, { align: 'center' });
  y += 4;

  if (data.ambiente === '00') {
    text(PALETTE.warning);
    doc.setFontSize(7);
    doc.text('AMBIENTE PRUEBAS — SIN VALOR FISCAL', W / 2, y, { align: 'center' });
    y += 3.5;
  }

  text(PALETTE.textDark);
  doc.setFont('courier', 'normal');
  doc.setFontSize(7);
  doc.text(data.numeroControl, W / 2, y, { align: 'center' });
  y += 3;
  const fechaHora = `${displayDate(data.fecha)}${data.horaEmision ? '  ' + data.horaEmision : ''}`;
  doc.setFont('helvetica', 'normal');
  doc.text(fechaHora, W / 2, y, { align: 'center' });
  y += 4;

  /* Cliente */
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  if (data.receptor) {
    text(PALETTE.textMuted);
    doc.text('Cliente:', M, y);
    text(PALETTE.textDark);
    doc.setFont('helvetica', 'bold');
    doc.text(truncate(data.receptor.nombre, 28), M + 11, y);
    y += 3.5;
    doc.setFont('helvetica', 'normal');
    const ids = [
      data.receptor.nit && `NIT ${data.receptor.nit}`,
      data.receptor.dui && `DUI ${data.receptor.dui}`,
    ].filter(Boolean).join('  ');
    if (ids) {
      text(PALETTE.textMuted);
      doc.text(ids, M, y);
      y += 3.5;
    }
  } else {
    text(PALETTE.textMuted);
    doc.setFont('helvetica', 'italic');
    doc.text('Consumidor anónimo', W / 2, y, { align: 'center' });
    y += 3.5;
  }

  drawDashed(doc, M, y, W - M); y += 3;

  /* Items */
  text(PALETTE.textDark);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);

  for (const item of data.items) {
    const descLines = doc.splitTextToSize(item.descripcion, W - 2 * M - 18);
    doc.setFont('helvetica', 'bold');
    doc.text(descLines[0] ?? '', M, y);
    doc.setFont('helvetica', 'normal');
    doc.text(`$${item.total.toFixed(2)}`, W - M, y, { align: 'right' });
    y += 3;
    for (const line of descLines.slice(1)) {
      doc.text(line, M, y); y += 3;
    }
    // qty x precio
    text(PALETTE.textMuted);
    doc.setFontSize(6.5);
    doc.text(`${formatQty(item.cantidad)} x $${item.precioUni.toFixed(2)}`, M, y);
    text(PALETTE.textDark);
    doc.setFontSize(7.5);
    y += 3;
  }

  drawDashed(doc, M, y, W - M); y += 3;

  /* Totales */
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  if (data.tipo === 'fcf') {
    drawTicketLine(doc, M, y, W - M, 'Subtotal sin IVA', `$${data.totales.subtotal.toFixed(2)}`);
    y += 3.5;
    drawTicketLine(doc, M, y, W - M, 'IVA 13% implícito', `$${data.totales.iva.toFixed(2)}`);
    y += 3.5;
  } else if (data.tipo === 'ccf' || data.tipo === 'nc') {
    drawTicketLine(doc, M, y, W - M, 'Subtotal', `$${data.totales.subtotal.toFixed(2)}`);
    y += 3.5;
    drawTicketLine(doc, M, y, W - M, 'IVA 13%', `$${data.totales.iva.toFixed(2)}`);
    y += 3.5;
  }
  if (data.totales.descuento && data.totales.descuento > 0) {
    text(PALETTE.danger);
    drawTicketLine(doc, M, y, W - M, 'Descuento', `-$${data.totales.descuento.toFixed(2)}`);
    text(PALETTE.textDark);
    y += 3.5;
  }
  if (data.totales.retencionRenta && data.totales.retencionRenta > 0) {
    text(PALETTE.danger);
    drawTicketLine(doc, M, y, W - M, 'Retención Renta', `-$${data.totales.retencionRenta.toFixed(2)}`);
    text(PALETTE.textDark);
    y += 3.5;
  }
  y += 1;

  /* TOTAL — destacado */
  fill(PALETTE.brand);
  doc.rect(M, y, W - 2 * M, 7, 'F');
  text(PALETTE.white);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('TOTAL', M + 2, y + 5);
  doc.text(`$${data.totales.total.toFixed(2)}`, W - M - 2, y + 5, { align: 'right' });
  y += 9;

  text(PALETTE.textDark);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6);
  doc.text('Sello recibido (MH):', M, y); y += 2.5;
  doc.setFont('courier', 'normal');
  doc.setFontSize(5.5);
  const selloLines = doc.splitTextToSize(data.selloRecibido ?? '— sin sello —', W - 2 * M);
  for (const line of selloLines) {
    doc.text(line, M, y);
    y += 2.5;
  }
  y += 2;

  /* QR */
  const qrUrl = buildConsultaUrl(data);
  const qrDataUrl = await QRCode.toDataURL(qrUrl, { width: 200, margin: 0 });
  const qrSize = 28;
  doc.addImage(qrDataUrl, 'PNG', (W - qrSize) / 2, y, qrSize, qrSize);
  y += qrSize + 2;

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(6.5);
  text(PALETTE.textMuted);
  doc.text('Verifique escaneando el QR', W / 2, y, { align: 'center' }); y += 3;
  doc.text('o en admin.factura.gob.sv', W / 2, y, { align: 'center' }); y += 4;

  /* Anulado watermark */
  if (data.anulado) {
    text([245, 200, 200]);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(28);
    doc.text('ANULADO', W / 2, 100, { align: 'center', angle: 30 });
    text(PALETTE.textDark);
  }

  /* Footer */
  text(PALETTE.textDark);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.text('¡Gracias por su preferencia!', W / 2, y, { align: 'center' }); y += 3;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6);
  text(PALETTE.textMuted);
  doc.text('Representación gráfica del DTE', W / 2, y, { align: 'center' }); y += 2.5;
  doc.text(`Generado ${new Date().toLocaleString('es-SV')}`, W / 2, y, { align: 'center' });

  const filename = `TICKET_${data.tipo.toUpperCase()}_${data.numeroControl}.pdf`;
  outputDoc(doc, filename, opts);
}

/** Salida: descarga, o abre con autoPrint en otra pestaña. */
function outputDoc(doc: jsPDF, filename: string, opts?: PdfOutputOpts): void {
  if (opts?.mode === 'print') {
    doc.autoPrint();
    const blobUrl = doc.output('bloburl') as unknown as string;
    window.open(blobUrl, '_blank');
  } else {
    doc.save(filename);
  }
}

/* ───────────────────────── Helpers ───────────────────────── */



function drawTicketLine(
  doc: jsPDF, x1: number, y: number, x2: number, label: string, value: string,
) {
  doc.text(label, x1, y);
  doc.text(value, x2, y, { align: 'right' });
}

function drawDashed(doc: jsPDF, x1: number, y: number, x2: number): void {
  // jsPDF v2 expone setLineDashPattern; v1 expone setLineDash. Tipos no
  // siempre lo declaran. Cast a unknown para evitar la dependencia de versión.
  const d = doc as unknown as { setLineDashPattern?: (p: number[], phase: number) => void; setLineDash?: (p: number[]) => void };
  doc.setDrawColor(PALETTE.border[0], PALETTE.border[1], PALETTE.border[2]);
  d.setLineDashPattern?.([1, 1], 0);
  d.setLineDash?.([1, 1]);
  doc.line(x1, y, x2, y);
  d.setLineDashPattern?.([], 0);
  d.setLineDash?.([]);
}

function buildConsultaUrl(d: PdfData): string {
  return `https://admin.factura.gob.sv/consultaPublica?ambiente=${d.ambiente}&codGen=${d.codigoGeneracion}&fechaEmi=${d.fecha}`;
}

function displayDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

function formatQty(n: number): string {
  return n % 1 === 0 ? String(n) : n.toFixed(2);
}
