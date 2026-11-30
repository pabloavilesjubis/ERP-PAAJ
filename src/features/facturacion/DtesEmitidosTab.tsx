import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { Icon } from '@/components/icons/Icon';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { Field, Input, Select } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { SyncDtesButton } from '@/components/dte/SyncDtesButton';
import { displayDate, fmt, num } from '@/lib/utils/format';
import { useDataStore } from '@/stores/data.store';
import { annulDte, DteServiceError } from '@/lib/dte/client';
import { downloadJsonFile, dteFromJws, dteJsonDocument } from '@/lib/dte/jws';
import { downloadDtePdf, downloadDteTicket, extractPdfData } from '@/lib/dte/pdf';
import type { VentaConsumidor, VentaContribuyente } from '@/types/domain';

type TipoDte = 'fcf' | 'ccf' | 'fse';
type FilterTipo = 'todos' | TipoDte;
type FilterEstado = 'todos' | 'procesado' | 'anulado';

/** Vista unificada de DTEs emitidos: FCF y CCF (ventas) y FSE (compras al sujeto excluido). */
export interface DteEmitido {
  ventaId: string;
  origenColeccion: 'ventasConsumidor' | 'ventasContribuyente' | 'compras';
  tipo: TipoDte;
  fecha: string;
  cliente: string;
  total: number;
  codigoGeneracion: string;
  numeroControl: string;
  selloRecibido: string | null;
  anulado: boolean;
  documentoJws?: string;
  /** Datos extra que necesita la anulación. */
  montoIva: number;
  nit?: string;
  dui?: string;
  receptorTipoDocumento?: string;
}

interface DtesEmitidosTabProps {
  onCrearNc?: (ccf: DteEmitido) => void;
}

export function DtesEmitidosTab({ onCrearNc }: DtesEmitidosTabProps) {
  const ventasConsumidor = useDataStore(s => s.data.ventasConsumidor);
  const ventasContribuyente = useDataStore(s => s.data.ventasContribuyente);
  const compras = useDataStore(s => s.data.compras);
  const patch = useDataStore(s => s.patch);

  const [filterTipo, setFilterTipo] = useState<FilterTipo>('todos');
  const [filterEstado, setFilterEstado] = useState<FilterEstado>('todos');
  const [search, setSearch] = useState('');
  const [detalle, setDetalle] = useState<DteEmitido | null>(null);
  const [anulando, setAnulando] = useState<DteEmitido | null>(null);

  const dtes = useMemo<DteEmitido[]>(() => {
    const fromFcf: DteEmitido[] = ventasConsumidor
      .filter(v => v.metadata?.codigoGeneracion || v.metadata?.selloRecibido)
      .map(v => ({
        ventaId: v.id,
        origenColeccion: 'ventasConsumidor',
        tipo: 'fcf',
        fecha: v.fecha,
        cliente: v.metadata?.cliente ?? 'Consumidor anónimo',
        total: num(v.monto),
        codigoGeneracion: v.metadata?.codigoGeneracion ?? '',
        numeroControl: v.metadata?.numeroControl ?? '',
        selloRecibido: v.metadata?.selloRecibido ?? null,
        anulado: !!v.metadata?.anulado,
        documentoJws: v.metadata?.documentoJws,
        montoIva: num(v.metadata?.iva ?? 0),
        nit: (v.metadata as { nit?: string } | undefined)?.nit,
        dui: (v.metadata as { dui?: string } | undefined)?.dui,
      }));
    const fromCcf: DteEmitido[] = ventasContribuyente
      .filter(v => v.metadata?.numeroDocumento && v.metadata?.tipoDocumento === '03')
      .map(v => {
        const gravado = num(v.gravado);
        const iva = +(gravado * 0.13).toFixed(2);
        return {
          ventaId: v.id,
          origenColeccion: 'ventasContribuyente',
          tipo: 'ccf' as const,
          fecha: v.fecha,
          cliente: v.cliente,
          total: gravado + iva + num(v.exento),
          codigoGeneracion: v.metadata?.numeroDocumento ?? '',
          numeroControl: v.metadata?.numeroControl ?? '',
          selloRecibido: v.metadata?.selloRecibido ?? null,
          anulado: !!v.metadata?.anulado,
          documentoJws: v.metadata?.documentoJws,
          montoIva: iva,
          nit: v.metadata?.nit,
          receptorTipoDocumento: '36',
        };
      });
    const fromFse: DteEmitido[] = compras
      .filter(c => c.metadata?.tipoDocumento === '14' && c.metadata?.documentoJws)
      .map(c => ({
        ventaId: c.id,
        origenColeccion: 'compras',
        tipo: 'fse' as const,
        fecha: c.fecha,
        cliente: c.proveedor,
        total: num(c.monto),
        codigoGeneracion: c.metadata?.numeroDocumento ?? '',
        numeroControl: c.metadata?.numeroControl ?? '',
        selloRecibido: c.metadata?.selloRecibido ?? null,
        anulado: !!c.metadata?.anulado,
        documentoJws: c.metadata?.documentoJws,
        montoIva: 0,
        nit: c.metadata?.nit,
        dui: c.metadata?.dui,
      }));
    return [...fromFcf, ...fromCcf, ...fromFse].sort((a, b) => b.fecha.localeCompare(a.fecha));
  }, [ventasConsumidor, ventasContribuyente, compras]);

  const filtered = useMemo(() => {
    return dtes.filter(d => {
      if (filterTipo !== 'todos' && d.tipo !== filterTipo) return false;
      if (filterEstado === 'procesado' && d.anulado) return false;
      if (filterEstado === 'anulado' && !d.anulado) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return d.cliente.toLowerCase().includes(q)
          || d.codigoGeneracion.toLowerCase().includes(q)
          || d.numeroControl.toLowerCase().includes(q)
          || (d.selloRecibido ?? '').toLowerCase().includes(q);
      }
      return true;
    });
  }, [dtes, filterTipo, filterEstado, search]);

  function pdfDataFromDte(dte: DteEmitido) {
    return extractPdfData({
      tipo: dte.tipo,
      codigoGeneracion: dte.codigoGeneracion,
      numeroControl: dte.numeroControl,
      selloRecibido: dte.selloRecibido,
      fecha: dte.fecha,
      cliente: dte.cliente,
      total: dte.total,
      documentoJws: dte.documentoJws,
      anulado: dte.anulado,
    });
  }

  async function downloadPdf(dte: DteEmitido): Promise<void> {
    await downloadDtePdf(pdfDataFromDte(dte));
  }

  async function downloadTicket(dte: DteEmitido): Promise<void> {
    await downloadDteTicket(pdfDataFromDte(dte));
  }

  function downloadJson(dte: DteEmitido): void {
    // El JWS guarda el DTE original; sin él se exporta lo mínimo que sí tenemos.
    const payload = (dte.documentoJws && dteJsonDocument(dte.documentoJws, dte.selloRecibido)) || {
      codigoGeneracion: dte.codigoGeneracion,
      numeroControl: dte.numeroControl,
      selloRecibido: dte.selloRecibido,
      tipo: dte.tipo,
      cliente: dte.cliente,
      total: dte.total,
      anulado: dte.anulado,
    };
    downloadJsonFile(`${dte.tipo.toUpperCase()}_${dte.codigoGeneracion}.json`, payload);
  }

  return (
    <div>
      {/* Filtros */}
      <div style={{ display: 'flex', gap: 'var(--s-2)', marginBottom: 'var(--s-4)', flexWrap: 'wrap' }}>
        <Input
          type="search"
          placeholder="Buscar por cliente, sello, código…"
          value={search}
          onChange={e => setSearch(e.target.value)}
          style={{ flex: '1 1 240px', maxWidth: 360 }}
        />
        <Select
          value={filterTipo}
          onChange={e => setFilterTipo(e.target.value as FilterTipo)}
          style={{ flex: '0 0 140px' }}
        >
          <option value="todos">Todos los tipos</option>
          <option value="fcf">Solo FCF</option>
          <option value="ccf">Solo CCF</option>
          <option value="fse">Solo FSE</option>
        </Select>
        <Select
          value={filterEstado}
          onChange={e => setFilterEstado(e.target.value as FilterEstado)}
          style={{ flex: '0 0 140px' }}
        >
          <option value="todos">Todos los estados</option>
          <option value="procesado">Solo vigentes</option>
          <option value="anulado">Solo anulados</option>
        </Select>
        <SyncDtesButton />
        <div style={{ marginLeft: 'auto', alignSelf: 'center', fontSize: 'var(--text-xs)', color: 'var(--fg-3)' }}>
          {filtered.length} de {dtes.length} DTEs
        </div>
      </div>

      {/* Lista */}
      <div className="table-wrap">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Fecha</th>
                <th style={{ width: 60 }}>Tipo</th>
                <th>Cliente</th>
                <th>N° Control</th>
                <th className="num">Total</th>
                <th>Sello</th>
                <th style={{ width: 100 }}>Estado</th>
                <th style={{ width: 60 }} />
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr><td colSpan={8}>
                  <EmptyState
                    title={dtes.length === 0 ? 'Sin DTEs emitidos' : 'Sin resultados'}
                    description={dtes.length === 0
                      ? 'Cuando emitas un FCF, CCF o FSE desde el POS, aparecerá aquí.'
                      : 'Cambia los filtros o búsqueda.'}
                  />
                </td></tr>
              )}
              {filtered.map(d => (
                <tr key={d.ventaId} style={{ cursor: 'pointer' }} onClick={() => setDetalle(d)}>
                  <td className="muted">{displayDate(d.fecha)}</td>
                  <td>
                    <span style={{
                      fontSize: 'var(--text-xs)', fontWeight: 600, padding: '2px 8px',
                      borderRadius: 'var(--r-pill)',
                      background: d.tipo === 'ccf' ? 'var(--brand-primary-50)' : 'var(--surface-2)',
                      color: d.tipo === 'ccf' ? 'var(--brand-primary-700)' : 'var(--fg-2)',
                    }}>{d.tipo.toUpperCase()}</span>
                  </td>
                  <td style={{ fontWeight: 500 }}>{d.cliente}</td>
                  <td><code style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-xs)' }}>{d.numeroControl.slice(-12)}</code></td>
                  <td className="num"><strong>{fmt(d.total)}</strong></td>
                  <td>
                    {d.selloRecibido
                      ? <code style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--fg-3)' }}>{d.selloRecibido.slice(0, 12)}…</code>
                      : <span style={{ color: 'var(--fg-4)' }}>—</span>}
                  </td>
                  <td>
                    {d.anulado
                      ? <span style={{ color: 'var(--danger-text)', fontSize: 'var(--text-xs)' }}>⊘ Anulado</span>
                      : <span style={{ color: 'var(--success-text)', fontSize: 'var(--text-xs)' }}>● Vigente</span>}
                  </td>
                  <td onClick={e => e.stopPropagation()}>
                    <Button size="sm" variant="secondary" onClick={() => setDetalle(d)}>Ver</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal de detalle */}
      {detalle && (
        <DetalleModal
          dte={detalle}
          onClose={() => setDetalle(null)}
          onDownloadPdf={() => downloadPdf(detalle)}
          onDownloadTicket={() => downloadTicket(detalle)}
          onDownloadJson={() => downloadJson(detalle)}
          onAnular={() => { setAnulando(detalle); setDetalle(null); }}
          onCrearNc={() => { onCrearNc?.(detalle); setDetalle(null); }}
        />
      )}

      {/* Modal de anulación */}
      {anulando && (
        <AnularModal
          dte={anulando}
          onClose={() => setAnulando(null)}
          onAnulado={async (resultado) => {
            await patch(prev => {
              if (anulando.origenColeccion === 'compras') {
                return {
                  ...prev,
                  compras: prev.compras.map(c =>
                    c.id === anulando.ventaId
                      ? {
                          ...c,
                          metadata: {
                            ...c.metadata,
                            anulado: true,
                            codigoEventoAnulacion: resultado.codigoGeneracionEvento,
                            selloEventoAnulacion: resultado.selloEvento ?? undefined,
                            fechaAnulacion: new Date().toISOString(),
                            motivoAnulacion: resultado.motivo,
                          },
                        }
                      : c,
                  ),
                };
              }
              if (anulando.origenColeccion === 'ventasConsumidor') {
                return {
                  ...prev,
                  ventasConsumidor: prev.ventasConsumidor.map(v =>
                    v.id === anulando.ventaId
                      ? {
                          ...v,
                          metadata: {
                            ...v.metadata,
                            anulado: true,
                            codigoEventoAnulacion: resultado.codigoGeneracionEvento,
                            selloEventoAnulacion: resultado.selloEvento ?? undefined,
                            fechaAnulacion: new Date().toISOString(),
                            motivoAnulacion: resultado.motivo,
                          },
                        }
                      : v,
                  ),
                };
              }
              return {
                ...prev,
                ventasContribuyente: prev.ventasContribuyente.map(v =>
                  v.id === anulando.ventaId
                    ? {
                        ...v,
                        metadata: {
                          ...v.metadata,
                          anulado: true,
                          codigoEventoAnulacion: resultado.codigoGeneracionEvento,
                          selloEventoAnulacion: resultado.selloEvento ?? undefined,
                          fechaAnulacion: new Date().toISOString(),
                          motivoAnulacion: resultado.motivo,
                        },
                      }
                    : v,
                ),
              };
            });
            setAnulando(null);
          }}
        />
      )}
    </div>
  );
}

/* ──────────────────────── Detalle Modal ──────────────────────── */

function DetalleModal({
  dte, onClose, onDownloadPdf, onDownloadTicket, onDownloadJson, onAnular, onCrearNc,
}: {
  dte: DteEmitido;
  onClose: () => void;
  onDownloadPdf: () => void;
  onDownloadTicket: () => void;
  onDownloadJson: () => void;
  onAnular: () => void;
  onCrearNc: () => void;
}) {
  return (
    <Modal title={`DTE ${dte.tipo.toUpperCase()} · ${dte.cliente}`} onClose={onClose}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-3)' }}>
        <Row label="Fecha"><span>{displayDate(dte.fecha)}</span></Row>
        <Row label="Cliente"><strong>{dte.cliente}</strong></Row>
        <Row label="Total"><strong>{fmt(dte.total)}</strong></Row>
        <Row label="Código de Generación">
          <code style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-xs)', wordBreak: 'break-all' }}>
            {dte.codigoGeneracion}
          </code>
        </Row>
        <Row label="Número de Control">
          <code style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-xs)' }}>{dte.numeroControl}</code>
        </Row>
        <Row label="Sello Recibido (MH)">
          {dte.selloRecibido
            ? <code style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-xs)', wordBreak: 'break-all' }}>{dte.selloRecibido}</code>
            : <span style={{ color: 'var(--fg-4)' }}>— sin sello —</span>}
        </Row>
        <Row label="Estado">
          {dte.anulado
            ? <span style={{ color: 'var(--danger-text)' }}>⊘ ANULADO</span>
            : <span style={{ color: 'var(--success-text)' }}>● VIGENTE</span>}
        </Row>

        <div style={{ display: 'flex', gap: 'var(--s-2)', marginTop: 'var(--s-3)', flexWrap: 'wrap' }}>
          <Button leading={<Icon name="file-text" size={14} />} onClick={onDownloadPdf}>
            PDF (Carta)
          </Button>
          <Button variant="secondary" leading={<Icon name="receipt" size={14} />} onClick={onDownloadTicket}>
            Ticket 80mm
          </Button>
          <Button variant="secondary" leading={<Icon name="download" size={14} />} onClick={onDownloadJson}>
            JSON
          </Button>
          {!dte.anulado && (
            <Button variant="danger" leading={<Icon name="trash" size={14} />} onClick={onAnular}>
              Anular
            </Button>
          )}
          {dte.tipo === 'ccf' && !dte.anulado && (
            <Button leading={<Icon name="plus" size={14} />} onClick={onCrearNc}>
              Crear NC
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 'var(--s-3)', alignItems: 'flex-start' }}>
      <span style={{ color: 'var(--fg-3)', fontSize: 'var(--text-sm)', minWidth: 140 }}>{label}</span>
      <div style={{ flex: 1, textAlign: 'right', fontSize: 'var(--text-sm)' }}>{children}</div>
    </div>
  );
}

/* ──────────────────────── Anular Modal ──────────────────────── */

interface AnularResultado {
  codigoGeneracionEvento: string;
  selloEvento: string | null;
  motivo: string;
}

export function AnularModal({
  dte, onClose, onAnulado,
}: {
  dte: DteEmitido;
  onClose: () => void;
  onAnulado: (r: AnularResultado) => void;
}) {
  // Extrae los datos REALES del receptor del JWS firmado. El MH valida que
  // tipoDoc/numDoc/nombre coincidan con lo que envió el DTE original; si
  // mandamos placeholders genéricos como "sin-doc", responde "DATO NO COINCIDE".
  const receptorOriginal = parseReceptorFromJws(dte.documentoJws);
  // Para FCF a consumidor anónimo (receptor null en el DTE original), MH
  // espera placeholders convencionales — éstos son los que más se aceptan:
  const defaultsAnonimo = {
    tipoDocumento: '13',
    numDocumento: '00000000-0',
    nombre: 'CONSUMIDOR FINAL',
  };
  // Sin documento firmado guardado: el NIT/DUI del cliente que tenga la venta
  const desdeVenta = !receptorOriginal && (dte.nit || dte.dui)
    ? { tipoDocumento: dte.dui && !dte.nit ? '13' : (dte.receptorTipoDocumento ?? '36'), numDocumento: (dte.nit || dte.dui)!, nombre: dte.cliente }
    : null;
  const initialReceptor = receptorOriginal ?? desdeVenta ?? defaultsAnonimo;

  const [tipoAnulacion, setTipoAnulacion] = useState<'1' | '2' | '3'>('2');
  const [motivo, setMotivo] = useState('');
  // Una sola persona responde y solicita la anulación (nombre + DUI). Se llena
  // con el titular de la empresa o con la última persona que anuló.
  const recordada = leerPersonaAnula();
  const [nombreResp, setNombreResp] = useState(recordada?.nombre ?? '');
  const [docResp, setDocResp] = useState(recordada?.documento ?? '');
  const empresa = useQuery({
    queryKey: ['company'],
    queryFn: () => api.get<{ emisor: { emisor_nombre?: string; emisor_dui?: string | null } | null }>('/v2/company'),
    staleTime: 5 * 60_000,
  });
  useEffect(() => {
    const e = empresa.data?.emisor;
    if (!e) return;
    if (!nombreResp && e.emisor_dui) setNombreResp(e.emisor_nombre ?? '');
    if (!docResp && e.emisor_dui) setDocResp(e.emisor_dui);
  }, [empresa.data]);
  const [editarReceptor, setEditarReceptor] = useState(false);
  // Datos del receptor del DTE original (editables — el usuario ajusta si MH
  // los rechaza). Por default pre-llenamos con lo del JWS o placeholders.
  const [recepTipoDoc, setRecepTipoDoc] = useState(initialReceptor.tipoDocumento);
  const [recepNumDoc, setRecepNumDoc] = useState(initialReceptor.numDocumento);
  const [recepNombre, setRecepNombre] = useState(initialReceptor.nombre);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sinReceptor = !receptorOriginal && !desdeVenta && !editarReceptor;
  const docPersona = docResp.replace(/\D/g, '');
  const tipoDocPersona = docPersona.length === 14 ? '36' : '13';
  const valid = motivo.trim().length >= 5 && nombreResp.trim().length >= 3
    && (docPersona.length === 9 || docPersona.length === 14)
    && (sinReceptor || (recepTipoDoc && recepNumDoc.trim().length >= 3 && recepNombre.trim().length >= 5));

  async function ejecutar() {
    if (!valid) return;
    setSubmitting(true);
    setError(null);
    try {
      const payload = {
        tipoDte: ({ fcf: '01', ccf: '03', fse: '14' } as const)[dte.tipo],
        codigoGeneracion: dte.codigoGeneracion,
        selloRecibido: dte.selloRecibido ?? '',
        numeroControl: dte.numeroControl,
        fecEmi: dte.fecha,
        montoIva: dte.montoIva,
        // Estos 3 deben coincidir EXACTAMENTE con lo que el MH almacenó del
        // DTE original — los traemos pre-llenados del JWS pero editables.
        // Factura a consumidor anónimo: el MH espera el receptor vacío, igual que en el original
        ...(sinReceptor
          ? { tipoDocumentoReceptor: null, numDocumentoReceptor: null, nombreReceptor: null }
          : { tipoDocumentoReceptor: recepTipoDoc, numDocumentoReceptor: recepNumDoc, nombreReceptor: recepNombre }),
        // El MH exige teléfono y correo si el DTE original los traía
        ...(receptorOriginal?.telefono ? { telefonoReceptor: receptorOriginal.telefono } : {}),
        ...(receptorOriginal?.correo ? { correoReceptor: receptorOriginal.correo } : {}),
        tipoAnulacion: parseInt(tipoAnulacion, 10),
        motivoAnulacion: motivo,
        nombreResponsable: nombreResp.trim(),
        tipDocResponsable: tipoDocPersona,
        numDocResponsable: docPersona,
        nombreSolicita: nombreResp.trim(),
        tipDocSolicita: tipoDocPersona,
        numDocSolicita: docPersona,
      };
      const result = await annulDte(payload as unknown as Record<string, unknown>);
      guardarPersonaAnula({ nombre: nombreResp.trim(), documento: docResp.trim() });
      onAnulado({
        codigoGeneracionEvento: result.codigoGeneracionEvento,
        selloEvento: result.selloEvento,
        motivo,
      });
    } catch (e) {
      const msg = e instanceof DteServiceError
        ? `${e.code} — ${e.message}`
        : (e instanceof Error ? e.message : 'Error desconocido');
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title={`Anular DTE ${dte.tipo.toUpperCase()}`}
      onClose={onClose}
      onSave={ejecutar}
      saveDisabled={!valid || submitting}
      saveLabel={submitting ? 'Anulando…' : 'Anular en MH'}
    >
      <div style={{
        background: 'var(--danger-bg)', border: '1px solid var(--danger-border)',
        padding: 'var(--s-3)', borderRadius: 'var(--r-md)', fontSize: 'var(--text-xs)',
        color: 'var(--danger-text)', marginBottom: 'var(--s-3)',
      }}>
        <strong>Esto es irreversible.</strong> El MH marcará el DTE como inválido. Confirma datos antes de continuar.
        Plazos: <strong>CCF/NC/ND 24h</strong> desde emisión; <strong>FCF/FEX hasta 3 meses</strong>.
      </div>

      <Field label="Tipo de anulación">
        <Select value={tipoAnulacion} onChange={e => setTipoAnulacion(e.target.value as '1' | '2' | '3')}>
          <option value="1">1 — Error en información (requiere DTE de reemplazo)</option>
          <option value="2">2 — Rescisión de la operación</option>
          <option value="3">3 — Otro</option>
        </Select>
      </Field>

      <Field label="Motivo de la anulación *">
        <Input
          type="text"
          placeholder="Mínimo 5 caracteres — explica el motivo"
          value={motivo}
          onChange={e => setMotivo(e.target.value)}
        />
      </Field>

      {/* Receptor del DTE original: se toma del documento; el MH valida que coincida */}
      <div style={{
        background: 'var(--surface-2)', border: '1px solid var(--border)', padding: 'var(--s-3)',
        borderRadius: 'var(--r-md)', marginTop: 'var(--s-3)', fontSize: 'var(--text-sm)',
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline' }}>
          <div>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--fg-3)' }}>Receptor del documento</div>
            <strong>{sinReceptor ? 'Consumidor final (sin datos)' : recepNombre}</strong>
            <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
              {sinReceptor ? 'La factura se emitió sin datos del cliente; así se manda la anulación' : <>{({ '13': 'DUI', '36': 'NIT', '02': 'Carnet de residente', '03': 'Pasaporte', '37': 'Documento' } as Record<string, string>)[recepTipoDoc] ?? 'Doc.'} {recepNumDoc}
              {' · '}{receptorOriginal ? 'tomado del DTE firmado' : desdeVenta ? 'tomado de la venta' : 'consumidor final sin datos'}</>}
            </div>
          </div>
          {!editarReceptor && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditarReceptor(true)}
              title="Solo si el MH rechaza la anulación porque el receptor no coincide">Corregir</button>
          )}
        </div>
        {editarReceptor && (
          <div style={{ marginTop: 'var(--s-2)' }}>
            <div className="two-col">
              <Field label="Tipo de documento">
                <Select value={recepTipoDoc} onChange={e => setRecepTipoDoc(e.target.value)}>
                  <option value="13">13 — DUI</option>
                  <option value="36">36 — NIT</option>
                  <option value="02">02 — Carnet de Residente</option>
                  <option value="03">03 — Pasaporte</option>
                  <option value="37">37 — Otro</option>
                </Select>
              </Field>
              <Field label="Número de documento">
                <Input type="text" value={recepNumDoc} onChange={e => setRecepNumDoc(e.target.value)} />
              </Field>
            </div>
            <Field label="Nombre / Razón social">
              <Input type="text" value={recepNombre} onChange={e => setRecepNombre(e.target.value)} />
            </Field>
          </div>
        )}
      </div>

      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--fg-3)', marginTop: 'var(--s-3)' }}>
        Quién anula (queda como responsable y solicitante ante el MH):
      </div>
      <div className="two-col">
        <Field label="Nombre *">
          <Input type="text" value={nombreResp} onChange={e => setNombreResp(e.target.value)} />
        </Field>
        <Field label="DUI *">
          <Input type="text" inputMode="numeric" placeholder="01234567-8" value={docResp} onChange={e => setDocResp(e.target.value)} />
        </Field>
      </div>

      {error && (
        <div className="banner banner-danger" style={{ fontSize: 'var(--text-xs)' }}>
          <Icon name="alert" size={14} />
          <div>{error}</div>
        </div>
      )}
    </Modal>
  );
}

const PERSONA_ANULA_KEY = 'erp.anulacion.persona';
function leerPersonaAnula(): { nombre: string; documento: string } | null {
  try { const v = JSON.parse(localStorage.getItem(PERSONA_ANULA_KEY) ?? 'null'); return v?.nombre ? v : null; } catch { return null; }
}
function guardarPersonaAnula(p: { nombre: string; documento: string }) {
  try { localStorage.setItem(PERSONA_ANULA_KEY, JSON.stringify(p)); } catch { /* sin almacenamiento */ }
}

/**
 * Parsea el payload del JWS firmado para extraer el receptor REAL que se envió
 * al MH. El MH valida estos campos contra lo que guardó del DTE original.
 * Devuelve null si el JWS no se pudo parsear o si receptor era null
 * (consumidor anónimo en FCF).
 */
function parseReceptorFromJws(jws?: string): {
  tipoDocumento: string;
  numDocumento: string;
  nombre: string;
  telefono?: string;
  correo?: string;
} | null {
  const dte = dteFromJws(jws);
  const r = (dte?.receptor ?? dte?.sujetoExcluido) as Record<string, unknown> | null | undefined;
  if (!r) return null;
  const tipoDocumento = r.tipoDocumento as string | null | undefined;
  const numDocumento = r.numDocumento as string | null | undefined;
  const nombre = r.nombre as string | null | undefined;
  if (!tipoDocumento || !numDocumento || !nombre) return null;
  const telefono = typeof r.telefono === 'string' && r.telefono ? r.telefono : undefined;
  const correo = typeof r.correo === 'string' && r.correo ? r.correo : undefined;
  return { tipoDocumento, numDocumento, nombre, telefono, correo };
}


// Suprime el warning de "VentaConsumidor/VentaContribuyente importados sin uso"
// — los tenemos aquí porque el componente potencialmente los expande en futuras
// iteraciones (mostrar items del DTE original, etc.).
void (null as unknown as VentaConsumidor | VentaContribuyente);
