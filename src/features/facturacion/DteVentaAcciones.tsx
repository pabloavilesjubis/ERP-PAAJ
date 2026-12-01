import { useState } from 'react';
import { Icon } from '@/components/icons/Icon';
import { Badge } from '@/components/ui/Badge';
import { RowActions } from '@/components/ui/RowActions';
import { num } from '@/lib/utils/format';
import { useDataStore } from '@/stores/data.store';
import { downloadJsonFile, dteJsonDocument } from '@/lib/dte/jws';
import { downloadDtePdf, downloadDteTicket, extractPdfData } from '@/lib/dte/pdf';
import type { Compra, VentaConsumidor, VentaContribuyente } from '@/types/domain';
import { enviarDtePorCorreo } from '@/lib/dte/email';
import { usesTenantDteApi } from '@/lib/dte/tenant-routing';
import { AnularModal, type DteEmitido } from './DtesEmitidosTab';

/** ¿La venta tiene un DTE emitido? Entonces no se borra nunca: se invalida ante el MH. */
export function ventaTieneDte(v: { metadata?: { codigoGeneracion?: string; selloRecibido?: string; numeroDocumento?: string; claseDocumento?: string } }): boolean {
  const m = v.metadata;
  return !!(m?.codigoGeneracion || m?.selloRecibido || (m?.claseDocumento === '4' && m?.numeroDocumento));
}

function aDte(coleccion: 'ventasConsumidor' | 'ventasContribuyente', v: VentaConsumidor | VentaContribuyente): DteEmitido {
  if (coleccion === 'ventasConsumidor') {
    const vc = v as VentaConsumidor;
    const m = (vc.metadata ?? {}) as Record<string, string | undefined> & { anulado?: boolean };
    return {
      ventaId: vc.id, origenColeccion: 'ventasConsumidor', tipo: 'fcf', fecha: vc.fecha,
      cliente: m.cliente ?? 'Consumidor anónimo', total: num(vc.monto),
      codigoGeneracion: m.codigoGeneracion ?? m.numeroDocumento ?? '', numeroControl: m.numeroControl ?? '',
      selloRecibido: m.selloRecibido ?? null, anulado: !!m.anulado, documentoJws: m.documentoJws,
      montoIva: num(m.iva ?? 0), nit: m.nit,
    };
  }
  const vt = v as VentaContribuyente;
  const m = (vt.metadata ?? {}) as Record<string, string | undefined> & { anulado?: boolean };
  const gravado = num(vt.gravado);
  const iva = +(gravado * 0.13).toFixed(2);
  return {
    ventaId: vt.id, origenColeccion: 'ventasContribuyente', tipo: 'ccf', fecha: vt.fecha, cliente: vt.cliente,
    total: gravado + iva + num(vt.exento), codigoGeneracion: m.numeroDocumento ?? m.codigoGeneracion ?? '',
    numeroControl: m.numeroControl ?? '', selloRecibido: m.selloRecibido ?? null, anulado: !!m.anulado,
    documentoJws: m.documentoJws, montoIva: iva, nit: m.nit, receptorTipoDocumento: '36',
  };
}

/**
 * Acciones de una venta en Ventas consumidor / contribuyente. Con DTE: PDF,
 * ticket, JSON e «Invalidar» (anulación ante el MH que queda registrada en la
 * venta); nunca se borra. Sin DTE (registro manual o importado): editar y eliminar.
 */
export function DteVentaAcciones({ coleccion, venta, onEdit, onDelete }: {
  coleccion: 'ventasConsumidor' | 'ventasContribuyente';
  venta: VentaConsumidor | VentaContribuyente;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const patch = useDataStore(s => s.patch);
  const [anulando, setAnulando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  if (!ventaTieneDte(venta)) return <RowActions onEdit={onEdit} onDelete={onDelete} />;

  const dte = aDte(coleccion, venta);
  const m = (venta.metadata ?? {}) as { motivoAnulacion?: string; fechaAnulacion?: string; codigoEventoAnulacion?: string };
  const pdfData = () => extractPdfData({
    tipo: dte.tipo, codigoGeneracion: dte.codigoGeneracion, numeroControl: dte.numeroControl, selloRecibido: dte.selloRecibido,
    fecha: dte.fecha, cliente: dte.cliente, total: dte.total, documentoJws: dte.documentoJws, anulado: dte.anulado,
  });
  const run = (fn: () => Promise<void> | void) => async () => {
    setError(null);
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo generar el archivo'); }
  };
  const json = () => downloadJsonFile(`${dte.tipo.toUpperCase()}_${dte.codigoGeneracion}.json`,
    (dte.documentoJws && dteJsonDocument(dte.documentoJws, dte.selloRecibido)) || {
      codigoGeneracion: dte.codigoGeneracion, numeroControl: dte.numeroControl, selloRecibido: dte.selloRecibido,
      tipo: dte.tipo, cliente: dte.cliente, total: dte.total, anulado: dte.anulado,
      nota: 'El documento firmado no está guardado en el sistema; consúltalo en el MH con el código de generación',
    });

  // Reenvío por correo (empresas que emiten con su propia cuenta; usa la configuración de Mi empresa)
  const correo = async () => {
    const m = venta.metadata as { correo?: string; receptorCorreo?: string } | undefined;
    const to = window.prompt?.('¿A qué correo enviar el DTE? (vacío = el del cliente en el documento)', m?.correo ?? m?.receptorCorreo ?? '');
    if (to === null || to === undefined) return;
    setAviso(null);
    const r = await enviarDtePorCorreo(pdfData(), { to });
    setAviso(`Enviado a ${r.to.join(', ')}`);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
      <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'nowrap', justifyContent: 'flex-end' }}>
        <button className="btn-icon" onClick={run(() => downloadDtePdf(pdfData()))} aria-label="PDF" title="PDF del DTE"><Icon name="download" size={14} /></button>
        <button className="btn btn-secondary btn-sm" onClick={run(() => downloadDteTicket(pdfData()))} title="Ticket 80 mm">Ticket</button>
        <button className="btn btn-secondary btn-sm" onClick={run(json)} title="JSON del DTE">JSON</button>
        {usesTenantDteApi() && <button className="btn btn-secondary btn-sm" onClick={run(correo)} title="Enviar el PDF y el JSON por correo">Correo</button>}
        <button className="btn-icon" onClick={onEdit} aria-label="Editar"><Icon name="edit" size={14} /></button>
        {dte.anulado
          ? <span title={[m.motivoAnulacion, m.fechaAnulacion ? `el ${m.fechaAnulacion.slice(0, 10)}` : '', m.codigoEventoAnulacion ? `evento ${m.codigoEventoAnulacion}` : ''].filter(Boolean).join(' · ')}>
              <Badge tone="warning">Invalidada</Badge>
            </span>
          : <button className="btn btn-danger btn-sm" onClick={() => setAnulando(true)} title="Invalidar ante el Ministerio de Hacienda">Invalidar…</button>}
      </div>
      {error && <span style={{ color: 'var(--danger-text)', fontSize: 'var(--text-xs)' }}>{error}</span>}
      {aviso && <span style={{ color: 'var(--success-text)', fontSize: 'var(--text-xs)' }}>{aviso}</span>}
      {anulando && (
        <AnularModal
          dte={dte}
          onClose={() => setAnulando(false)}
          onAnulado={async (r) => {
            const meta = {
              anulado: true, codigoEventoAnulacion: r.codigoGeneracionEvento, selloEventoAnulacion: r.selloEvento ?? undefined,
              fechaAnulacion: new Date().toISOString(), motivoAnulacion: r.motivo,
            };
            await patch(prev => coleccion === 'ventasConsumidor'
              ? { ...prev, ventasConsumidor: prev.ventasConsumidor.map(v => v.id === venta.id ? { ...v, metadata: { ...v.metadata, ...meta } } : v) }
              : { ...prev, ventasContribuyente: prev.ventasContribuyente.map(v => v.id === venta.id ? { ...v, metadata: { ...v.metadata, ...meta } } : v) });
            setAnulando(false);
          }}
        />
      )}
    </div>
  );
}

/** ¿La compra es una FSE (sujeto excluido) que emitimos nosotros ante el MH? */
export function compraEsFseEmitida(c: Compra): boolean {
  const m = c.metadata;
  return m?.tipoDocumento === '14' && !!m?.documentoJws && !!(m?.selloRecibido || m?.numeroDocumento);
}

/**
 * «Invalidar…» de una factura de sujeto excluido (FSE, tipo 14) desde Compras, donde
 * queda registrada. La invalidación queda en la compra, que deja de sumar.
 */
export function FseInvalidar({ compra }: { compra: Compra }) {
  const patch = useDataStore(s => s.patch);
  const [anulando, setAnulando] = useState(false);
  const m = (compra.metadata ?? {}) as Record<string, string | undefined> & { anulado?: boolean };
  if (m.anulado) {
    return (
      <span title={[m.motivoAnulacion, m.fechaAnulacion ? `el ${m.fechaAnulacion.slice(0, 10)}` : '', m.codigoEventoAnulacion ? `evento ${m.codigoEventoAnulacion}` : ''].filter(Boolean).join(' · ')}>
        <Badge tone="warning">Invalidada</Badge>
      </span>
    );
  }
  const dte: DteEmitido = {
    ventaId: compra.id, origenColeccion: 'compras', tipo: 'fse', fecha: compra.fecha, cliente: compra.proveedor,
    total: num(compra.monto), codigoGeneracion: m.numeroDocumento ?? '', numeroControl: m.numeroControl ?? '',
    selloRecibido: m.selloRecibido ?? null, anulado: false, documentoJws: m.documentoJws, montoIva: 0, nit: m.nit, dui: m.dui,
  };
  return (
    <>
      <button className="btn btn-danger btn-sm" onClick={() => setAnulando(true)} title="Invalidar la factura de sujeto excluido ante el Ministerio de Hacienda">Invalidar…</button>
      {anulando && (
        <AnularModal
          dte={dte}
          onClose={() => setAnulando(false)}
          onAnulado={async (r) => {
            const meta = {
              anulado: true, codigoEventoAnulacion: r.codigoGeneracionEvento, selloEventoAnulacion: r.selloEvento ?? undefined,
              fechaAnulacion: new Date().toISOString(), motivoAnulacion: r.motivo,
            };
            await patch(prev => ({ ...prev, compras: prev.compras.map(c => c.id === compra.id ? { ...c, metadata: { ...c.metadata, ...meta } } : c) }));
            setAnulando(false);
          }}
        />
      )}
    </>
  );
}
