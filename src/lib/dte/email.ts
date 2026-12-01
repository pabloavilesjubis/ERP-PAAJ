import { api } from '@/lib/api/client';
import { buildDtePdf, type PdfData } from './pdf';

/**
 * Envía el DTE por correo con la cuenta de la empresa. El PDF adjunto es el
 * mismo que descarga el ERP (formato aprobado, con el logo): se genera aquí y
 * viaja con el pedido; el servidor solo lo adjunta junto al JSON firmado.
 *
 * `auto`: envío automático tras emitir; el servidor lo omite si la empresa lo
 * tiene apagado o el cliente no tiene correo (devuelve `skipped`).
 */
export async function enviarDtePorCorreo(data: PdfData, opts: { to?: string | null; cc?: string | null; auto?: boolean } = {}): Promise<{ to: string[]; skipped?: string }> {
  const doc = await buildDtePdf(data);
  const pdf_base64 = (doc.output('datauristring') as string).split(',')[1] ?? '';
  return api.post<{ to: string[]; skipped?: string }>(`/v2/dte/${encodeURIComponent(data.codigoGeneracion)}/email`, {
    to: opts.to?.trim() || null, cc: opts.cc?.trim() || null, pdf_base64, auto: !!opts.auto,
  });
}
