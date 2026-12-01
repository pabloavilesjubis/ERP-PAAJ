/**
 * PDF y JSON de una compra en el servidor (/v2/compras/:id/adjuntos/:kind), por
 * empresa. Los usan la tabla de Compras (CompraArchivos) y el formulario.
 */
import { env } from '@/config/env';
import { getAdapter } from '@/lib/data';
import type { ApiAdapter } from '@/lib/data/api-adapter';
import { dteAuthHeaders } from '@/lib/dte/tenant-routing';
import { fileToBase64 } from '@/features/empresa/EmisorFields';

export type AdjuntoKind = 'pdf' | 'json';

/** Id en el servidor de una compra del store (null si aún no se guardó o no es el modo API). */
export function compraServerId(localId: string): number | null {
  const adapter = getAdapter();
  return adapter.kind === 'api' ? (adapter as ApiAdapter).serverIdOf('compra', localId) : null;
}

export const adjuntoUrl = (serverId: number, kind: AdjuntoKind) =>
  `${env.dteServiceUrl.replace(/\/$/, '')}/v2/compras/${serverId}/adjuntos/${kind}`;

/** Sube (o reemplaza) el PDF o JSON de una compra ya guardada. */
export async function subirAdjuntoCompra(localId: string, kind: AdjuntoKind, file: File): Promise<{ filename: string; size: number }> {
  const serverId = compraServerId(localId);
  if (!serverId) throw new Error('La compra aún no está guardada en el servidor');
  const res = await fetch(adjuntoUrl(serverId, kind), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...dteAuthHeaders() },
    body: JSON.stringify({ filename: file.name, content_base64: await fileToBase64(file) }),
  });
  const body = await res.json().catch(() => null) as { message?: string; filename?: string; size?: number } | null;
  if (!res.ok) throw new Error(body?.message ?? `HTTP ${res.status}`);
  return { filename: body?.filename ?? file.name, size: body?.size ?? file.size };
}

/** Abre el PDF de una compra en otra pestaña (la pestaña se abre antes del fetch para que no la bloqueen). */
export async function abrirPdfCompra(localId: string): Promise<void> {
  const serverId = compraServerId(localId);
  if (!serverId) throw new Error('La compra aún no está guardada en el servidor');
  const tab = window.open('', '_blank');
  try {
    const res = await fetch(adjuntoUrl(serverId, 'pdf'), { headers: dteAuthHeaders() });
    if (!res.ok) throw new Error(res.status === 404 ? 'El archivo ya no está en el servidor' : `HTTP ${res.status}`);
    const href = URL.createObjectURL(await res.blob());
    if (tab) tab.location.href = href; else window.open(href, '_blank');
    setTimeout(() => URL.revokeObjectURL(href), 60_000);
  } catch (e) {
    tab?.close();
    throw e;
  }
}
