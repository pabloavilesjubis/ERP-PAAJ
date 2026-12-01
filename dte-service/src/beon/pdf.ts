import { createWriteStream } from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import type { DteRecord } from './storage.js';
import { renderCarta } from './pdf-carta.js';
import { query } from '../db/client.js';

/**
 * Genera representaciones imprimibles del DTE para entregar al receptor:
 *   - PDF carta: la "representación gráfica" con el logo del emisor (pdf-carta.ts,
 *     mismo formato que el PDF que se descarga desde el ERP)
 *   - Ticket 80mm (PDF estrecho): para POS térmico
 *
 * El JSON canónico del MH no se genera aquí — se vuelca tal cual desde la
 * respuesta de MH (storage.json_path apunta a un archivo escrito directamente).
 *
 * El PDF NO incluye la firma JWS — solo los datos legibles + QR de consulta
 * pública. El JWS se sirve aparte como JSON con el documento firmado.
 */

interface PdfBuildArgs {
  rec: DteRecord;
  outDir: string;
  /** Tenant emisor: de su brand_config sale el logo del PDF. Si falta se usa rec.tenant_id. */
  tenantId?: number | string | null;
}

/** Logo del tenant (brand_config.logo_url, data URL PNG/JPEG). Nunca falla: sin logo el PDF sale con el nombre. */
export async function tenantLogo(tenantId: number | string | null | undefined): Promise<string | null> {
  if (tenantId === null || tenantId === undefined || tenantId === '') return null;
  try {
    const r = await query<{ logo: string | null }>("SELECT brand_config->>'logo_url' AS logo FROM tenants WHERE id = $1", [Number(tenantId)]);
    return r.rows[0]?.logo ?? null;
  } catch {
    return null;
  }
}

export async function buildDteFiles(args: PdfBuildArgs): Promise<{ pdfPath: string; jsonPath: string; ticketPath: string }> {
  const { rec, outDir } = args;
  const safeId = rec.erp_invoice_id.replace(/[^a-zA-Z0-9._-]/g, '_');
  const pdfPath = path.join(outDir, `${safeId}.pdf`);
  const jsonPath = path.join(outDir, `${safeId}.json`);
  const ticketPath = path.join(outDir, `${safeId}-ticket.pdf`);

  // JSON oficial — el firmado se sube embebido junto al DTE en sí
  const json = {
    documento: rec.documento_jws,
    dte: rec.dte_json,
    mh: rec.mh_raw,
    selloRecibido: rec.sello_recibido,
    codigoGeneracion: rec.codigo_generacion,
    numeroControl: rec.numero_control,
  };
  await writeFileAsync(jsonPath, JSON.stringify(json, null, 2));

  const qrUrl = buildQrUrl(rec);
  const qrDataUrl = await QRCode.toDataURL(qrUrl, { width: 300, margin: 0 });

  const logo = await tenantLogo(args.tenantId ?? rec.tenant_id);
  await renderCarta(pdfPath, rec, qrDataUrl, { logo });
  await renderTicket80(ticketPath, rec, qrDataUrl);

  return { pdfPath, jsonPath, ticketPath };
}

/**
 * Fecha de emisión del DTE como YYYY-MM-DD. La firmada en el documento manda; la
 * columna fec_emi puede llegar de Postgres como Date (y su texto no sirve en el QR).
 */
export function fechaEmision(rec: DteRecord): string {
  const firmada = (rec.dte_json as { identificacion?: { fecEmi?: string } } | null)?.identificacion?.fecEmi;
  if (firmada && /^\d{4}-\d{2}-\d{2}$/.test(firmada)) return firmada;
  const f = rec.fec_emi as unknown;
  if (f instanceof Date) return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}`;
  return String(f ?? '').slice(0, 10);
}

export function buildQrUrl(rec: DteRecord): string {
  return `https://admin.factura.gob.sv/consultaPublica?ambiente=${rec.ambiente}&codGen=${rec.codigo_generacion}&fechaEmi=${fechaEmision(rec)}`;
}

const TIPO_DTE_LABEL: Record<string, string> = {
  '01': 'FACTURA DE CONSUMIDOR FINAL',
  '03': 'COMPROBANTE DE CRÉDITO FISCAL',
  '05': 'NOTA DE CRÉDITO',
  '11': 'FACTURA DE EXPORTACIÓN',
  '14': 'FACTURA DE SUJETO EXCLUIDO',
};

interface MinimalDte {
  emisor?: Record<string, unknown>;
  receptor?: Record<string, unknown> | null;
  sujetoExcluido?: Record<string, unknown> | null;
  cuerpoDocumento?: Array<Record<string, unknown>>;
  resumen?: Record<string, unknown>;
}

async function renderTicket80(target: string, rec: DteRecord, qrDataUrl: string): Promise<void> {
  // 80mm = ~226pt. Altura dinámica difícil con pdfkit — usamos página fija
  // de 600pt de alto y truncamos si excede; suficiente para 95% de tickets.
  const doc = new PDFDocument({ size: [226, 600], margin: 8 });
  const stream = createWriteStream(target);
  doc.pipe(stream);

  const dte = rec.dte_json as unknown as MinimalDte;
  const emisor = (dte.emisor ?? {}) as Record<string, string | undefined>;
  const items = dte.cuerpoDocumento ?? [];
  const resumen = (dte.resumen ?? {}) as Record<string, number | string | undefined>;

  const center = (s: string, size = 8, bold = false): void => {
    doc.fontSize(size).font(bold ? 'Helvetica-Bold' : 'Helvetica').text(s, { align: 'center' });
  };

  center(emisor.nombre ?? '', 9, true);
  if (emisor.nombreComercial) center(String(emisor.nombreComercial), 8);
  center(`NIT ${emisor.nit ?? ''}  NRC ${emisor.nrc ?? ''}`, 7);
  doc.moveDown(0.3);
  center(TIPO_DTE_LABEL[rec.tipo_dte] ?? '', 8, true);
  center(rec.ambiente === '01' ? 'PRODUCCIÓN' : 'PRUEBA', 7);
  doc.moveDown(0.3);
  doc.fontSize(7).font('Helvetica');
  doc.text(`No. Control: ${rec.numero_control}`);
  doc.text(`Cód. Gen: ${rec.codigo_generacion}`);
  doc.text(`Sello: ${(rec.sello_recibido ?? '').slice(0, 20)}...`);
  doc.text(`${fechaEmision(rec)} ${rec.hor_emi}`);
  doc.moveDown(0.3);

  doc.text('-'.repeat(40));
  for (const it of items) {
    doc.text(`${it.cantidad}x ${String(it.descripcion ?? '').slice(0, 28)}`);
    const total = Number(it.ventaGravada ?? 0);
    doc.text(`   $ ${total.toFixed(2)}`, { align: 'right' });
  }
  doc.text('-'.repeat(40));

  const line = (label: string, value: unknown): void => {
    const v = Number(value ?? 0);
    doc.text(`${label}   $ ${v.toFixed(2)}`, { align: 'right' });
  };
  line('Subtotal:', resumen.subTotal ?? resumen.subTotalVentas);
  if (resumen.totalIva) line('IVA 13%:', resumen.totalIva);
  line('TOTAL:', resumen.montoTotalOperacion ?? resumen.totalPagar ?? resumen.subTotal);

  doc.moveDown(0.4);
  doc.image(qrBufferFromDataUrl(qrDataUrl), 63, doc.y, { width: 100, height: 100 });
  doc.moveDown(7);
  center('Verifique en admin.factura.gob.sv', 6);

  if (rec.estado === 'ANULADO') {
    center('*** ANULADO ***', 10, true);
  }

  doc.end();
  await streamFinished(stream);
}

function streamFinished(stream: NodeJS.WritableStream): Promise<void> {
  return new Promise((resolve, reject) => {
    stream.on('finish', () => resolve());
    stream.on('error', reject);
  });
}

async function writeFileAsync(target: string, data: string): Promise<void> {
  const { writeFile } = await import('node:fs/promises');
  await writeFile(target, data, 'utf-8');
}

function qrBufferFromDataUrl(dataUrl: string): Buffer {
  const idx = dataUrl.indexOf(',');
  const b64 = idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
  return Buffer.from(b64, 'base64');
}
