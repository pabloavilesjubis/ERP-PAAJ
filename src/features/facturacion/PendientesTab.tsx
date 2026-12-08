import { useMemo, useState } from 'react';
import { Icon } from '@/components/icons/Icon';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { api } from '@/lib/api/client';
import { fmt } from '@/lib/utils/format';
import { esPrefactura } from '@/lib/utils/vigentes';
import { downloadPrefacturaPdf, emisorToPdf, type EmisorCompany } from '@/lib/dte/prefactura';
import { useDataStore } from '@/stores/data.store';
import type { PrefacturaSnapshot } from '@/types/domain';
import type { PrefacturaContext } from './PosTab';

interface PendientesTabProps {
  /** Cargar una prefactura en el POS para emitirla de verdad como FCF/CCF. */
  onPromover: (ctx: Omit<PrefacturaContext, 'onCompleted'>) => void;
}

export function PendientesTab({ onPromover }: PendientesTabProps) {
  const ventas = useDataStore(s => s.data.ventasConsumidor);
  const contribuyentes = useDataStore(s => s.data.contribuyentes);
  const setCollection = useDataStore(s => s.set);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pendientes = useMemo(
    () => ventas
      .filter(esPrefactura)
      .map(v => ({ v, snap: v.metadata!.prefactura as PrefacturaSnapshot }))
      .sort((a, b) => (b.snap.createdAt ?? '').localeCompare(a.snap.createdAt ?? '')),
    [ventas],
  );

  const nombreCliente = (clienteId: string | null) =>
    (clienteId && contribuyentes.find(c => c.id === clienteId)?.nombre) || 'Consumidor final';

  async function descargarPdf(id: string, snap: PrefacturaSnapshot) {
    setError(null);
    setBusy(id);
    try {
      const cli = snap.clienteId ? contribuyentes.find(c => c.id === snap.clienteId) ?? null : null;
      const company = await api.get<{ emisor: EmisorCompany | null }>('/v2/company');
      await downloadPrefacturaPdf({
        tipo: cli?.nrc?.trim() ? 'ccf' : 'fcf',
        snapshot: snap,
        cliente: cli,
        emisor: emisorToPdf(company.emisor),
        fecha: new Date().toISOString().slice(0, 10),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo generar el PDF');
    } finally {
      setBusy(null);
    }
  }

  async function eliminar(id: string) {
    if (!window.confirm?.('¿Eliminar esta prefactura? No se puede deshacer.')) return;
    await setCollection('ventasConsumidor', ventas.filter(v => v.id !== id));
  }

  if (pendientes.length === 0) {
    return (
      <div className="table-wrap">
        <EmptyState
          title="Sin prefacturas pendientes"
          description="En Punto de venta elige «Prefactura» para guardar un borrador sin emitirlo ante Hacienda; aparecerá aquí para emitirlo luego."
        />
      </div>
    );
  }

  return (
    <div>
      <div className="banner banner-info" style={{ fontSize: 'var(--text-xs)', marginBottom: 'var(--s-4)' }}>
        Documentos internos sin sello del MH. Descarga el PDF (sin validez fiscal) o emítelos como FCF/CCF; al emitir con éxito, el borrador se elimina solo.
      </div>
      {error && <div className="banner banner-danger" style={{ fontSize: 'var(--text-xs)', marginBottom: 'var(--s-4)' }}>{error}</div>}
      <div className="table-wrap">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th style={{ width: 100 }}>Fecha</th>
                <th>Cliente</th>
                <th>Detalle</th>
                <th className="num" style={{ width: 110 }}>Total ref.</th>
                <th style={{ width: 320 }} />
              </tr>
            </thead>
            <tbody>
              {pendientes.map(({ v, snap }) => (
                <tr key={v.id}>
                  <td className="muted" style={{ fontSize: 'var(--text-xs)' }}>{v.fecha}</td>
                  <td>{nombreCliente(snap.clienteId)}</td>
                  <td style={{ fontSize: 'var(--text-xs)', color: 'var(--fg-3)' }}>
                    {v.descripcion.replace(/^PREFACTURA:\s*/, '')}
                  </td>
                  <td className="num"><strong>{fmt(v.monto)}</strong></td>
                  <td>
                    <div style={{ display: 'flex', gap: 'var(--s-1)', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                      <Button size="sm" variant="secondary" disabled={busy === v.id}
                        leading={<Icon name="download" size={13} />}
                        onClick={() => descargarPdf(v.id, snap)}>
                        PDF
                      </Button>
                      <Button size="sm" variant="secondary"
                        onClick={() => onPromover({ prefacturaId: v.id, snapshot: snap, tipo: 'fcf' })}>
                        Emitir FCF
                      </Button>
                      <Button size="sm"
                        onClick={() => onPromover({ prefacturaId: v.id, snapshot: snap, tipo: 'ccf' })}>
                        Emitir CCF
                      </Button>
                      <button className="btn-icon" style={{ color: 'var(--danger-text)' }}
                        onClick={() => eliminar(v.id)} aria-label="Eliminar"><Icon name="trash" size={14} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
