import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api/client';
import { Icon } from '@/components/icons/Icon';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { Field, Input, Select } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { fmt, newId, num } from '@/lib/utils/format';
import { useDataStore } from '@/stores/data.store';
import { clienteRetieneRenta, retencionRentaDe } from '@/lib/utils/retencion-clientes';
import { env } from '@/config/env';
import {
  DEPARTAMENTOS, findActividad, getMunicipiosFor,
} from '@/lib/catalogos/mh';
import { tipoDteToCodigo } from '@/lib/dte/correlativos';
import { peekCorrelativo, type CorrelativoRecord } from '@/lib/dte/correlativos-client';
import {
  downloadDtePdf, downloadDteTicket, extractPdfData, type PdfData,
} from '@/lib/dte/pdf';
import {
  buildCcfData, buildFcfData, buildFseData, buildNcData, calcCartTotals, lineasParaDte,
  type CartLine, type NcReference,
} from '@/lib/dte/payload';
import {
  DteServiceError, emitDte, pingDteService, type DteEmitSuccess, type DteTipo,
} from '@/lib/dte/client';
import type { Compra, Contribuyente, PrefacturaSnapshot, Producto, VentaConsumidor, VentaContribuyente } from '@/types/domain';
import {
  cartToPrefacturaLines, downloadPrefacturaPdf, emisorToPdf, prefacturaLinesToCart, type EmisorCompany,
} from '@/lib/dte/prefactura';
import { faltantesCcf } from '@/lib/dte/receptor-ccf';
import { usesTenantDteApi } from '@/lib/dte/tenant-routing';
import { enviarDtePorCorreo } from '@/lib/dte/email';
import { dteFromJws } from '@/lib/dte/jws';
import { ActividadField } from '@/features/contribuyentes/ActividadField';

type ClienteAddTipo = 'consumidor' | 'contribuyente';

interface ClienteForm {
  tipo: ClienteAddTipo;
  nombre: string;
  nit: string;
  dui: string;
  nrc: string;
  /** Código actividad económica (CAT-019). */
  codActividad: string;
  /** Descripción de la actividad: la del catálogo, o libre si el código no está en él. */
  giro: string;
  /** Código departamento (CAT-012). */
  departamento: string;
  /** Código municipio (CAT-013) — único dentro del departamento. */
  municipio: string;
  /** Dirección complemento (calle, colonia, número). */
  direccion: string;
  email: string;
  telefono: string;
}

const emptyClienteForm: ClienteForm = {
  tipo: 'consumidor',
  nombre: '',
  nit: '',
  dui: '',
  nrc: '',
  codActividad: '',
  giro: '',
  departamento: '06',  // San Salvador como default razonable para PyMEs
  municipio: '14',     // San Salvador (capital)
  direccion: '',
  email: '',
  telefono: '',
};

type TipoFilter = 'todos' | 'servicio' | 'bien';

export interface NcContext {
  ref: NcReference;
  clienteNit?: string;
  clienteNombre: string;
  /** Opcional: callback cuando se completa la NC para limpiar el state del padre. */
  onCompleted?: () => void;
}

/** Contexto para PROMOVER una prefactura guardada a emisión real (FCF/CCF). */
export interface PrefacturaContext {
  /** id de la venta-borrador en ventasConsumidor, para borrarla tras emitir. */
  prefacturaId: string;
  snapshot: PrefacturaSnapshot;
  /** Tipo con el que el usuario decidió emitirla. */
  tipo: 'fcf' | 'ccf';
  onCompleted?: () => void;
}

interface PosTabProps {
  ncContext?: NcContext;
  prefacturaContext?: PrefacturaContext;
}

export function PosTab({ ncContext, prefacturaContext }: PosTabProps = {}) {
  const productos = useDataStore(s => s.data.productos);
  const contribuyentes = useDataStore(s => s.data.contribuyentes);
  const patch = useDataStore(s => s.patch);

  const [search, setSearch] = useState('');
  const [tipoFilter, setTipoFilter] = useState<TipoFilter>('todos');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [tipoDte, setTipoDte] = useState<DteTipo>(ncContext ? 'nc' : 'fcf');
  const [clienteId, setClienteId] = useState<string>('');
  // Modo prefactura: guarda el carrito como borrador SIN emitir ante Hacienda.
  const [prefacturaMode, setPrefacturaMode] = useState(false);
  // Si venimos a promover una prefactura, su id (para borrarla al emitir OK).
  const [promotingPrefacturaId, setPromotingPrefacturaId] = useState<string | null>(null);
  // Prefactura recién guardada (para ofrecer descargar su PDF sin sello).
  const [prefacturaGuardada, setPrefacturaGuardada] = useState<{ snapshot: PrefacturaSnapshot; cliente: Contribuyente | null } | null>(null);

  // Próximo correlativo: SOLO display, leído del SoT (dte-service). NO se
  // predice localmente. Si el tipo no está sembrado, `correlativoState.seeded`
  // será false y mostramos un bloqueo visible.
  const [correlativoState, setCorrelativoState] = useState<CorrelativoRecord | null>(null);
  const [correlativoError, setCorrelativoError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setCorrelativoError(null);
    peekCorrelativo(tipoDteToCodigo(tipoDte))
      .then(r => { if (!cancelled) setCorrelativoState(r); })
      .catch(e => { if (!cancelled) setCorrelativoError(e instanceof Error ? e.message : 'error de red'); });
    return () => { cancelled = true; };
  }, [tipoDte]);
  const proximoAuto = correlativoState?.seeded ? correlativoState.ultimo_consumido + 1 : null;
  const seedReady = !!correlativoState?.seeded;

  const [consecutivoOverride, setConsecutivoOverride] = useState<string>('');
  const [emitting, setEmitting] = useState(false);
  const [result, setResult] = useState<DteEmitSuccess | null>(null);
  const [error, setError] = useState<{ message: string; details?: string[] } | null>(null);
  const [serviceStatus, setServiceStatus] = useState<{ ok: boolean; mhEnv?: string } | null>(null);
  const [showClienteModal, setShowClienteModal] = useState(false);
  const [clienteForm, setClienteForm] = useState<ClienteForm>(emptyClienteForm);
  // Modal automático tras emisión exitosa — para imprimir ticket / enviar correo
  const [correoEnviado, setCorreoEnviado] = useState<string | null>(null);
  const [postEmit, setPostEmit] = useState<{
    pdfData: PdfData;
    receptorEmail: string | null;
    receptorNombre: string;
  } | null>(null);

  // Cuando llega un ncContext (creando NC desde DTEs Emitidos), forzamos el
  // tipo a NC y pre-seleccionamos el cliente original del CCF por NIT.
  useEffect(() => {
    if (!ncContext) return;
    setTipoDte('nc');
    if (ncContext.clienteNit) {
      const cleanNit = ncContext.clienteNit.replace(/-/g, '');
      const match = contribuyentes.find(
        c => (c.nit ?? '').replace(/-/g, '') === cleanNit,
      );
      if (match) setClienteId(match.id);
    }
  }, [ncContext, contribuyentes]);

  // Promover una prefactura: carga su carrito y cliente, fija el tipo elegido y
  // recuerda su id para borrar el borrador cuando la emisión real salga bien.
  useEffect(() => {
    if (!prefacturaContext) return;
    setPrefacturaMode(false);
    setCart(prefacturaLinesToCart(prefacturaContext.snapshot.lines));
    setTipoDte(prefacturaContext.tipo);
    setPromotingPrefacturaId(prefacturaContext.prefacturaId);
    setClienteId(prefacturaContext.snapshot.clienteId ?? '');
    setResult(null);
    setError(null);
  }, [prefacturaContext]);

  const productosActivos = useMemo(
    () => productos.filter(p => p.activo),
    [productos],
  );

  const filteredProductos = useMemo(() => {
    return productosActivos.filter(p => {
      if (tipoFilter !== 'todos' && p.tipo !== tipoFilter) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return p.nombre.toLowerCase().includes(q)
        || (p.codigo?.toLowerCase() ?? '').includes(q);
    });
  }, [productosActivos, tipoFilter, search]);

  // Tolerante a inconsistencias de casing en el campo `tipo` (datos antiguos).
  const baseClientes = useMemo(() => {
    return contribuyentes
      .filter(c => {
        const t = String(c.tipo ?? '').trim().toLowerCase();
        return t === 'cliente' || t === 'ambos';
      })
      .sort((a, b) => a.nombre.localeCompare(b.nombre));
  }, [contribuyentes]);

  // CCF exige el receptor completo (NIT, NRC, actividad, dirección, correo).
  // FCF y FSE aceptan cualquier cliente — incluso consumidores con sólo DUI o sin doc.
  const clientesElegibles = useMemo(() => {
    if (tipoDte === 'ccf') return baseClientes.filter(c => faltantesCcf(c).length === 0);
    return baseClientes;
  }, [baseClientes, tipoDte]);

  const cliente = clientesElegibles.find(c => c.id === clienteId) ?? null;
  // Cliente con NRC en factura de consumidor final: casi siempre debía ser CCF. Se pide confirmación.
  const fcfAContribuyente = tipoDte === 'fcf' && !!cliente?.nrc?.trim();
  const [fcfConfirmada, setFcfConfirmada] = useState(false);
  useEffect(() => { setFcfConfirmada(false); }, [clienteId, tipoDte]);
  // Precios llevados a la convención del documento (precio + IVA / IVA incluido)
  const dteLines = lineasParaDte(cart, tipoDte);
  const totals = calcCartTotals(dteLines, tipoDte);

  function addToCart(p: Producto) {
    setResult(null);
    setError(null);
    setCart(prev => {
      const existing = prev.find(l => l.producto.id === p.id);
      if (existing) {
        return prev.map(l => l.producto.id === p.id
          ? { ...l, cantidad: l.cantidad + 1 }
          : l);
      }
      return [...prev, {
        producto: p,
        cantidad: 1,
        precioUnitario: num(p.precioUnitario),
        modo: p.precioModo,
      }];
    });
  }

  function updateLine(id: string, patch: Partial<CartLine>): void {
    setCart(prev => prev.map(l => l.producto.id === id ? { ...l, ...patch } : l));
  }

  function removeLine(id: string) {
    setCart(prev => prev.filter(l => l.producto.id !== id));
  }

  function clearCart() {
    setCart([]);
    setResult(null);
    setError(null);
  }

  async function checkService() {
    const status = await pingDteService();
    setServiceStatus(status);
  }

  function openAddCliente(initialTipo: ClienteAddTipo) {
    setClienteForm({ ...emptyClienteForm, tipo: initialTipo });
    setShowClienteModal(true);
  }

  async function saveCliente() {
    const f = clienteForm;
    if (!f.nombre.trim()) return;
    if (!clienteFormValid) return;
    const codActividad = f.codActividad.trim() || undefined;
    const giroDescriptivo = (findActividad(f.codActividad)?.nombre ?? f.giro).trim() || undefined;

    const nuevo: Contribuyente = {
      id: newId(),
      nombre: f.nombre.trim(),
      tipo: 'Cliente',
      nit: f.nit.trim(),
      nrc: f.nrc.trim(),
      dui: f.dui.trim() || undefined,
      giro: giroDescriptivo,
      codActividad,
      departamento: f.departamento || undefined,
      municipio: f.municipio || undefined,
      direccion: f.direccion.trim() || undefined,
      email: f.email.trim() || undefined,
      telefono: f.telefono.trim() || undefined,
    };
    await patch(prev => ({
      ...prev,
      contribuyentes: [...prev.contribuyentes, nuevo],
    }));
    setClienteId(nuevo.id);   // auto-selecciona el recién creado
    setShowClienteModal(false);
  }

  const clienteFormValid = (() => {
    if (!clienteForm.nombre.trim()) return false;
    if (clienteForm.tipo === 'consumidor') return true;
    // Contribuyente: todo lo que el schema CCF exige del receptor.
    return faltantesCcf(clienteForm).length === 0;
  })();

  async function emit() {
    if (cart.length === 0) return;

    if (tipoDte === 'ccf' && !cliente) {
      setError({ message: 'CCF requiere un cliente seleccionado (contribuyente con NIT y NRC).' });
      return;
    }
    if (tipoDte === 'fse' && !cliente) {
      setError({ message: 'FSE requiere un sujeto excluido seleccionado.' });
      return;
    }
    if (tipoDte === 'nc' && !ncContext) {
      setError({ message: 'NC requiere abrirse desde un CCF emitido (botón "Crear NC" en DTEs Emitidos).' });
      return;
    }
    if (tipoDte === 'nc' && !cliente) {
      setError({ message: 'NC requiere el cliente original del CCF.' });
      return;
    }

    setEmitting(true);
    setResult(null);
    setError(null);

    try {
      let data: Record<string, unknown>;
      // El correlativo se resuelve en dte-service (SoT único). Solo lo
      // enviamos si el usuario hizo OVERRIDE explícito — en ese caso el
      // server lo VALIDA contra ultimo_consumido (rechaza si ya fue usado).
      // Sin override: omitir → server reserva atómicamente.
      const overrideExplicit = consecutivoOverride.trim() !== '';
      const consecutivoArg = overrideExplicit ? (parseInt(consecutivoOverride, 10) || undefined) : undefined;
      switch (tipoDte) {
        case 'fcf':
          data = buildFcfData({
            consecutivo: consecutivoArg, lines: dteLines, receptor: cliente,
          });
          break;
        case 'ccf':
          data = buildCcfData({
            consecutivo: consecutivoArg, lines: dteLines, receptor: cliente!,
          });
          break;
        case 'fse':
          data = buildFseData({
            consecutivo: consecutivoArg, lines: dteLines, sujetoExcluido: cliente!,
          });
          break;
        case 'nc':
          data = buildNcData({
            consecutivo: consecutivoArg,
            lines: dteLines,
            receptor: cliente!,
            ncRef: ncContext!.ref,
          });
          break;
      }

      const res = await emitDte({ tipo: tipoDte, data });
      setResult(res);
      // Reset del override
      setConsecutivoOverride('');

      // Persistir en la tabla de ventas correspondiente. El correlativo que
      // efectivamente se consumió viene en `res.consecutivo` (lo decidió el
      // server). Actualizamos el cache local con ESE valor — nunca con el
      // que pudimos haber pasado o el predicho desde el store.
      const codigoTipo = tipoDteToCodigo(tipoDte);
      await persistVenta({
        tipo: tipoDte,
        cliente,
        cart: dteLines,
        totals,
        emitResult: res,
        documentoJws: res.documento,
        ncRelacionada: tipoDte === 'nc' ? ncContext?.ref.ccfCodigo : undefined,
      });
      // Refrescamos el peek desde el server — no mantenemos prediction local.
      // El SoT es dte-service; nuestro estado en componente es solo display.
      peekCorrelativo(codigoTipo)
        .then(r => setCorrelativoState(r))
        .catch(() => { /* no crítico: el siguiente render lo intentará */ });
      setCart([]);

      // Dispara modal post-emisión: ofrece imprimir ticket y enviar correo
      // sin tener que ir hasta DTEs Emitidos. Pre-llena con el JWS recién
      // firmado — extractPdfData saca emisor/items/totales del payload.
      const fecha = fechaDelDte(res.documento);
      const pdfData = extractPdfData({
        tipo: tipoDte,
        codigoGeneracion: res.codigoGeneracion,
        numeroControl: res.numeroControl,
        selloRecibido: res.selloRecibido,
        fecha,
        cliente: cliente?.nombre ?? 'Consumidor anónimo',
        total: totals.total,
        documentoJws: res.documento,
        anulado: false,
      });
      setPostEmit({
        pdfData,
        receptorEmail: cliente?.email ?? null,
        receptorNombre: cliente?.nombre ?? 'Cliente',
      });

      // Envío automático al cliente con el mismo PDF que se descarga (si la empresa tiene correo configurado)
      if (usesTenantDteApi()) {
        enviarDtePorCorreo(pdfData, { auto: true })
          .then(r => setCorreoEnviado(r.to.length ? `✓ PDF y JSON enviados a ${r.to.join(', ')}`
            : ({ sin_configuracion: 'No se envió por correo: configura el Gmail de la empresa en Mi empresa → Datos fiscales.',
                 automatico_apagado: 'No se envió por correo: el envío automático está apagado en Mi empresa.',
                 cliente_sin_correo: 'No se envió por correo: el cliente no tiene correo registrado.' } as Record<string, string>)[r.skipped ?? ''] ?? ''))
          .catch(err => setCorreoEnviado(`No se pudo enviar el correo: ${err instanceof Error ? err.message : err}`));
      }

      // Si era NC, notifica al padre para limpiar el context
      if (tipoDte === 'nc') ncContext?.onCompleted?.();

      // Si promovimos una prefactura, borramos el borrador ya emitido.
      if (promotingPrefacturaId) {
        const pid = promotingPrefacturaId;
        await patch(prev => ({ ...prev, ventasConsumidor: prev.ventasConsumidor.filter(v => v.id !== pid) }));
        setPromotingPrefacturaId(null);
        prefacturaContext?.onCompleted?.();
      }
    } catch (e) {
      if (e instanceof DteServiceError) {
        const obs = (e.details?.failures as Array<{ message: string; path: string }> | undefined)
          ?.map(f => `${f.path}: ${f.message}`);
        setError({
          message: `${e.code} — ${e.message}`,
          details: e.raw?.observaciones ?? obs,
        });
      } else {
        setError({ message: e instanceof Error ? e.message : 'Error desconocido' });
      }
    } finally {
      setEmitting(false);
    }
  }

  /**
   * Guarda el carrito como PREFACTURA (borrador): NO llama a Hacienda, no reserva
   * correlativo ni envía correo. Se almacena como venta con metadata.prefactura y
   * aparece en «Ventas pendientes de emitir».
   */
  async function guardarPrefactura() {
    if (cart.length === 0) return;
    setError(null);
    const clienteSel = contribuyentes.find(c => c.id === clienteId) ?? null;
    const snapshot: PrefacturaSnapshot = {
      clienteId: clienteId || null,
      createdAt: new Date().toISOString(),
      lines: cartToPrefacturaLines(cart),
    };
    // Total de referencia (convención FCF, IVA incluido) solo para el listado.
    const totalPreview = calcCartTotals(lineasParaDte(cart, 'fcf'), 'fcf').total;
    const venta: VentaConsumidor = {
      id: newId(),
      fecha: new Date().toISOString().slice(0, 10),
      descripcion: 'PREFACTURA: ' + cart.map(l => `${l.cantidad}× ${l.producto.nombre}`).join(' · '),
      monto: totalPreview.toFixed(2),
      notas: '',
      metadata: { source: 'pos', prefactura: snapshot },
    };
    await patch(prev => ({ ...prev, ventasConsumidor: [...prev.ventasConsumidor, venta] }));
    setPrefacturaGuardada({ snapshot, cliente: clienteSel });
    setResult(null);
    setCart([]);
    setClienteId('');
  }

  async function persistVenta(args: {
    tipo: DteTipo;
    cliente: Contribuyente | null;
    cart: CartLine[];
    totals: ReturnType<typeof calcCartTotals>;
    emitResult: DteEmitSuccess;
    documentoJws?: string;
    ncRelacionada?: string;
  }): Promise<void> {
    const { tipo, cliente, cart, totals, emitResult, documentoJws, ncRelacionada } = args;
    const fecha = fechaDelDte(documentoJws ?? emitResult.documento);
    const descripcion = cart.map(l => `${l.cantidad}× ${l.producto.nombre}`).join(' · ');

    if (tipo === 'fcf') {
      const venta: VentaConsumidor = {
        id: newId(),
        fecha,
        descripcion,
        monto: totals.total.toFixed(2),
        notas: '',
        metadata: {
          source: 'pos',
          tipoDocumento: '01',
          numeroDocumento: emitResult.codigoGeneracion,
          numeroControl: emitResult.numeroControl,
          codigoGeneracion: emitResult.codigoGeneracion,
          selloRecibido: emitResult.selloRecibido ?? undefined,
          cliente: cliente?.nombre,
          subtotal: (totals.total - totals.iva).toFixed(2),
          iva: totals.iva.toFixed(2),
          exento: totals.exento.toFixed(2),
          documentoJws,
        },
      };
      await patch(prev => ({
        ...prev,
        ventasConsumidor: [...prev.ventasConsumidor, venta],
      }));
    } else if (tipo === 'ccf' || tipo === 'nc') {
      const venta: VentaContribuyente = {
        id: newId(),
        fecha,
        cliente: cliente!.nombre,
        nrc: cliente!.nrc,
        descripcion: tipo === 'nc'
          ? `NC: ${descripcion}`
          : descripcion,
        // NC: el monto representa CRÉDITO al cliente — se reflejará como
        // negativo en los reportes mensuales si filtramos por tipoDocumento.
        gravado: totals.gravado.toFixed(2),
        exento: totals.exento.toFixed(2),
        notas: '',
        metadata: {
          source: 'manual',
          claseDocumento: '4',
          tipoDocumento: tipo === 'nc' ? '05' : '03',
          numeroDocumento: emitResult.codigoGeneracion,
          numeroControl: emitResult.numeroControl,
          selloRecibido: emitResult.selloRecibido ?? undefined,
          nit: cliente!.nit,
          documentoJws,
          ncRelacionadaCodigo: ncRelacionada,
        },
      };
      // El cliente que retiene renta (10 %) en sus CCF también la retiene en este
      if (tipo === 'ccf' && clienteRetieneRenta(useDataStore.getState().data.ventasContribuyente, { nit: cliente!.nit, nrc: cliente!.nrc, nombre: cliente!.nombre })) {
        venta.metadata = { ...venta.metadata, retencionRenta: retencionRentaDe(totals.subtotal) };
      }
      await patch(prev => ({
        ...prev,
        ventasContribuyente: [...prev.ventasContribuyente, venta],
      }));
    } else if (tipo === 'fse' && cliente) {
      // El FSE documenta una COMPRA al sujeto excluido: entra a Compras del mes,
      // sin IVA, con el total y la retención de renta que quedaron en el DTE.
      const resumen = (emitResult.dte?.resumen ?? {}) as { totalCompra?: number; reteRenta?: number };
      const reteRenta = Number(resumen.reteRenta ?? 0);
      const dui = (cliente.dui ?? '').replace(/\D/g, '');
      const nit = (cliente.nit ?? '').replace(/\D/g, '');
      const compra: Compra = {
        id: newId(),
        fecha,
        proveedor: cliente.nombre,
        nrc: '',
        descripcion,
        monto: Number(resumen.totalCompra ?? totals.total).toFixed(2),
        ivaCredito: '0.00',
        notas: '',
        metadata: {
          source: 'pos',
          claseDocumento: '4',
          tipoDocumento: '14',
          numeroDocumento: emitResult.codigoGeneracion,
          numeroControl: emitResult.numeroControl,
          selloRecibido: emitResult.selloRecibido ?? undefined,
          dui: dui || undefined,
          nit: nit || undefined,
          tipoPersona: 'natural',
          retencionRenta: reteRenta > 0 ? reteRenta.toFixed(2) : undefined,
          documentoJws,
        },
      };
      await patch(prev => ({ ...prev, compras: [...prev.compras, compra] }));
    }
  }

  const canEmit = cart.length > 0
    && !emitting
    && (!fcfAContribuyente || fcfConfirmada)
    && (tipoDte === 'fcf' || cliente !== null)
    // Bloqueo duro: si el tipo no está sembrado en dte-service, NO emitir.
    // El usuario debe ir a CorrelativosTab a sembrar primero.
    && seedReady;

  const inCart = (id: string) => cart.some(l => l.producto.id === id);

  return (
    <div className="pos-grid">
      {ncContext && (
        <div style={{
          gridColumn: '1 / -1',
          background: 'var(--brand-accent-50)',
          border: '1px solid var(--brand-accent-300)',
          borderRadius: 'var(--r-md)',
          padding: 'var(--s-3) var(--s-4)',
          fontSize: 'var(--text-sm)',
          display: 'flex', alignItems: 'center', gap: 'var(--s-3)', justifyContent: 'space-between',
        }}>
          <div>
            <strong>Creando Nota de Crédito</strong> sobre CCF{' '}
            <code style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-xs)' }}>{ncContext.ref.ccfCodigo.slice(0, 16)}…</code>
            {' '}emitido a <strong>{ncContext.clienteNombre}</strong>
          </div>
          <button
            onClick={() => ncContext.onCompleted?.()}
            style={{
              fontSize: 'var(--text-xs)', background: 'none', border: 'none',
              color: 'var(--fg-3)', cursor: 'pointer', textDecoration: 'underline',
            }}
          >
            Cancelar NC
          </button>
        </div>
      )}
      {/* ───────── Catálogo ───────── */}
      <div>
        <div style={{ display: 'flex', gap: 'var(--s-2)', marginBottom: 'var(--s-4)', flexWrap: 'wrap' }}>
          <Input
            type="search"
            placeholder="Buscar producto…"
            value={search}
            onChange={e => setSearch(e.target.value)}
            style={{ flex: '1 1 200px' }}
            autoFocus
          />
          <Select
            value={tipoFilter}
            onChange={e => setTipoFilter(e.target.value as TipoFilter)}
            style={{ flex: '0 0 150px' }}
          >
            <option value="todos">Todos</option>
            <option value="servicio">Servicios</option>
            <option value="bien">Bienes</option>
          </Select>
        </div>

        {filteredProductos.length === 0 ? (
          <EmptyState
            title={productos.length === 0 ? 'Sin productos en el catálogo' : 'Sin resultados'}
            description={productos.length === 0
              ? 'Ve a la pestaña "Productos" y agrega tu primer producto o servicio.'
              : 'Prueba con otro término de búsqueda.'}
          />
        ) : (
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))',
            gap: 'var(--s-3)',
          }}>
            {filteredProductos.map(p => (
              <button
                key={p.id}
                onClick={() => addToCart(p)}
                style={{
                  textAlign: 'left',
                  padding: 16,
                  background: 'var(--surface-1)',
                  border: `${inCart(p.id) ? 2 : 1}px solid ${inCart(p.id) ? 'var(--brand-primary)' : 'var(--border)'}`,
                  borderRadius: 14,
                  cursor: 'pointer',
                  transition: 'border-color 0.15s ease, transform 0.15s ease',
                  display: 'flex', flexDirection: 'column', gap: 14,
                  minHeight: 150, fontFamily: 'inherit', color: 'var(--fg-1)',
                }}
                onMouseEnter={e => { if (!inCart(p.id)) e.currentTarget.style.borderColor = 'var(--brand-primary-300)'; }}
                onMouseLeave={e => { if (!inCart(p.id)) e.currentTarget.style.borderColor = 'var(--border)'; }}
              >
                <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                  <span style={{ width: 40, height: 40, borderRadius: 10, background: p.tipo === 'servicio' ? 'var(--success-bg)' : 'var(--info-bg)', color: p.tipo === 'servicio' ? 'var(--brand-primary-700)' : 'var(--info-text)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name={p.tipo === 'servicio' ? 'briefcase' : 'box'} size={19} />
                  </span>
                  {p.codigo && (
                    <code style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--fg-3)' }}>{p.codigo}</code>
                  )}
                </span>
                <span style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: 1 }}>
                  <span style={{ fontWeight: 600, fontSize: 15 }}>{p.nombre}</span>
                  <span style={{ fontSize: 12, color: 'var(--fg-3)' }}>{p.tipo === 'servicio' ? 'Servicio' : 'Bien'}</span>
                </span>
                <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
                  <strong className="num" style={{ fontSize: 18, fontWeight: 600, letterSpacing: '-0.02em' }}>{fmt(p.precioUnitario)}</strong>
                  {inCart(p.id) && (
                    <span className="badge badge-success">En carrito: {cart.find(l => l.producto.id === p.id)?.cantidad}</span>
                  )}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* ───────── Carrito ───────── */}
      <div style={{
        background: 'var(--surface-1)',
        border: '1px solid var(--border)',
        borderRadius: 18,
        padding: 20,
        position: 'sticky',
        top: 'var(--s-4)',
        alignSelf: 'flex-start',
        display: 'flex', flexDirection: 'column', gap: 'var(--s-3)',
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ fontWeight: 600, fontSize: 16 }}>{ncContext ? 'Nota de crédito' : 'Nuevo documento'}</div>
          {cart.length > 0 && (
            <button
              onClick={clearCart}
              style={{ fontSize: 'var(--text-xs)', color: 'var(--fg-3)', background: 'none', border: 'none', cursor: 'pointer' }}
            >
              Limpiar
            </button>
          )}
        </div>

        {/* Tipo de documento */}
        <div>
          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--fg-3)', marginBottom: 4 }}>Tipo de documento</div>
          {ncContext ? (
            <div style={{
              padding: '8px 12px',
              background: 'var(--brand-accent-700)',
              color: '#fff',
              fontSize: 'var(--text-xs)',
              fontWeight: 600,
              borderRadius: 'var(--r-md)',
              textAlign: 'center',
            }}>
              NC — Nota de Crédito
            </div>
          ) : (
            <div role="radiogroup" aria-label="Tipo de documento" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 4, background: 'var(--surface-3)', borderRadius: 12, padding: 4 }}>
              {(['fcf', 'ccf', 'fse'] as DteTipo[]).map(t => {
                const activo = !prefacturaMode && tipoDte === t;
                return (
                  <button
                    key={t}
                    type="button"
                    role="radio"
                    aria-checked={activo}
                    onClick={() => { setPrefacturaMode(false); setTipoDte(t); setResult(null); setError(null); }}
                    style={{
                      minHeight: 44,
                      border: 0,
                      borderRadius: 9,
                      background: activo ? 'var(--surface-1)' : 'transparent',
                      color: activo ? 'var(--fg-1)' : 'var(--fg-3)',
                      boxShadow: activo ? '0 1px 3px rgba(14,23,38,.12)' : 'none',
                      cursor: 'pointer', fontFamily: 'inherit',
                      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 1,
                    }}
                  >
                    <span style={{ fontSize: 13, fontWeight: 700 }}>{t.toUpperCase()}</span>
                    <span style={{ fontSize: 10 }}>{t === 'fcf' ? 'Consumidor' : t === 'ccf' ? 'Crédito fiscal' : 'Sujeto excluido'}</span>
                  </button>
                );
              })}
              <button
                type="button"
                role="radio"
                aria-checked={prefacturaMode}
                onClick={() => { setPrefacturaMode(true); setResult(null); setError(null); }}
                style={{
                  minHeight: 44,
                  border: 0,
                  borderRadius: 9,
                  background: prefacturaMode ? 'var(--surface-1)' : 'transparent',
                  color: prefacturaMode ? 'var(--fg-1)' : 'var(--fg-3)',
                  boxShadow: prefacturaMode ? '0 1px 3px rgba(14,23,38,.12)' : 'none',
                  cursor: 'pointer', fontFamily: 'inherit',
                  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 1,
                }}
              >
                <span style={{ fontSize: 13, fontWeight: 700 }}>Prefactura</span>
                <span style={{ fontSize: 10 }}>Sin emitir</span>
              </button>
            </div>
          )}
          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--fg-3)', marginTop: 4 }}>
            {prefacturaMode
              ? 'Prefactura — borrador interno: NO se transmite al MH (sin sello). Queda en «Ventas pendientes» para emitirla luego como FCF o CCF.'
              : <>
                {tipoDte === 'fcf' && 'Factura Consumidor — IVA incluido en el precio'}
                {tipoDte === 'ccf' && 'Crédito Fiscal — IVA se suma al precio'}
                {tipoDte === 'fse' && 'Sujeto Excluido — sin IVA (compra a no contribuyente)'}
                {tipoDte === 'nc' && 'Crédito al cliente — ajusta el CCF original'}
              </>}
          </div>
        </div>

        {/* Cliente */}
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 4 }}>
            <span style={{ fontSize: 'var(--text-xs)', color: 'var(--fg-3)' }}>
              {tipoDte === 'fse' ? 'Sujeto excluido' : 'Cliente'}
              {tipoDte !== 'fcf' && <span style={{ color: 'var(--danger-text)', marginLeft: 4 }}>*</span>}
            </span>
            <span style={{ fontSize: 10, color: 'var(--fg-4)' }}>
              {clientesElegibles.length} disponible{clientesElegibles.length === 1 ? '' : 's'}
              {tipoDte === 'ccf' && baseClientes.length > clientesElegibles.length
                && ` · ${baseClientes.length - clientesElegibles.length} con datos incompletos para CCF`}
            </span>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <Select value={clienteId} onChange={e => setClienteId(e.target.value)} style={{ flex: 1 }}>
              <option value="">{tipoDte === 'fcf' ? '— Consumidor anónimo —' : '— Selecciona —'}</option>
              {clientesElegibles.map(c => {
                const doc = c.nit?.trim() || c.dui?.trim() || c.nrc?.trim() || 'sin doc.';
                return (
                  <option key={c.id} value={c.id}>{c.nombre} · {doc}</option>
                );
              })}
            </Select>
            <button
              type="button"
              onClick={() => openAddCliente(tipoDte === 'ccf' ? 'contribuyente' : 'consumidor')}
              title="Agregar cliente"
              style={{
                width: 36, height: 36,
                background: 'var(--brand-primary-50)',
                border: '1px solid var(--brand-primary-200)',
                borderRadius: 'var(--r-md)',
                color: 'var(--brand-primary-700)',
                cursor: 'pointer', fontSize: 18,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}
            >
              <Icon name="plus" size={16} />
            </button>
          </div>
          {clientesElegibles.length === 0 && tipoDte === 'ccf' && baseClientes.length > 0 && (
            <div style={{ fontSize: 10, color: 'var(--warning-text)', marginTop: 4 }}>
              Tus clientes no tienen completos los datos que exige el CCF (NIT, NRC, actividad, dirección y correo). Complétalos en Contribuyentes.
            </div>
          )}
          {clientesElegibles.length === 0 && baseClientes.length === 0 && (
            <div style={{ fontSize: 10, color: 'var(--fg-3)', marginTop: 4 }}>
              No hay clientes registrados — usa el botón <strong>+</strong> para agregar uno.
            </div>
          )}
        </div>

        {/* Líneas del carrito */}
        <div style={{ borderTop: '1px solid var(--border)', borderBottom: '1px solid var(--border)', maxHeight: 280, overflowY: 'auto' }}>
          {cart.length === 0 ? (
            <div style={{ padding: 'var(--s-4)', textAlign: 'center', color: 'var(--fg-3)', fontSize: 'var(--text-sm)' }}>
              Toca un producto para agregarlo
            </div>
          ) : (
            cart.map(l => (
              <div key={l.producto.id} style={{
                padding: 'var(--s-2) 0', borderBottom: '1px solid var(--border)',
                display: 'flex', flexDirection: 'column', gap: 4,
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div style={{ flex: 1, fontSize: 'var(--text-sm)', fontWeight: 500 }}>{l.producto.nombre}</div>
                  <button
                    className="btn-icon"
                    onClick={() => removeLine(l.producto.id)}
                    style={{ color: 'var(--danger-text)' }}
                    aria-label="Quitar"
                  >
                    <Icon name="trash" size={12} />
                  </button>
                </div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 'var(--text-xs)' }}>
                  <input
                    type="number"
                    min={1}
                    step="1"
                    value={l.cantidad}
                    onChange={e => updateLine(l.producto.id, { cantidad: Math.max(1, parseInt(e.target.value, 10) || 1) })}
                    style={{ width: 50, padding: '2px 6px', fontSize: 'var(--text-xs)', border: '1px solid var(--border)', borderRadius: 4 }}
                  />
                  <span style={{ color: 'var(--fg-3)' }}>×</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    aria-label={`Precio de ${l.producto.nombre}`}
                    value={l.precioTexto ?? String(l.precioUnitario)}
                    onChange={e => {
                      // Texto libre para poder escribir "12." o "12,50"; el número se toma de lo válido
                      const t = e.target.value.replace(/[^0-9.,]/g, '');
                      const n = Number(t.replace(',', '.'));
                      updateLine(l.producto.id, { precioTexto: t, precioUnitario: Number.isFinite(n) ? n : 0 });
                    }}
                    onBlur={() => updateLine(l.producto.id, { precioTexto: undefined })}
                    style={{ width: 80, padding: '2px 6px', fontSize: 'var(--text-xs)', border: '1px solid var(--border)', borderRadius: 4 }}
                  />
                  {l.producto.exento ? (
                    <span
                      title="Servicio exento de IVA: se cobra el valor neto, sin el 13 %."
                      style={{
                        padding: '2px 8px', fontSize: 'var(--text-xs)', fontWeight: 600,
                        borderRadius: 'var(--r-pill)', background: 'var(--warning-bg, var(--surface-3))',
                        color: 'var(--warning-text, var(--fg-2))', whiteSpace: 'nowrap',
                      }}
                    >
                      Exento de IVA
                    </span>
                  ) : tipoDte !== 'fse' && (
                    <select
                      aria-label={`IVA de ${l.producto.nombre}`}
                      value={l.modo ?? (tipoDte === 'fcf' ? 'con_iva' : 'mas_iva')}
                      onChange={e => updateLine(l.producto.id, { modo: e.target.value as 'mas_iva' | 'con_iva' })}
                      title="¿El precio que escribiste ya incluye el IVA o se le suma?"
                      style={{ padding: '2px 4px', fontSize: 'var(--text-xs)', border: '1px solid var(--border)', borderRadius: 4 }}
                    >
                      <option value="mas_iva">+ IVA</option>
                      <option value="con_iva">IVA incl.</option>
                    </select>
                  )}
                  <span style={{ marginLeft: 'auto', fontWeight: 600 }}>
                    {fmt(l.cantidad * (dteLines.find(x => x.producto.id === l.producto.id)?.precioUnitario ?? l.precioUnitario))}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Totales */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--text-sm)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ color: 'var(--fg-3)' }}>
              {tipoDte === 'fcf' ? 'Subtotal (IVA incl.)' : 'Subtotal'}
            </span>
            <span>{fmt(totals.subtotal)}</span>
          </div>
          {tipoDte !== 'fse' && totals.iva > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--fg-3)' }}>
                {tipoDte === 'fcf' ? 'IVA (implícito)' : 'IVA 13%'}
              </span>
              <span style={{ color: tipoDte === 'fcf' ? 'var(--fg-3)' : 'var(--success-text)' }}>
                {fmt(totals.iva)}
              </span>
            </div>
          )}
          {totals.exento > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--fg-3)' }}>Exento de IVA</span>
              <span>{fmt(totals.exento)}</span>
            </div>
          )}
          <div style={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'baseline',
            paddingTop: 10, marginTop: 4, borderTop: '1px dashed var(--border-strong)',
          }}>
            <span style={{ fontWeight: 600, fontSize: 15 }}>Total</span>
            <span className="num" style={{ fontSize: 28, fontWeight: 600, letterSpacing: '-0.03em' }}>{fmt(totals.total)}</span>
          </div>
        </div>

        {/* Próximo consecutivo: leído del SoT (dte-service /correlativos/peek).
            NO se predice localmente. Si el tipo no está sembrado, el panel
            muestra bloqueo en rojo y `canEmit` queda en false. */}
        <div style={{
          display: 'flex', flexDirection: 'column', gap: 4,
          fontSize: 'var(--text-xs)', color: 'var(--fg-3)',
          padding: 'var(--s-2)',
          background: seedReady ? 'var(--surface-2)' : 'var(--danger-bg, #fee2e2)',
          border: seedReady ? 'none' : '1px solid var(--danger-border, #fca5a5)',
          borderRadius: 'var(--r-md)',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Próximo consecutivo ({tipoDte.toUpperCase()}) — SoT dte-service</span>
            <code style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--fg-2)' }}>
              {proximoAuto !== null ? String(proximoAuto).padStart(15, '0') : '—'}
            </code>
          </div>
          {!seedReady && (
            <div style={{ fontSize: 11, color: 'var(--danger-fg, #991b1b)', fontWeight: 600 }}>
              {correlativoError
                ? `No se pudo leer correlativo: ${correlativoError}`
                : `Tipo ${tipoDteToCodigo(tipoDte)} NO está sembrado — emisión bloqueada. Andá a la pestaña Correlativos y sembrá el último consecutivo histórico.`}
            </div>
          )}
          {seedReady && (
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <span style={{ fontSize: 10 }}>Override (vacío = auto, server valida):</span>
              <input
                type="number"
                min={1}
                placeholder={proximoAuto !== null ? String(proximoAuto) : ''}
                value={consecutivoOverride}
                onChange={e => setConsecutivoOverride(e.target.value)}
                style={{ flex: 1, padding: '2px 6px', border: '1px solid var(--border)', borderRadius: 4, fontSize: 10 }}
              />
            </div>
          )}
          <div style={{ fontSize: 10, color: 'var(--fg-4)' }}>
            Sembrar / corregir el último consecutivo en pestaña <strong>Correlativos</strong>.
          </div>
        </div>

        {fcfAContribuyente && (
          <div className="banner banner-warning" style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 'var(--text-sm)' }}>
            <strong>{cliente!.nombre} tiene NRC: normalmente se le emite Crédito Fiscal (CCF).</strong>
            <span>Vas a emitir una <strong>Factura de Consumidor Final</strong>: no le da crédito fiscal y queda en ventas al consumidor.</span>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <Button size="sm" onClick={() => { setTipoDte('ccf'); setResult(null); setError(null); }}>Cambiar a CCF</Button>
              <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
                <input type="checkbox" checked={fcfConfirmada} onChange={e => setFcfConfirmada(e.target.checked)} />
                Sí, emitir factura de consumidor
              </label>
            </div>
          </div>
        )}

        <Button
          onClick={prefacturaMode ? guardarPrefactura : emit}
          disabled={prefacturaMode ? cart.length === 0 : !canEmit}
          leading={<Icon name={prefacturaMode ? 'file-text' : 'upload'} size={15} />}
          style={{ width: '100%', justifyContent: 'center' }}
        >
          {prefacturaMode
            ? `Guardar prefactura · ${fmt(totals.total)}`
            : emitting
              ? 'Emitiendo…'
              : `Emitir ${{ fcf: 'Factura Consumidor (FCF)', ccf: 'Crédito Fiscal (CCF)', fse: 'Sujeto Excluido (FSE)', nc: 'Nota de Crédito (NC)' }[tipoDte] ?? tipoDte.toUpperCase()} · ${fmt(totals.total)}`}
        </Button>

        {prefacturaGuardada && (
          <div className="banner banner-success" style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' }}>
            <div><Icon name="check" size={14} /> Prefactura guardada en <strong>Ventas pendientes de emitir</strong>. No se transmitió al MH.</div>
            <Button
              size="sm"
              variant="secondary"
              leading={<Icon name="download" size={13} />}
              onClick={async () => {
                try {
                  const company = await api.get<{ emisor: EmisorCompany | null }>('/v2/company');
                  const cli = prefacturaGuardada.cliente;
                  await downloadPrefacturaPdf({
                    tipo: cli?.nrc?.trim() ? 'ccf' : 'fcf',
                    snapshot: prefacturaGuardada.snapshot,
                    cliente: cli,
                    emisor: emisorToPdf(company.emisor),
                    fecha: new Date().toISOString().slice(0, 10),
                  });
                } catch (e) {
                  setError({ message: e instanceof Error ? e.message : 'No se pudo generar el PDF' });
                }
              }}
            >
              Descargar PDF (sin sello)
            </Button>
          </div>
        )}

        {/* Estado dte-service */}
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          fontSize: 'var(--text-xs)', color: 'var(--fg-3)',
          paddingTop: 'var(--s-2)', borderTop: '1px solid var(--border)',
        }}>
          <span>
            <Icon name="cloud" size={11} style={{ marginRight: 4 }} />
            {env.dteServiceUrl}
          </span>
          <button
            onClick={checkService}
            style={{ background: 'none', border: 'none', color: 'var(--brand-primary-700)', cursor: 'pointer', fontSize: 'var(--text-xs)' }}
          >
            {serviceStatus === null
              ? 'verificar'
              : serviceStatus.ok
                ? `✓ ${serviceStatus.mhEnv}`
                : '✗ no responde'}
          </button>
        </div>

        {/* Resultado / errores */}
        {result && (
          <div className="banner banner-success" style={{ fontSize: 'var(--text-xs)' }}>
            <Icon name="check" size={14} />
            <div>
              <strong>{result.estado}</strong> — sello {result.selloRecibido?.slice(0, 16)}…
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, marginTop: 2 }}>
                {result.numeroControl}
              </div>
            </div>
          </div>
        )}
        {error && (
          <div className="banner banner-danger" style={{ fontSize: 'var(--text-xs)' }}>
            <Icon name="alert" size={14} />
            <div>
              <strong>{error.message}</strong>
              {error.details && error.details.length > 0 && (
                <ul style={{ margin: '4px 0 0 16px', padding: 0 }}>
                  {error.details.slice(0, 5).map((d, i) => (
                    <li key={i} style={{ fontSize: 10 }}>{d}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>

      {postEmit && (
        <PostEmitModal
          correoEnviado={correoEnviado}
          pdfData={postEmit.pdfData}
          receptorEmail={postEmit.receptorEmail}
          receptorNombre={postEmit.receptorNombre}
          emisorNombre={postEmit.pdfData.emisor.nombreComercial || postEmit.pdfData.emisor.nombre}
          onClose={() => { setPostEmit(null); setCorreoEnviado(null); }}
        />
      )}
      {showClienteModal && (
        <Modal
          title="Agregar cliente"
          onClose={() => setShowClienteModal(false)}
          onSave={saveCliente}
          saveDisabled={!clienteFormValid}
          saveLabel="Guardar cliente"
        >
          {/* Toggle Consumidor / Contribuyente */}
          <div style={{ display: 'flex', gap: 6, marginBottom: 'var(--s-3)' }}>
            <button
              type="button"
              onClick={() => setClienteForm(p => ({ ...p, tipo: 'consumidor' }))}
              style={{
                flex: 1, padding: '10px 12px',
                background: clienteForm.tipo === 'consumidor' ? 'var(--brand-primary-700)' : 'var(--surface-2)',
                color: clienteForm.tipo === 'consumidor' ? '#fff' : 'var(--fg-2)',
                border: '1px solid ' + (clienteForm.tipo === 'consumidor' ? 'var(--brand-primary-700)' : 'var(--border)'),
                borderRadius: 'var(--r-md)',
                cursor: 'pointer',
                fontSize: 'var(--text-sm)', fontWeight: 600,
                textAlign: 'left',
              }}
            >
              <div>Cliente Consumidor</div>
              <div style={{ fontSize: 10, fontWeight: 400, marginTop: 2, opacity: 0.85 }}>
                Persona individual · DUI · sólo FCF
              </div>
            </button>
            <button
              type="button"
              onClick={() => setClienteForm(p => ({ ...p, tipo: 'contribuyente' }))}
              style={{
                flex: 1, padding: '10px 12px',
                background: clienteForm.tipo === 'contribuyente' ? 'var(--brand-primary-700)' : 'var(--surface-2)',
                color: clienteForm.tipo === 'contribuyente' ? '#fff' : 'var(--fg-2)',
                border: '1px solid ' + (clienteForm.tipo === 'contribuyente' ? 'var(--brand-primary-700)' : 'var(--border)'),
                borderRadius: 'var(--r-md)',
                cursor: 'pointer',
                fontSize: 'var(--text-sm)', fontWeight: 600,
                textAlign: 'left',
              }}
            >
              <div>Cliente Contribuyente</div>
              <div style={{ fontSize: 10, fontWeight: 400, marginTop: 2, opacity: 0.85 }}>
                Empresa con NRC · NIT · CCF/FCF
              </div>
            </button>
          </div>

          <Field label="Nombre / Razón social *">
            <Input
              type="text"
              placeholder={clienteForm.tipo === 'consumidor' ? 'Juan Pérez' : 'ACME, S.A. de C.V.'}
              value={clienteForm.nombre}
              onChange={e => setClienteForm(p => ({ ...p, nombre: e.target.value }))}
              autoFocus
            />
          </Field>

          {clienteForm.tipo === 'consumidor' ? (
            <>
              <div className="two-col">
                <Field label="DUI">
                  <Input
                    type="text"
                    placeholder="12345678-9"
                    value={clienteForm.dui}
                    onChange={e => setClienteForm(p => ({ ...p, dui: e.target.value }))}
                  />
                </Field>
                <Field label="NIT (alternativo)">
                  <Input
                    type="text"
                    placeholder="0614-…"
                    value={clienteForm.nit}
                    onChange={e => setClienteForm(p => ({ ...p, nit: e.target.value }))}
                  />
                </Field>
              </div>
              <div className="two-col">
                <Field label="Correo">
                  <Input
                    type="email"
                    placeholder="cliente@ejemplo.sv"
                    value={clienteForm.email}
                    onChange={e => setClienteForm(p => ({ ...p, email: e.target.value }))}
                  />
                </Field>
                <Field label="Teléfono">
                  <Input
                    type="text"
                    value={clienteForm.telefono}
                    onChange={e => setClienteForm(p => ({ ...p, telefono: e.target.value }))}
                  />
                </Field>
              </div>
              <div style={{
                fontSize: 'var(--text-xs)', color: 'var(--fg-3)',
                background: 'var(--surface-2)', padding: 8, borderRadius: 'var(--r-md)',
              }}>
                Un consumidor sólo puede recibir <strong>FCF</strong>. Si necesitas emitirle un CCF,
                guárdalo como <em>Cliente Contribuyente</em> con NIT y NRC.
              </div>
            </>
          ) : (
            <>
              <div className="two-col">
                <Field label="NIT *">
                  <Input
                    type="text"
                    placeholder="0614-010190-001-2"
                    value={clienteForm.nit}
                    onChange={e => setClienteForm(p => ({ ...p, nit: e.target.value }))}
                  />
                </Field>
                <Field label="NRC *">
                  <Input
                    type="text"
                    placeholder="123456-7"
                    value={clienteForm.nrc}
                    onChange={e => setClienteForm(p => ({ ...p, nrc: e.target.value }))}
                  />
                </Field>
              </div>
              <div className="two-col">
                <ActividadField required codigo={clienteForm.codActividad} descripcion={clienteForm.giro}
                  onChange={(codActividad, giro) => setClienteForm(p => ({ ...p, codActividad, giro }))} />
              </div>

              <div className="two-col">
                <Field label="Departamento (CAT-012) *">
                  <Select
                    value={clienteForm.departamento}
                    onChange={e => {
                      const nuevoDept = e.target.value;
                      // Reset del municipio al cambiar de depto — los códigos
                      // de municipio son únicos sólo dentro del departamento.
                      const munis = getMunicipiosFor(nuevoDept);
                      setClienteForm(p => ({
                        ...p,
                        departamento: nuevoDept,
                        municipio: munis[0]?.codigo ?? '',
                      }));
                    }}
                  >
                    {DEPARTAMENTOS.map(d => (
                      <option key={d.codigo} value={d.codigo}>
                        {d.codigo} — {d.nombre}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Municipio (CAT-013) *">
                  <Select
                    value={clienteForm.municipio}
                    onChange={e => setClienteForm(p => ({ ...p, municipio: e.target.value }))}
                  >
                    {getMunicipiosFor(clienteForm.departamento).map(m => (
                      <option key={m.codigo} value={m.codigo}>
                        {m.codigo} — {m.nombre}
                      </option>
                    ))}
                    {getMunicipiosFor(clienteForm.departamento).length === 0 && (
                      <option value="">— Selecciona depto. primero —</option>
                    )}
                  </Select>
                </Field>
              </div>

              <Field label="Dirección (calle, colonia, número) *">
                <Input
                  type="text"
                  placeholder="Col. Escalón, Calle Los Almendros #15"
                  value={clienteForm.direccion}
                  onChange={e => setClienteForm(p => ({ ...p, direccion: e.target.value }))}
                />
              </Field>
              <div className="two-col">
                <Field label="Correo *">
                  <Input
                    type="email"
                    placeholder="cliente@empresa.sv"
                    value={clienteForm.email}
                    onChange={e => setClienteForm(p => ({ ...p, email: e.target.value }))}
                  />
                </Field>
                <Field label="Teléfono">
                  <Input
                    type="text"
                    value={clienteForm.telefono}
                    onChange={e => setClienteForm(p => ({ ...p, telefono: e.target.value }))}
                  />
                </Field>
              </div>
              <div style={{
                fontSize: 'var(--text-xs)', color: 'var(--fg-3)',
                background: 'var(--surface-2)', padding: 8, borderRadius: 'var(--r-md)',
              }}>
                Los campos marcados con <strong>*</strong> son los que el MH exige para emitir CCF.
                {clienteForm.tipo === 'contribuyente' && faltantesCcf(clienteForm).length > 0
                  && <> Falta: {faltantesCcf(clienteForm).join(', ')}.</>}
              </div>
            </>
          )}
        </Modal>
      )}
    </div>
  );
}

/**
 * Fecha de la venta = la fecha de emisión firmada en el DTE (la que registró el MH).
 * Respaldo: fecha local de El Salvador (nunca UTC: de noche ya sería el día siguiente).
 */
function fechaDelDte(jws?: string | null): string {
  const f = (dteFromJws(jws ?? undefined)?.identificacion as { fecEmi?: string } | undefined)?.fecEmi;
  if (f && /^\d{4}-\d{2}-\d{2}$/.test(f)) return f;
  const hoy = new Date();
  return `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
}

/* ─────────────────────── Modal Post-Emit ─────────────────────── */

interface PostEmitModalProps {
  correoEnviado?: string | null;
  pdfData: PdfData;
  receptorEmail: string | null;
  receptorNombre: string;
  emisorNombre: string;
  onClose: () => void;
}

function PostEmitModal({ correoEnviado, pdfData, receptorEmail, receptorNombre, emisorNombre, onClose }: PostEmitModalProps) {
  async function imprimirTicket(): Promise<void> {
    await downloadDteTicket(pdfData, { mode: 'print' });
  }

  const autoCorreo = usesTenantDteApi();
  async function enviarEImprimir(): Promise<void> {
    if (!receptorEmail) return;
    // 1) Descarga el PDF Carta para que el usuario lo adjunte al correo manualmente
    //    (mailto: no soporta attachments — limitación del protocolo).
    await downloadDtePdf(pdfData);
    // 2) Abre el cliente de correo con asunto + cuerpo pre-llenados, incluyendo
    //    la URL de consulta pública del MH para que el cliente pueda verificar.
    const consultaUrl = `https://admin.factura.gob.sv/consultaPublica?ambiente=${pdfData.ambiente}&codGen=${pdfData.codigoGeneracion}&fechaEmi=${pdfData.fecha}`;
    const subject = `Su Factura Electrónica · ${pdfData.numeroControl}`;
    const body = [
      `Estimado/a ${receptorNombre},`,
      '',
      `Adjuntamos su Documento Tributario Electrónico (DTE) emitido por ${emisorNombre}.`,
      '',
      `Total: $${pdfData.totales.total.toFixed(2)}`,
      `Número de Control: ${pdfData.numeroControl}`,
      `Código de Generación: ${pdfData.codigoGeneracion}`,
      `Sello recibido por MH: ${pdfData.selloRecibido ?? '(pendiente)'}`,
      '',
      `Puede verificar la autenticidad de este DTE directamente en el portal del Ministerio de Hacienda:`,
      consultaUrl,
      '',
      `El PDF de la factura se descargó en su navegador — por favor adjúntelo a este correo antes de enviar.`,
      '',
      `Gracias por su preferencia.`,
      '',
      `— ${emisorNombre}`,
    ].join('\n');
    const mailto = `mailto:${receptorEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    window.location.href = mailto;
    // 3) Imprime el ticket térmico
    await downloadDteTicket(pdfData, { mode: 'print' });
  }

  return (
    <Modal title="DTE emitido exitosamente" onClose={onClose}>
      <div style={{
        background: 'var(--success-bg, #e6f7e9)',
        border: '1px solid var(--success-border, #28a745)',
        borderRadius: 'var(--r-md)',
        padding: 'var(--s-3) var(--s-4)',
        marginBottom: 'var(--s-4)',
        display: 'flex', alignItems: 'center', gap: 'var(--s-3)',
      }}>
        <Icon name="check" size={20} style={{ color: 'var(--success-text)' }} />
        <div style={{ fontSize: 'var(--text-sm)' }}>
          <strong>PROCESADO</strong> por el MH.
          <span style={{ color: 'var(--fg-3)', marginLeft: 6 }}>
            Sello {pdfData.selloRecibido?.slice(0, 16)}…
          </span>
        </div>
      </div>

      <div style={{ fontSize: 'var(--text-sm)', marginBottom: 'var(--s-4)', display: 'grid', gap: 6 }}>
        <PostEmitRow k="Tipo" v={pdfData.tipo.toUpperCase()} />
        <PostEmitRow k="Núm. Control" v={pdfData.numeroControl} mono />
        <PostEmitRow k="Receptor" v={receptorNombre} />
        <PostEmitRow k="Total" v={`$${pdfData.totales.total.toFixed(2)}`} strong />
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-2)' }}>
        <Button onClick={imprimirTicket} leading={<Icon name="receipt" size={15} />}>
          Imprimir Ticket
        </Button>
        {!autoCorreo && <Button
          onClick={enviarEImprimir}
          disabled={!receptorEmail}
          variant="secondary"
          leading={<Icon name="upload" size={15} />}
          title={receptorEmail ?? 'El cliente no tiene correo registrado'}
        >
          {receptorEmail ? `Enviar a ${receptorEmail} e Imprimir` : 'Enviar e Imprimir (sin correo)'}
        </Button>}
      </div>

      {autoCorreo && (
        <div style={{ fontSize: 'var(--text-sm)', marginTop: 'var(--s-3)', textAlign: 'center',
          color: correoEnviado?.startsWith('✓') ? 'var(--success-text)' : 'var(--fg-3)' }}>
          {correoEnviado ?? (receptorEmail ? `Enviando el PDF y el JSON a ${receptorEmail}…` : 'Enviando por correo…')}
        </div>
      )}

      {!autoCorreo && !receptorEmail && (
        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--fg-3)', marginTop: 'var(--s-3)', textAlign: 'center' }}>
          Para enviar por correo, agrega el email al cliente en Contribuyentes.
        </div>
      )}
    </Modal>
  );
}

function PostEmitRow({ k, v, mono, strong }: { k: string; v: string; mono?: boolean; strong?: boolean }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
      <span style={{ color: 'var(--fg-3)' }}>{k}</span>
      <span style={{
        fontFamily: mono ? 'var(--font-mono)' : undefined,
        fontWeight: strong ? 700 : 400,
        fontSize: mono ? 11 : undefined,
      }}>{v}</span>
    </div>
  );
}
