import { fechaEmision } from './pdf.js';
import { createWriteStream } from 'node:fs';
import PDFDocument from 'pdfkit';
import type { DteRecord } from './storage.js';

/**
 * PDF carta del DTE (representación gráfica) — mismo formato que el PDF que se
 * descarga desde el ERP (src/lib/dte/pdf.ts) para que el cliente reciba por
 * correo exactamente el mismo documento:
 *
 *   encabezado con logo del emisor + recuadro del tipo de DTE y ambiente ·
 *   identificación (código de generación, número de control, sello, fecha y
 *   hora, modelo, transmisión, condición, moneda) + QR de consulta pública ·
 *   datos fiscales completos de emisor y receptor / sujeto excluido · detalle
 *   con ventas no sujetas, exentas y gravadas · resumen con todas las líneas
 *   del JSON · valor en letras, pagos, observaciones y extensión · pie legal.
 *
 * Soporta FCF (01), CCF (03), NC (05), ND (06), FEX (11) y FSE (14).
 * Las coordenadas se escriben en mm (como en el ERP) y se convierten a pt.
 */

type Obj = Record<string, unknown>;
type RGB = readonly [number, number, number];

const MM = 72 / 25.4;
const C = {
  navy: [11, 35, 87] as RGB, blue: [20, 102, 216] as RGB, blueSoft: [234, 242, 253] as RGB,
  ink: [22, 33, 58] as RGB, muted: [91, 103, 130] as RGB, line: [214, 221, 234] as RGB,
  lineSoft: [233, 237, 245] as RGB, bg: [245, 247, 251] as RGB, zebra: [250, 251, 253] as RGB, white: [255, 255, 255] as RGB,
  warn: [180, 83, 9] as RGB, warnBg: [255, 246, 229] as RGB, warnLine: [243, 199, 132] as RGB,
  ok: [15, 107, 62] as RGB, okBg: [232, 247, 239] as RGB, okLine: [154, 217, 182] as RGB,
  danger: [176, 42, 55] as RGB, dangerBg: [253, 236, 238] as RGB, dangerLine: [235, 160, 168] as RGB,
};

export const TIPO_LABEL: Record<string, string> = {
  '01': 'Factura', '03': 'Comprobante de Crédito Fiscal', '05': 'Nota de Crédito', '06': 'Nota de Débito',
  '11': 'Factura de Exportación', '14': 'Factura de Sujeto Excluido',
};
const TIPO_VERSION: Record<string, number> = { '01': 1, '03': 3, '05': 3, '06': 3, '11': 1, '14': 1 };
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
const DEPARTAMENTOS: Record<string, string> = {
  '01': 'Ahuachapán', '02': 'Santa Ana', '03': 'Sonsonate', '04': 'Chalatenango', '05': 'La Libertad', '06': 'San Salvador',
  '07': 'Cuscatlán', '08': 'La Paz', '09': 'Cabañas', '10': 'San Vicente', '11': 'Usulután', '12': 'San Miguel', '13': 'Morazán', '14': 'La Unión',
};

const S = (v: unknown): string => (v === undefined || v === null ? '' : String(v));
const N = (v: unknown): number => Number(v ?? 0) || 0;
const money = (n: number): string => (n < 0 ? '-' : '') + '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtNit = (v?: unknown): string => {
  const d = S(v).replace(/\D/g, '');
  if (d.length === 9) return `${d.slice(0, 8)}-${d.slice(8)}`;
  return d.length === 14 ? `${d.slice(0, 4)}-${d.slice(4, 10)}-${d.slice(10, 13)}-${d.slice(13)}` : S(v);
};
const fmtDui = (v?: unknown): string => { const d = S(v).replace(/\D/g, ''); return d.length === 9 ? `${d.slice(0, 8)}-${d.slice(8)}` : S(v); };
const fmtNrc = (v?: unknown): string => { const d = S(v).replace(/\D/g, ''); return d.length > 1 ? `${d.slice(0, -1)}-${d.slice(-1)}` : S(v); };
const fmtTel = (v?: unknown): string => { const d = S(v).replace(/\D/g, ''); return d.length === 8 ? `${d.slice(0, 4)}-${d.slice(4)}` : S(v); };
const displayDate = (iso: string): string => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso); return m ? `${m[3]}/${m[2]}/${m[1]}` : iso; };
const formatQty = (n: number): string => (n % 1 === 0 ? String(n) : n.toFixed(2));
const dirTexto = (d: Obj | undefined | null): string =>
  d ? [S(d.complemento), DEPARTAMENTOS[S(d.departamento)]].filter(Boolean).join(', ') : '';

export interface CartaOpts {
  /** Logo del emisor como data URL PNG/JPEG (brand_config.logo_url del tenant). */
  logo?: string | null;
}

export async function renderCarta(target: string, rec: DteRecord, qrDataUrl: string, opts: CartaOpts = {}): Promise<void> {
  const doc = new PDFDocument({ size: 'LETTER', margin: 0, autoFirstPage: true, bufferPages: true });
  const stream = createWriteStream(target);
  doc.pipe(stream);

  const dte = (rec.dte_json ?? {}) as Obj;
  const ident = (dte.identificacion ?? {}) as Obj;
  const tipoDte = S(ident.tipoDte) || rec.tipo_dte;
  const emisor = (dte.emisor ?? {}) as Obj;
  const receptor = (dte.receptor ?? dte.sujetoExcluido ?? null) as Obj | null;
  const items = (dte.cuerpoDocumento ?? []) as Obj[];
  const resumen = (dte.resumen ?? {}) as Obj;
  const extension = (dte.extension ?? null) as Obj | null;
  const relacionados = (dte.documentoRelacionado ?? []) as Obj[];
  const esFse = tipoDte === '14', esFex = tipoDte === '11', esFcf = tipoDte === '01';
  const ivaSeparado = tipoDte === '03' || tipoDte === '05' || tipoDte === '06';
  const anulado = rec.estado === 'ANULADO';
  const ambiente = S(rec.ambiente || ident.ambiente || '01');

  /* ── helpers de dibujo (mm, baseline como en jsPDF) ── */
  const W = 215.9, H = 279.4, M = 14, CW = W - 2 * M;
  const fillC = (c: RGB) => doc.fillColor([c[0], c[1], c[2]]);
  const strokeC = (c: RGB, w = 0.2) => doc.strokeColor([c[0], c[1], c[2]]).lineWidth(w * MM);
  const rect = (x: number, y: number, w: number, h: number, c: RGB) => { doc.rect(x * MM, y * MM, w * MM, h * MM).fill([c[0], c[1], c[2]]); };
  const rrect = (x: number, y: number, w: number, h: number, r: number, fill: RGB | null, stroke?: RGB, sw = 0.25) => {
    doc.roundedRect(x * MM, y * MM, w * MM, h * MM, r * MM);
    if (fill && stroke) { strokeC(stroke, sw); doc.fillAndStroke([fill[0], fill[1], fill[2]], [stroke[0], stroke[1], stroke[2]]); }
    else if (fill) doc.fill([fill[0], fill[1], fill[2]]);
    else if (stroke) { strokeC(stroke, sw); doc.stroke(); }
  };
  const hline = (x1: number, x2: number, y: number, c: RGB, w = 0.2) => { strokeC(c, w); doc.moveTo(x1 * MM, y * MM).lineTo(x2 * MM, y * MM).stroke(); };
  type Font = 'normal' | 'bold' | 'mono';
  const setFont = (f: Font, size: number) => doc.font(f === 'bold' ? 'Helvetica-Bold' : f === 'mono' ? 'Courier' : 'Helvetica').fontSize(size);
  const text = (s: string, x: number, baseline: number, o: { f?: Font; size: number; c: RGB; align?: 'left' | 'right' | 'center'; cs?: number }) => {
    setFont(o.f ?? 'normal', o.size); fillC(o.c);
    const asc = o.f === 'mono' ? 0.63 : 0.718;
    const yTop = baseline * MM - asc * o.size;
    const cs = o.cs ?? 0;
    const w = doc.widthOfString(s, { characterSpacing: cs });
    const xPt = o.align === 'right' ? x * MM - w : o.align === 'center' ? x * MM - w / 2 : x * MM;
    doc.text(s, xPt, yTop, { lineBreak: false, characterSpacing: cs });
  };
  const lines = (s: string[], x: number, baseline: number, step: number, o: Parameters<typeof text>[3]) =>
    s.forEach((l, i) => text(l, x, baseline + i * step, o));
  const wrap = (s: string, wMm: number, f: Font, size: number): string[] => {
    setFont(f, size);
    const maxW = wMm * MM;
    const out: string[] = [];
    for (const para of (s || '').split('\n')) {
      let cur = '';
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const cand = cur ? `${cur} ${word}` : word;
        if (doc.widthOfString(cand) <= maxW) { cur = cand; continue; }
        if (cur) out.push(cur);
        // palabra más ancha que la columna: se corta por caracteres
        let w = word;
        while (doc.widthOfString(w) > maxW && w.length > 1) {
          let k = w.length - 1;
          while (k > 1 && doc.widthOfString(w.slice(0, k)) > maxW) k--;
          out.push(w.slice(0, k)); w = w.slice(k);
        }
        cur = w;
      }
      out.push(cur);
    }
    return out.length ? out : [''];
  };
  const label = (t: string, x: number, y: number, o?: { align?: 'left' | 'right' | 'center'; c?: RGB; size?: number }) =>
    text(t.toUpperCase(), x, y, { f: 'bold', size: o?.size ?? 5.8, c: o?.c ?? C.muted, align: o?.align, cs: o?.align && o.align !== 'left' ? 0 : 0.55 });

  const accentBar = () => { rect(0, 0, W * 0.7, 2, C.navy); rect(W * 0.7, 0, W * 0.3, 2, C.blue); };
  accentBar();

  /* ── Encabezado ── */
  let y = M;
  const boxW = 68, leftW = CW - boxW - 8;
  let ly = y;
  let hasLogo = false;
  const logoBuf = logoBuffer(opts.logo);
  if (logoBuf) {
    try {
      const img = (doc as unknown as { openImage: (b: Buffer) => { width: number; height: number } }).openImage(logoBuf);
      let h = 17, w = (img.width / img.height) * h;
      const maxW = Math.min(80, leftW);
      if (w > maxW) { w = maxW; h = (img.height / img.width) * w; }
      doc.image(img as never, M * MM, ly * MM, { width: w * MM, height: h * MM });
      ly += h + 3; hasLogo = true;
    } catch { /* logo ilegible: solo texto */ }
  }
  const comercial = S(emisor.nombreComercial).trim();
  const nombre = S(emisor.nombre);
  const nSize = hasLogo ? 10.5 : 14;
  const nLines = wrap(hasLogo ? nombre : (comercial || nombre), leftW, 'bold', nSize);
  lines(nLines, M, ly + 3.6, hasLogo ? 4.4 : 5.6, { f: 'bold', size: nSize, c: C.navy });
  ly += 3.6 + (nLines.length - 1) * (hasLogo ? 4.4 : 5.6);
  if (!hasLogo && comercial && comercial !== nombre) { text(nombre, M, ly + 4, { size: 8, c: C.muted }); ly += 4; }
  text(`NIT ${fmtNit(emisor.nit)}   ·   NRC ${fmtNrc(emisor.nrc)}`, M, ly + 4, { size: 7.4, c: C.muted });
  ly += 4;

  const bx = W - M - boxW;
  const titleLines = wrap((TIPO_LABEL[tipoDte] ?? 'Documento Tributario Electrónico').toUpperCase(), boxW - 8, 'bold', 12.5);
  const boxH = 7 + 4 + titleLines.length * 5 + 6;
  rrect(bx, y, boxW, boxH, 2, C.white, C.navy, 0.4);
  rrect(bx, y, boxW, 7, 2, C.navy);
  rect(bx, y + 4, boxW, 3, C.navy);
  label('Documento Tributario Electrónico', bx + boxW / 2, y + 4.6, { align: 'center', c: C.white, size: 6.2 });
  let ty = y + 7 + 5.6;
  for (const l of titleLines) { text(l, bx + boxW / 2, ty, { f: 'bold', size: 12.5, c: C.navy, align: 'center' }); ty += 5; }
  text(`Tipo DTE ${tipoDte}  ·  Versión JSON ${S(ident.version) || TIPO_VERSION[tipoDte] || ''}`, bx + boxW / 2, ty + 0.6, { size: 6.8, c: C.muted, align: 'center' });
  let ry = y + boxH + 2;
  const badge = (t: string, fg: RGB, bg: RGB, ln: RGB) => {
    rrect(bx, ry, boxW, 6, 1.4, bg, ln, 0.3);
    text(t, bx + boxW / 2, ry + 4, { f: 'bold', size: 6, c: fg, align: 'center' });
    ry += 7.5;
  };
  if (anulado) badge('DOCUMENTO ANULADO', C.danger, C.dangerBg, C.dangerLine);
  if (ambiente === '00') badge('AMBIENTE DE PRUEBAS · SIN VALIDEZ TRIBUTARIA', C.warn, C.warnBg, C.warnLine);
  else badge('AMBIENTE DE PRODUCCIÓN', C.ok, C.okBg, C.okLine);
  y = Math.max(ly, ry) + 3;

  /* ── Identificación + QR ── */
  const qrSize = 25, idPad = 4;
  const gridW = CW - qrSize - idPad * 3;
  const c1 = gridW * 0.36, c2 = gridW * 0.30, c3 = gridW - c1 - c2;
  const gx1 = M + idPad, gx2 = gx1 + c1, gx3 = gx2 + c2;
  const rowH = 8, idH = 4 * rowH + 4;
  rrect(M, y, CW, idH, 2, C.bg, C.line);
  const idField = (lbl: string, value: string, x: number, yy: number, w: number, o?: { mono?: boolean; strong?: boolean }) => {
    label(lbl, x, yy);
    const f: Font = o?.mono ? 'mono' : o?.strong ? 'bold' : 'normal';
    const size = o?.mono ? 7.6 : 7.8;
    text(wrap(value || '—', w - 2, f, size)[0] ?? '—', x, yy + 3.7, { f: o?.strong && o.mono ? 'mono' : f, size, c: o?.strong ? C.navy : C.ink });
  };
  const iy = y + 4.4;
  const fh = `${displayDate(fechaEmision(rec))}${rec.hor_emi ? '   ' + rec.hor_emi : ''}`;
  const tipoModelo = N(ident.tipoModelo) || 1, tipoOperacion = N(ident.tipoOperacion) || 1;
  const condicion = N(resumen.condicionOperacion) || 1;
  idField('Código de generación', rec.codigo_generacion, gx1, iy, c1 + c2, { mono: true, strong: true });
  idField('Fecha y hora de generación', fh, gx3, iy, c3);
  idField('Número de control', rec.numero_control, gx1, iy + rowH, c1 + c2, { mono: true });
  idField('Moneda', 'USD · Dólar estadounidense', gx3, iy + rowH, c3);
  idField('Sello de recepción', rec.sello_recibido ?? 'Pendiente de transmisión', gx1, iy + rowH * 2, c1 + c2, { mono: true });
  idField('Fecha de procesamiento MH', S(rec.fh_procesamiento) || '—', gx3, iy + rowH * 2, c3);
  idField('Modelo de facturación', tipoModelo === 2 ? 'Diferido' : 'Previo', gx1, iy + rowH * 3, c1);
  idField('Tipo de transmisión', tipoOperacion === 2 ? 'Contingencia' : 'Normal', gx2, iy + rowH * 3, c2);
  idField('Condición de la operación', CONDICION[condicion] ?? 'Contado', gx3, iy + rowH * 3, c3);
  const qx = W - M - idPad - qrSize, qy = y + 2.6;
  rrect(qx - 1.2, qy - 1.2, qrSize + 2.4, qrSize + 2.4, 1, C.white, C.line);
  doc.image(qrBuffer(qrDataUrl), qx * MM, qy * MM, { width: qrSize * MM, height: qrSize * MM });
  text('Verifique en el Ministerio de Hacienda', qx + qrSize / 2, qy + qrSize + 4, { size: 5.2, c: C.muted, align: 'center' });
  y += idH + 4;

  /* ── Emisor / receptor ── */
  type Fld = { k: string; v: string; full?: boolean; mono?: boolean };
  const emisorFields: Fld[] = [
    { k: 'NIT', v: fmtNit(emisor.nit), mono: true },
    { k: 'NRC', v: fmtNrc(emisor.nrc), mono: true },
    { k: 'Actividad económica', v: [S(emisor.codActividad), S(emisor.descActividad)].filter(Boolean).join(' · '), full: true },
    { k: 'Nombre comercial', v: comercial },
    { k: 'Teléfono', v: fmtTel(emisor.telefono) },
    { k: 'Correo electrónico', v: S(emisor.correo), full: true },
    { k: 'Dirección', v: dirTexto(emisor.direccion as Obj), full: true },
  ];
  const codEst = S(emisor.codEstableMH ?? emisor.codEstable), codPv = S(emisor.codPuntoVentaMH ?? emisor.codPuntoVenta);
  if (!esFse) {
    const te = S(emisor.tipoEstablecimiento);
    emisorFields.push(
      { k: 'Establecimiento', v: [te ? ESTABLECIMIENTO[te] ?? te : '', codEst].filter(Boolean).join(' · ') },
      { k: 'Punto de venta', v: codPv, mono: true },
    );
  } else if (codEst || codPv) {
    emisorFields.push({ k: 'Establecimiento', v: codEst, mono: true }, { k: 'Punto de venta', v: codPv, mono: true });
  }
  if (esFex) {
    emisorFields.push(
      { k: 'Tipo de exportación', v: ITEM_EXPOR[N(emisor.tipoItemExpor)] ?? '' },
      { k: 'Recinto fiscal / régimen', v: [S(emisor.recintoFiscal), S(emisor.regimen)].filter(Boolean).join(' · ') || 'No aplica' },
    );
  }

  let receptorNombre: string;
  let receptorFields: Fld[];
  if (!receptor) {
    receptorNombre = 'CONSUMIDOR FINAL';
    receptorFields = [{ k: 'Documento', v: 'No requerido' }, { k: 'Correo electrónico', v: '' }];
  } else {
    receptorNombre = S(receptor.nombre) || 'CONSUMIDOR FINAL';
    const td = S(receptor.tipoDocumento), nd = S(receptor.numDocumento);
    const docLabel = td ? (DOC_RECEPTOR[td] ?? 'Documento') : (nd ? 'DUI' : 'Documento');
    const docValue = td === '36' ? fmtNit(nd) : (!td || td === '13') ? fmtDui(nd) : nd;
    const actividad = [S(receptor.codActividad), S(receptor.descActividad)].filter(Boolean).join(' · ');
    const dirRec = receptor.direccion ? dirTexto(receptor.direccion as Obj) : [S(receptor.complemento), S(receptor.nombrePais)].filter(Boolean).join(', ');
    if (ivaSeparado) {
      receptorFields = [
        { k: 'NIT', v: fmtNit(receptor.nit ?? nd), mono: true },
        { k: 'NRC', v: fmtNrc(receptor.nrc), mono: true },
        { k: 'Actividad económica', v: actividad, full: true },
        { k: 'Nombre comercial', v: S(receptor.nombreComercial) },
        { k: 'Teléfono', v: fmtTel(receptor.telefono) },
        { k: 'Correo electrónico', v: S(receptor.correo), full: true },
        { k: 'Dirección', v: dirRec, full: true },
      ];
    } else if (esFex) {
      const tp = N(receptor.tipoPersona);
      receptorFields = [
        { k: docLabel, v: docValue, mono: true },
        { k: 'Tipo de persona', v: tp === 2 ? 'Jurídica' : tp === 1 ? 'Natural' : '' },
        { k: 'País', v: S(receptor.nombrePais) },
        { k: 'Nombre comercial', v: S(receptor.nombreComercial) },
        { k: 'Actividad económica', v: actividad, full: true },
        { k: 'Teléfono', v: S(receptor.telefono) },
        { k: 'Correo electrónico', v: S(receptor.correo) },
        { k: 'Dirección', v: dirRec, full: true },
      ];
    } else {
      receptorFields = [
        { k: 'Tipo de documento', v: nd || receptor.nit ? docLabel : '' },
        { k: 'N.º de documento', v: nd ? docValue : fmtNit(receptor.nit), mono: true },
        ...(esFse ? [] : [{ k: 'NRC', v: receptor.nrc ? fmtNrc(receptor.nrc) : 'No aplica', mono: !!receptor.nrc }]),
        { k: 'Actividad económica', v: actividad || (esFse ? '' : 'No aplica'), full: esFse },
        { k: 'Correo electrónico', v: S(receptor.correo) },
        { k: 'Teléfono', v: fmtTel(receptor.telefono) },
        { k: 'Dirección', v: dirRec, full: true },
      ];
    }
  }

  const cardGap = 4, cardW = (CW - cardGap) / 2, cardPad = 3.5;
  const innerW = cardW - cardPad * 2, colW = (innerW - 4) / 2;
  const layoutFields = (fields: Fld[]) => {
    const placed: Array<Fld & { x: number; dy: number; lines: string[] }> = [];
    let col = 0, dy = 0, rowMax = 0;
    for (const f of fields) {
      const w = f.full ? innerW : colW;
      if ((f.full || col === 2) && col > 0) { dy += rowMax; col = 0; rowMax = 0; }
      const ls = wrap(f.v || '—', w - 1, f.mono ? 'mono' : 'normal', 7.5);
      placed.push({ ...f, x: col === 0 ? 0 : colW + 4, dy, lines: ls });
      rowMax = Math.max(rowMax, 3.2 + ls.length * 3.2 + 1.2);
      if (f.full) { dy += rowMax; rowMax = 0; col = 0; } else col++;
    }
    return { placed, height: dy + rowMax };
  };
  const nameH = (n: string) => wrap(n, innerW, 'bold', 9.2).length * 4 + 1.5;
  const eLay = layoutFields(emisorFields), rLay = layoutFields(receptorFields);
  const cardH = 6 + 3.5 + Math.max(nameH(nombre) + eLay.height, nameH(receptorNombre) + rLay.height) + 1.5;
  const card = (x: number, titulo: string, sub: string, headBg: RGB, nom: string, lay: ReturnType<typeof layoutFields>) => {
    rrect(x, y, cardW, cardH, 2, C.white, C.line);
    rrect(x, y, cardW, 6, 2, headBg);
    rect(x, y + 3, cardW, 3, headBg);
    label(titulo, x + cardPad, y + 4.1, { c: C.white, size: 6.3 });
    label(sub, x + cardW - cardPad, y + 4.1, { c: C.white, size: 6.3, align: 'right' });
    let cy = y + 6 + 4.4;
    const nl = wrap(nom, innerW, 'bold', 9.2);
    lines(nl, x + cardPad, cy, 4, { f: 'bold', size: 9.2, c: C.navy });
    cy += nl.length * 4 - 4 + 1.5 + 2.6;
    for (const f of lay.placed) {
      const fx = x + cardPad + f.x, fy = cy + f.dy;
      label(f.k, fx, fy);
      lines(f.lines, fx, fy + 3.3, 3.2, { f: f.mono ? 'mono' : 'normal', size: 7.5, c: C.ink });
    }
  };
  card(M, 'Emisor', esFse ? 'Adquirente' : 'Contribuyente', C.navy, nombre, eLay);
  card(M + cardW + cardGap, esFse ? 'Sujeto excluido' : 'Receptor',
    esFse ? 'Proveedor' : esFex ? 'Cliente del exterior' : esFcf ? 'Consumidor final' : 'Contribuyente', C.blue, receptorNombre, rLay);
  y += cardH + 4;

  if (relacionados.length > 0) {
    label('Documentos relacionados', M, y + 2);
    const t = relacionados.map(d => `${TIPO_DOC_REL[S(d.tipoDocumento)] ?? S(d.tipoDocumento)} ${S(d.numeroDocumento)}${d.fechaEmision ? ' · ' + displayDate(S(d.fechaEmision)) : ''}`).join('     ');
    const ls = wrap(t, CW, 'normal', 7.5);
    lines(ls, M, y + 5.6, 3.3, { size: 7.5, c: C.ink });
    y += 5.6 + ls.length * 3.3 + 2;
  }

  /* ── Detalle ── */
  type Col = { key: string; label: string; w: number; align: 'left' | 'right' | 'center' };
  const cols: Col[] = [
    { key: 'n', label: 'N.º', w: 8, align: 'center' },
    { key: 'cant', label: 'Cant.', w: 12, align: 'right' },
    { key: 'uni', label: 'Unidad', w: 15, align: 'left' },
    { key: 'desc', label: 'Descripción', w: 0, align: 'left' },
    { key: 'precio', label: esFcf ? 'Precio unit. (IVA incl.)' : 'Precio unitario', w: 21, align: 'right' },
    { key: 'descu', label: 'Descuento', w: 17, align: 'right' },
    ...(esFse
      ? [{ key: 'gravada', label: 'Compra', w: 26, align: 'right' as const }]
      : esFex
        ? [{ key: 'nograv', label: 'Otros no gravados', w: 21, align: 'right' as const }, { key: 'gravada', label: 'Ventas gravadas', w: 23, align: 'right' as const }]
        : [
          { key: 'nosuj', label: 'Ventas no sujetas', w: 18, align: 'right' as const },
          { key: 'exenta', label: 'Ventas exentas', w: 18, align: 'right' as const },
          { key: 'gravada', label: 'Ventas gravadas', w: 22, align: 'right' as const },
        ]),
  ];
  cols.find(c => c.key === 'desc')!.w = CW - cols.reduce((s, c) => s + c.w, 0);
  const colX: Record<string, number> = {};
  { let cx = M; for (const c of cols) { colX[c.key] = cx; cx += c.w; } }
  const cellX = (c: Col) => { const x0 = colX[c.key] ?? M; return c.align === 'right' ? x0 + c.w - 1.6 : c.align === 'center' ? x0 + c.w / 2 : x0 + 1.6; };
  const descW = cols.find(c => c.key === 'desc')!.w - 3.2;
  const FOOTER_TOP = H - 17;
  const continuation = () => {
    accentBar();
    text((TIPO_LABEL[tipoDte] ?? '').toUpperCase(), M, y + 3, { f: 'bold', size: 8.5, c: C.navy });
    text(`${rec.numero_control}   ·   continuación`, W - M, y + 3, { size: 7.5, c: C.muted, align: 'right' });
    y += 7;
  };
  const drawHead = () => {
    const hh = 8.4;
    rrect(M, y, CW, hh, 1.6, C.navy);
    rect(M, y + hh - 2, CW, 2, C.navy);
    for (const c of cols) {
      const ls = wrap(c.label.toUpperCase(), c.w - 2.4, 'bold', 5.6);
      const startY = y + hh - 2.2 - (ls.length - 1) * 2.3;
      ls.forEach((l, i) => text(l, cellX(c), startY + i * 2.3, { f: 'bold', size: 5.6, c: C.white, align: c.align }));
    }
    y += hh;
  };
  drawHead();
  const lineH = 7.6 * 1.15 / MM;
  const rows = items.length > 0 ? items : [{ descripcion: 'Sin detalle disponible', cantidad: 1, precioUni: N(resumen.totalPagar), ventaGravada: N(resumen.totalPagar) }];
  rows.forEach((it, i) => {
    const desc = it.codigo ? `${S(it.codigo)} · ${S(it.descripcion)}` : S(it.descripcion);
    const ls = wrap(desc, descW, 'normal', 7.6);
    const rh = 5.6 + (ls.length - 1) * lineH;
    if (y + rh > FOOTER_TOP - 8) { doc.addPage({ size: 'LETTER', margin: 0 }); y = M; continuation(); drawHead(); }
    if (i % 2 === 1) rect(M, y, CW, rh, C.zebra);
    const ty2 = y + 3.8;
    const gravada = N(it.ventaGravada ?? it.compra);
    const val: Record<string, string> = {
      n: String(i + 1), cant: formatQty(N(it.cantidad)), uni: UNIDADES[N(it.uniMedida) || 59] ?? S(it.uniMedida),
      precio: money(N(it.precioUni)), descu: money(N(it.montoDescu)), nosuj: money(N(it.ventaNoSuj)),
      exenta: money(N(it.ventaExenta)), nograv: money(N(it.noGravado)), gravada: money(gravada),
    };
    for (const c of cols) {
      if (c.key === 'desc') { lines(ls, cellX(c), ty2, lineH, { size: 7.6, c: C.ink }); continue; }
      text(val[c.key] ?? '', cellX(c), ty2, { f: c.key === 'gravada' ? 'bold' : 'normal', size: 7.6, c: c.key === 'uni' ? C.muted : C.ink, align: c.align });
    }
    y += rh;
    hline(M, W - M, y, C.lineSoft);
  });
  const sumIt = (f: (it: Obj) => number) => items.reduce((s, it) => s + f(it), 0);
  const optN = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : Number(v));
  const sumas = {
    descu: sumIt(it => N(it.montoDescu)),
    nosuj: optN(resumen.totalNoSuj) ?? sumIt(it => N(it.ventaNoSuj)),
    exenta: optN(resumen.totalExenta) ?? sumIt(it => N(it.ventaExenta)),
    nograv: optN(resumen.totalNoGravado) ?? sumIt(it => N(it.noGravado)),
    gravada: optN(resumen.totalGravada ?? resumen.totalCompra) ?? sumIt(it => N(it.ventaGravada ?? it.compra)),
  };
  if (y + 7 > FOOTER_TOP - 4) { doc.addPage({ size: 'LETTER', margin: 0 }); y = M; continuation(); }
  rect(M, y, CW, 6.4, C.bg);
  hline(M, W - M, y, C.navy, 0.45);
  text('SUMAS', M + 1.6, y + 4.3, { f: 'bold', size: 7.6, c: C.ink });
  const sumasK = sumas as Record<string, number | undefined>;
  for (const c of cols) { const v = sumasK[c.key]; if (v !== undefined) text(money(v), cellX(c), y + 4.3, { f: 'bold', size: 7.6, c: C.ink, align: c.align }); }
  y += 6.4 + 4;

  /* ── Resumen ── */
  type Row = { k: string; v: number; kind?: 'sec' | 'minus' | 'plus' };
  const iva = ivaSeparado
    ? ((resumen.tributos ?? []) as Obj[]).filter(t => t.codigo === '20').reduce((s, t) => s + N(t.valor), 0)
    : N(resumen.totalIva);
  const descTotal = N(resumen.totalDescu ?? resumen.descu) || sumas.descu;
  const subTotalVentas = optN(resumen.subTotalVentas ?? resumen.totalCompra) ?? (sumas.nosuj + sumas.exenta + sumas.gravada);
  const subTotal = N(resumen.subTotal ?? subTotalVentas);
  const totalPagar = N(resumen.totalPagar ?? resumen.montoTotalOperacion ?? subTotal);
  const R: Row[] = [];
  if (esFse) {
    R.push({ k: 'Total de compras', v: subTotalVentas, kind: 'sec' }, { k: 'Descuentos', v: descTotal, kind: 'minus' },
      { k: 'Sub-total', v: subTotal, kind: 'sec' }, { k: 'IVA retenido 1 %', v: N(resumen.ivaRete1), kind: 'minus' },
      { k: 'Retención de renta', v: N(resumen.reteRenta), kind: 'minus' });
  } else if (esFex) {
    R.push({ k: 'Ventas gravadas (tasa 0 %)', v: sumas.gravada, kind: 'sec' }, { k: 'Descuentos', v: descTotal, kind: 'minus' },
      { k: 'Flete', v: N(resumen.flete), kind: 'plus' }, { k: 'Seguro', v: N(resumen.seguro), kind: 'plus' },
      { k: 'Monto total de la operación', v: N(resumen.montoTotalOperacion ?? subTotalVentas), kind: 'sec' },
      { k: 'Otros montos no gravados', v: N(resumen.totalNoGravado), kind: 'plus' });
  } else {
    R.push({ k: 'Sumatoria de ventas', v: subTotalVentas, kind: 'sec' }, { k: 'Descuentos', v: descTotal, kind: 'minus' },
      { k: 'Sub-total', v: subTotal, kind: 'sec' });
    if (ivaSeparado) R.push({ k: 'IVA 13 %', v: iva, kind: 'plus' });
    R.push({ k: 'Monto total de la operación', v: N(resumen.montoTotalOperacion ?? (ivaSeparado ? subTotal + iva : subTotal)), kind: 'sec' });
    if (ivaSeparado) R.push({ k: 'IVA percibido 1 %', v: N(resumen.ivaPerci1), kind: 'plus' });
    R.push({ k: 'IVA retenido 1 %', v: N(resumen.ivaRete1), kind: 'minus' }, { k: 'Retención de renta', v: N(resumen.reteRenta), kind: 'minus' },
      { k: 'Otros montos no afectos', v: N(resumen.totalNoGravado), kind: 'plus' });
  }
  const tw = 74, tx = W - M - tw, rH = 5;
  const noteH = esFcf ? 7 : 0;
  const totH = R.length * rH + 9.5 + noteH;
  const lw = CW - tw - 5;
  const halfW = (lw - 7 - 4) / 2;
  const pagos = ((resumen.pagos ?? []) as Obj[]).filter(p => p.codigo);
  const pagosTxt = pagos.map(p => {
    const plazo = S(p.plazo), periodo = S(p.periodo);
    return `${FORMA_PAGO[S(p.codigo)] ?? S(p.codigo)}: ${money(N(p.montoPago))}${p.referencia ? ` · Ref. ${S(p.referencia)}` : ''}${plazo && periodo ? ` · ${periodo} ${PLAZO[plazo] ?? ''}` : ''}`;
  }).join('\n') || '—';
  const letrasLines = wrap(S(resumen.totalLetras) || `${totalPagar.toFixed(2)} DÓLARES`, lw - 7, 'bold', 8);
  const pagoLines = wrap(pagosTxt, halfW, 'normal', 7.5);
  const obsLines = wrap(S(resumen.observaciones ?? extension?.observaciones) || 'Sin observaciones', lw - 7, 'normal', 7.5);
  const incoterms = [S(resumen.codIncoterms), S(resumen.descIncoterms)].filter(Boolean).join(' · ') || 'No aplica';
  const incoLines = esFex ? wrap(incoterms, halfW, 'normal', 7.5) : [];
  const box1H = 4 + 3 + letrasLines.length * 3.5 + 2;
  const condRowH = 3.3 + Math.max(1, pagoLines.length) * 3.25;
  const box2H = 3.4 + condRowH + (esFex ? 2 + 3.3 + incoLines.length * 3.25 : 0) + 2 + 3.3 + obsLines.length * 3.25 + 2.6;
  const fits = (h: number) => y + Math.max(totH, h) <= FOOTER_TOP - 2;
  const baseLeftH = box1H + 2.5 + box2H;
  const conFirmas = fits(baseLeftH + 2.5 + 15.5) || !fits(baseLeftH) || !!(extension?.nombRecibe || extension?.nombEntrega);
  const box3H = conFirmas ? 15.5 : 0;
  if (!fits(baseLeftH + (box3H ? 2.5 + box3H : 0))) { doc.addPage({ size: 'LETTER', margin: 0 }); y = M; continuation(); }

  let by = y;
  rrect(M, by, lw, box1H, 2, C.white, C.line);
  label('Valor en letras', M + 3.5, by + 4);
  lines(letrasLines, M + 3.5, by + 7.6, 3.5, { f: 'bold', size: 8, c: C.navy });
  by += box1H + 2.5;
  rrect(M, by, lw, box2H, 2, C.white, C.line);
  let iy2 = by + 3.8;
  label('Condición de la operación', M + 3.5, iy2);
  label('Forma(s) de pago', M + 3.5 + halfW + 4, iy2);
  text(CONDICION[condicion] ?? 'Contado', M + 3.5, iy2 + 3.3, { size: 7.5, c: C.ink });
  lines(pagoLines, M + 3.5 + halfW + 4, iy2 + 3.3, 3.25, { size: 7.5, c: C.ink });
  iy2 += condRowH + 2;
  if (esFex) {
    label('Incoterms', M + 3.5, iy2);
    lines(incoLines, M + 3.5, iy2 + 3.3, 3.25, { size: 7.5, c: C.ink });
    iy2 += 3.3 + incoLines.length * 3.25 + 2;
  }
  label('Observaciones', M + 3.5, iy2);
  lines(obsLines, M + 3.5, iy2 + 3.3, 3.25, { size: 7.5, c: C.ink });
  by += box2H + 2.5;
  if (box3H) {
    rrect(M, by, lw, box3H, 2, C.white, C.line);
    label('Extensión — entrega y recepción', M + 3.5, by + 4);
    const sw = (lw - 7 - 6) / 2;
    const firma = (x: number, nom: string, rol: string, docu: string) => {
      hline(x, x + sw, by + 9.4, C.ink, 0.25);
      if (nom) text(wrap(nom, sw, 'bold', 6.8)[0] ?? '', x, by + 12, { f: 'bold', size: 6.8, c: C.ink });
      text(`${rol}${docu ? ` · Doc. ${docu}` : ''}`, x, by + 14.3, { size: 6.2, c: C.muted });
    };
    firma(M + 3.5, S(extension?.nombEntrega), 'Responsable por parte del emisor', S(extension?.docuEntrega));
    firma(M + 3.5 + sw + 6, S(extension?.nombRecibe), esFse ? 'Sujeto excluido' : 'Recibido por', S(extension?.docuRecibe));
  }

  rrect(tx, y, tw, totH, 2, C.white, C.line);
  let ty3 = y;
  R.forEach((row, i) => {
    if (row.kind === 'sec') {
      if (i === 0) { rrect(tx + 0.15, ty3 + 0.15, tw - 0.3, rH, 1.8, C.bg); rect(tx + 0.15, ty3 + 2, tw - 0.3, rH - 1.85, C.bg); }
      else rect(tx + 0.15, ty3, tw - 0.3, rH, C.bg);
    }
    text(row.k, tx + 3.5, ty3 + 3.4, { f: row.kind === 'sec' ? 'bold' : 'normal', size: 7.5, c: row.kind === 'sec' ? C.ink : C.muted });
    const sign = row.kind === 'minus' ? '(-) ' : row.kind === 'plus' && i > 0 ? '(+) ' : '';
    text(`${sign}${money(row.v)}`, W - M - 3.5, ty3 + 3.4, { f: row.kind === 'sec' ? 'bold' : 'normal', size: 7.5, c: C.ink, align: 'right' });
    ty3 += rH;
    hline(tx, W - M, ty3, C.lineSoft);
  });
  const gH = 9.5;
  if (noteH) rect(tx, ty3, tw, gH, C.navy);
  else { rrect(tx, ty3, tw, gH, 2, C.navy); rect(tx, ty3, tw, 2, C.navy); }
  text('TOTAL A PAGAR', tx + 3.5, ty3 + 6.1, { f: 'bold', size: 8, c: C.white, cs: 0.55 });
  text(money(totalPagar), W - M - 3.5, ty3 + 6.6, { f: 'bold', size: 12.5, c: C.white, align: 'right' });
  ty3 += gH;
  if (noteH) {
    rrect(tx, ty3, tw, noteH, 2, C.blueSoft); rect(tx, ty3, tw, 2, C.blueSoft);
    text('Precios con IVA incluido. IVA 13 % contenido en', tx + 3.5, ty3 + 3, { size: 6.3, c: C.muted });
    text(`las ventas gravadas: ${money(iva)}`, tx + 3.5, ty3 + 5.6, { size: 6.3, c: C.muted });
  }

  /* ── Marca de agua y pie en todas las páginas ── */
  const range = doc.bufferedPageRange();
  const pages = range.count;
  for (let p = 0; p < pages; p++) {
    doc.switchToPage(range.start + p);
    if (anulado || ambiente === '00') {
      const [t, c, op, size] = anulado ? ['ANULADO', C.danger, 0.1, 84] as const : ['SIN VALIDEZ TRIBUTARIA', C.warn, 0.06, 44] as const;
      doc.save();
      doc.rotate(-32, { origin: [W / 2 * MM, (H / 2 + 20) * MM] });
      setFont('bold', size);
      const tw2 = doc.widthOfString(t);
      doc.fillOpacity(op);
      fillC(c);
      doc.text(t, W / 2 * MM - tw2 / 2, (H / 2 + 20) * MM - 0.718 * size, { lineBreak: false });
      doc.restore();
      doc.fillOpacity(1);
    }
    hline(M, W - M, H - 15, C.line, 0.25);
    text(`Representación gráfica de un Documento Tributario Electrónico (${TIPO_LABEL[tipoDte] ?? ''}) emitido conforme a la normativa del Ministerio de Hacienda`, M, H - 11.4, { size: 6.2, c: C.muted });
    text('de El Salvador. Verifique su validez escaneando el código QR o en admin.factura.gob.sv/consultaPublica con el código de generación.', M, H - 8.6, { size: 6.2, c: C.muted });
    text(`Página ${p + 1} de ${pages}`, W - M, H - 11.4, { size: 6.2, c: C.muted, align: 'right' });
    text(rec.numero_control, W - M, H - 8.6, { f: 'mono', size: 6.2, c: C.muted, align: 'right' });
  }

  doc.end();
  await new Promise<void>((resolve, reject) => { stream.on('finish', () => resolve()); stream.on('error', reject); });
}

function qrBuffer(dataUrl: string): Buffer {
  const idx = dataUrl.indexOf(',');
  return Buffer.from(idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl, 'base64');
}

/** Solo PNG/JPEG en data URL (pdfkit no dibuja SVG/WebP). */
function logoBuffer(logo?: string | null): Buffer | null {
  if (!logo) return null;
  const m = /^data:image\/(png|jpe?g);base64,(.+)$/i.exec(logo.trim());
  if (!m) return null;
  try { return Buffer.from(m[2] ?? '', 'base64'); } catch { return null; }
}
