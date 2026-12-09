import { useMemo, useState } from 'react';
import { vigentes, esVigente, esPrefactura } from '@/lib/utils/vigentes';
import { KpiCard } from '@/components/ui/KpiCard';
import { Button } from '@/components/ui/Button';
import { MONTHS } from '@/config/constants';
import { useDataStore } from '@/stores/data.store';
import { usePeriodStore } from '@/stores/period.store';
import { computeTaxSummary } from '@/lib/utils/tax';
import { anualDeMensual, estimarRentaAnual, TABLA_MENSUAL_DEFAULT } from '@/lib/utils/renta-anual';
import { fmt, num, inPeriod, matchesPeriod } from '@/lib/utils/format';
import { Link } from 'react-router-dom';

export function DashboardPage() {
  const data = useDataStore(s => s.data);
  const { mode, month, year } = usePeriodStore();

  const summary = useMemo(
    () => computeTaxSummary({ ...data, month, year, mode }),
    [data, month, year, mode],
  );

  // En modo "Mes": chart de los últimos 6 meses.
  // En modo "Año": chart de los 12 meses del año seleccionado.
  const monthsData = useMemo(() => {
    if (mode === 'annual') {
      return Array.from({ length: 12 }, (_, mi) => {
        const vc = vigentes(data.ventasConsumidor).filter(r => inPeriod(r.fecha, mi, year)).reduce((s, r) => s + num(r.monto), 0);
        const vt = vigentes(data.ventasContribuyente).filter(r => inPeriod(r.fecha, mi, year)).reduce((s, r) => s + num(r.gravado) + num(r.exento), 0);
        const { cp, fin } = splitCompras(data.compras.filter(r => inPeriod(r.fecha, mi, year)));
        return { label: MONTHS[mi].slice(0, 3), total: vc + vt, cp, fin };
      });
    }
    return Array.from({ length: 6 }, (_, i) => {
      const offset = month - 5 + i;
      const mi = ((offset % 12) + 12) % 12;
      const yi = year + Math.floor(offset / 12);
      const vc = vigentes(data.ventasConsumidor).filter(r => inPeriod(r.fecha, mi, yi)).reduce((s, r) => s + num(r.monto), 0);
      const vt = vigentes(data.ventasContribuyente).filter(r => inPeriod(r.fecha, mi, yi)).reduce((s, r) => s + num(r.gravado) + num(r.exento), 0);
      const { cp, fin } = splitCompras(data.compras.filter(r => inPeriod(r.fecha, mi, yi)));
      return { label: MONTHS[mi].slice(0, 3), total: vc + vt, cp, fin };
    });
  }, [data, month, year, mode]);
  const renta = useMemo(() => mode === 'annual'
    ? estimarRentaAnual({ ...data, year, tablaAnual: anualDeMensual(TABLA_MENSUAL_DEFAULT) })
    : null, [data, year, mode]);
  const maxVal = Math.max(...monthsData.map(d => Math.max(d.total, d.cp + d.fin)), 1);
  const finMes = useMemo(() => splitCompras(data.compras.filter(r => mode === 'annual'
    ? (r.fecha ?? '').startsWith(String(year)) : inPeriod(r.fecha, month, year))), [data, month, year, mode]);

  // Documentos invalidados del período: siguen listados pero no suman.
  const invalidadas = useMemo(() => {
    const inP = (f: string) => matchesPeriod(f, mode, month, year);
    const vc = data.ventasConsumidor.filter(r => inP(r.fecha) && !esVigente(r) && !esPrefactura(r));
    const vt = data.ventasContribuyente.filter(r => inP(r.fecha) && !esVigente(r) && !esPrefactura(r));
    return { count: vc.length + vt.length, monto: vc.reduce((s, r) => s + num(r.monto), 0) + vt.reduce((s, r) => s + num(r.gravado) + num(r.exento), 0) };
  }, [data, month, year, mode]);

  const periodLabel = mode === 'annual' ? `Año ${year}` : `${MONTHS[month]} ${year}`;
  const deadline = mode === 'monthly' ? declarationDeadline(month, year) : null;
  const ivaPagar = Math.max(summary.ivaNeto, 0);
  const total = summary.totalDeclarar;
  const [whole, cents] = fmt(total).split('.');
  const ivaShare = total > 0 ? (ivaPagar / total) * 100 : 0;

  const steps: Array<{ state: 'ok' | 'warn' | 'todo'; label: string; meta?: string; to?: string; cta?: string }> = [
    summary.countVc + summary.countVt > 0
      ? { state: 'ok', label: 'Ventas registradas', meta: `${summary.countVc + summary.countVt} documentos` }
      : { state: 'todo', label: 'Registrar o sincronizar ventas', to: '/consumidor', cta: 'Ir' },
    summary.countCp > 0
      ? { state: 'ok', label: 'Compras registradas', meta: fmt(summary.totalCompras) }
      : { state: 'todo', label: 'Registrar compras del período', to: '/compras', cta: 'Ir' },
    invalidadas.count > 0
      ? { state: 'warn', label: `${invalidadas.count} ${invalidadas.count === 1 ? 'documento invalidado' : 'documentos invalidados'} por revisar`, to: '/consumidor', cta: 'Revisar' }
      : { state: 'ok', label: 'Sin documentos invalidados' },
    { state: 'todo', label: 'Generar anexos y libros de IVA', to: '/csv', cta: 'Abrir' },
    { state: 'todo', label: deadline ? `Presentar F-07 y F-14 · ${deadline.label}` : 'Presentar declaraciones del año' },
  ];
  const done = steps.filter(st => st.state === 'ok').length;

  return (
    <div>
      <div className="page-head">
        <div className="page-head-text">
          <div className="chip-row">
            <span className="badge badge-success"><span className="badge-dot" />Período {mode === 'annual' ? 'anual' : 'mensual'}</span>
            {deadline && (
              <span className="badge badge-warning">F-07 y F-14 vencen el {deadline.label}{deadline.daysLeft >= 0 ? ` · faltan ${deadline.daysLeft} días` : ''}</span>
            )}
          </div>
          <h1 className="page-title">{periodLabel}</h1>
        </div>
        <div className="page-actions">
          <Link to="/csv" className="btn btn-secondary">Exportar anexos</Link>
          <Link to="/fiscal" className="btn btn-primary">Ver posición fiscal →</Link>
        </div>
      </div>

      <div className="hero-grid">
        <section className="hero-card" aria-labelledby="h-total">
          <div className="hero-top">
            <div>
              <h2 id="h-total" className="hero-label">Total a declarar · IVA + pago a cuenta</h2>
              <div className="hero-value">{whole}<span className="cents">.{cents}</span></div>
            </div>
            <div className="hero-side">
              <div><span>IVA a pagar</span><strong>{fmt(ivaPagar)}</strong></div>
              <div><span>Pago a cuenta 1.75%</span><strong>{fmt(summary.pagoACuenta)}</strong></div>
            </div>
          </div>
          <div className="hero-bar" role="img" aria-label={`IVA ${ivaShare.toFixed(0)} %, pago a cuenta ${(100 - ivaShare).toFixed(0)} %`}>
            {total > 0 ? (
              <>
                {ivaPagar > 0 && <span style={{ flex: `${ivaShare} 1 0`, background: '#34D399' }} />}
                {summary.pagoACuenta > 0 && <span style={{ flex: `${100 - ivaShare} 1 0`, background: '#FBBF24' }} />}
              </>
            ) : <span style={{ flex: 1, background: 'var(--ink-3)' }} />}
          </div>
          <div className="hero-eq">
            <span className="term"><small>Débito</small><b>{fmt(summary.ivaDebito)}</b></span>
            <span className="op" aria-hidden="true">−</span>
            <span className="term"><small>Crédito</small><b>{fmt(summary.ivaCredito)}</b></span>
            <span className="op" aria-hidden="true">=</span>
            <span className="term"><small style={{ color: '#6EE7B7' }}>IVA</small><b>{fmt(ivaPagar)}</b></span>
            <span className="op" aria-hidden="true">+</span>
            <span className="term"><small style={{ color: '#FCD34D' }}>Pago a cuenta</small><b>{fmt(summary.pagoACuenta)}</b></span>
          </div>
        </section>

        <section className="card" aria-labelledby="h-check" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <h2 id="h-check" className="card-title">Lista para declarar</h2>
            <span className="num" style={{ fontSize: 13, color: 'var(--fg-3)', fontWeight: 500 }}>{done} de {steps.length}</span>
          </div>
          <div className="progress-steps" aria-hidden="true">
            {steps.map((st, i) => <span key={i} className={st.state === 'todo' ? '' : st.state} />)}
          </div>
          <ul className="checklist">
            {steps.map((st, i) => (
              <li key={i} className={st.state === 'ok' ? '' : st.state}>
                <span className={`check-ico ${st.state}`} aria-hidden="true">{st.state === 'ok' ? '✓' : st.state === 'warn' ? '!' : ''}</span>
                <span>{st.label}</span>
                {st.meta && <span className="check-meta">{st.meta}</span>}
                {st.to && <Link to={st.to} className="check-meta" style={{ color: 'var(--brand-primary-700)', fontWeight: 600 }}>{st.cta}</Link>}
              </li>
            ))}
          </ul>
        </section>
      </div>

      <div className="kpi-grid">
        <KpiCard
          label="Ventas totales" tag="Gravadas" tagTone="info"
          value={fmt(summary.totalVentas)}
          spark={monthsData.map(d => d.total)} sparkColor="var(--data-1)"
          hint={`Consumidor ${fmt(summary.totalVentasConsumidor)} · Contribuyente ${fmt(summary.totalVentasContribuyente)}`}
        />
        <KpiCard
          label="Total compras" tag="Con IVA" tagTone="warning"
          value={fmt(summary.totalCompras)}
          spark={monthsData.map(d => d.cp + d.fin)} sparkColor="var(--data-2)"
          hint={finMes.fin > 0
            ? `Compras ${fmt(finMes.cp)} · Gasto financiero ${fmt(finMes.fin)}`
            : `${summary.countCp} registros en el período`}
        />
        <KpiCard
          label="IVA débito" tag="13%" tagTone="danger" tone="danger"
          value={fmt(summary.ivaDebito)}
          hint="13% sobre ventas gravadas"
        />
        <KpiCard
          label="IVA crédito" tag="Acreditable" tagTone="success" tone="success"
          value={fmt(summary.ivaCredito)}
          hint="De compras con CCF registradas"
        />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))', gap: 'var(--s-4)', marginBottom: 'var(--s-4)' }}>
        <div className="chart-wrap" style={{ gridColumn: 'span 2' }}>
          <div className="card-head" style={{ marginBottom: 'var(--s-5)' }}>
            <h2 className="card-title">Ventas vs. compras · {mode === 'annual' ? `12 meses ${year}` : 'últimos 6 meses'}</h2>
            <div className="chart-legend" style={{ marginTop: 0 }}>
              <div className="legend-item"><div className="legend-dot" style={{ background: 'var(--data-1)' }} />Ventas</div>
              <div className="legend-item"><div className="legend-dot" style={{ background: 'var(--data-2)' }} />Compras</div>
              {monthsData.some(d => d.fin > 0) && <div className="legend-item"><div className="legend-dot" style={{ background: 'var(--data-3)' }} />Gasto financiero</div>}
            </div>
          </div>
          <div className="bar-chart" role="img" aria-label="Ventas frente a compras por mes">
            {monthsData.map((d, i) => (
              <div className={`bar-group${mode === 'monthly' && i === monthsData.length - 1 ? ' current' : ''}`} key={i}>
                <div className="bars">
                  <div className="bar" title={`Ventas: ${fmt(d.total)}`} style={{ height: `${(d.total / maxVal) * 170}px`, background: 'var(--data-1)' }} />
                  {/* Compras apiladas: gasto financiero arriba, en otro color */}
                  <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'flex-end' }} title={`Compras: ${fmt(d.cp)} · Gasto financiero: ${fmt(d.fin)}`}>
                    {d.fin > 0 && <div className="bar" style={{ height: `${(d.fin / maxVal) * 170}px`, background: 'var(--data-3)', borderRadius: d.cp > 0 ? '4px 4px 0 0' : undefined }} />}
                    {(d.cp > 0 || d.fin === 0) && <div className="bar" style={{ height: `${(d.cp / maxVal) * 170}px`, background: 'var(--data-2)', borderRadius: d.fin > 0 ? 0 : undefined }} />}
                  </div>
                </div>
                <div className="bar-label">{d.label}</div>
              </div>
            ))}
          </div>
          <div style={{ height: 30 }} />
        </div>

        <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }} aria-labelledby="h-alerts">
          <h2 id="h-alerts" className="card-title" style={{ marginBottom: 4 }}>Para tu atención</h2>
          {invalidadas.count > 0 && (
            <Link to="/consumidor" className="notice warn">
              <span className="notice-kicker">Ventas</span>
              <span>{invalidadas.count} {invalidadas.count === 1 ? 'documento fue invalidado' : 'documentos fueron invalidados'} ante el MH por <strong className="num">{fmt(invalidadas.monto)}</strong>. Se listan pero no suman.</span>
            </Link>
          )}
          {finMes.fin > 0 && (
            <Link to="/contabilidad/compras" className="notice info">
              <span className="notice-kicker">Compras</span>
              <span>El gasto financiero (<strong className="num">{fmt(finMes.fin)}</strong>) no genera crédito fiscal: se excluye del IVA crédito.</span>
            </Link>
          )}
          {summary.ventasConRetencion > 0 && (
            <div className="notice ok">
              <span className="notice-kicker">Renta</span>
              <span>{summary.countVtConRetencion} CCF con retención (<strong className="num">{fmt(summary.ventasConRetencion)}</strong>) quedan fuera del 1.75%.</span>
            </div>
          )}
          <Link to="/facturacion" className="notice ok">
            <span className="notice-kicker">Facturación</span>
            <span>Emití FCF, CCF o FSE directo a Hacienda desde el punto de venta.</span>
          </Link>
        </section>
      </div>

      <div className="tax-card" style={{ marginBottom: 'var(--s-4)' }}>
        <div className="tax-card-title">Desglose de impuestos · {periodLabel}</div>
        <TaxRow label="Ventas al consumidor (gravadas)" sub={`Factura electrónica · ${summary.countVc} registros · sin el 13 % incluido`} value={fmt(summary.totalVentasConsumidorGravado)} />
        {summary.totalVentasConsumidorExento > 0 && (
          <TaxRow label="Ventas al consumidor (exentas)" sub="Ítems exentos de IVA · no generan débito" value={fmt(summary.totalVentasConsumidorExento)} />
        )}
        <TaxRow label="Ventas al contribuyente (gravadas)" sub={`CCF · ${summary.countVt} registros`} value={fmt(summary.totalVentasContribuyenteGravado)} />
        <TaxRow label="IVA débito (13%)" sub="13 % incluido en las facturas + 13 % de los CCF · sin invalidadas" value={fmt(summary.ivaDebito)} variant="debit" />
        <TaxRow label="IVA crédito fiscal" sub="De compras registradas" value={`− ${fmt(summary.ivaCredito)}`} variant="credit" />
        {summary.ventasConRetencion > 0 && (
          <>
            <TaxRow
              label="Ventas con retención de Renta"
              sub={`${summary.countVtConRetencion} CCF · excluidas del 1.75%`}
              value={`− ${fmt(summary.ventasConRetencion)}`}
              variant="credit"
            />
            <TaxRow
              label="Retención de Renta acumulada"
              sub="ISR ya pagado vía retención por clientes"
              value={fmt(summary.totalRetenidoRenta)}
            />
          </>
        )}
        <TaxRow
          label="Pago a cuenta (1.75%)"
          sub={summary.ventasConRetencion > 0
            ? `Sobre base ${fmt(summary.basePagoACuenta)} (ventas − ventas retenidas)`
            : 'Anticipo impuesto sobre renta'}
          value={fmt(summary.pagoACuenta)}
          variant="debit"
        />
        <div className="tax-total-row">
          <div className="tax-total-label">Total a declarar (IVA + pago a cuenta)</div>
          <div className="tax-total-value">{fmt(summary.totalDeclarar)}</div>
        </div>
      </div>

      {renta && (
        <div className="tax-card" style={{ marginBottom: 'var(--s-5)' }}>
          <div className="tax-card-title">Renta anual estimada {year} (F-11) — persona natural</div>
          <TaxRow label="Ingresos del año (sin IVA)" sub={`${renta.documentos.ventas} ventas · consumidor final sin el 13 % incluido`} value={fmt(renta.ingresos)} />
          <TaxRow label="Costos y gastos" sub={`${renta.documentos.compras} compras · sin el IVA acreditable (el de facturas 01 es costo)`} value={`− ${fmt(renta.costosGastos)}`} variant="credit" />
          <TaxRow label="Gastos financieros deducibles (intereses)"
            sub={`${renta.documentos.financieros} documentos de bancos y estados de cuenta${renta.gastosFinancierosNoDeducibles > 0 ? ` · ${fmt(renta.gastosFinancierosNoDeducibles)} marcados como no deducibles` : ''}`}
            value={`− ${fmt(renta.gastosFinancieros)}`} variant="credit" />
          {renta.gastosMedicos > 0 && (
            <TaxRow label="Gastos médicos (medicinas y doctores)"
              sub={`${renta.documentos.medicos} documentos de farmacias, médicos y hospitales · deducción personal (art. 33 LISR)`}
              value={`− ${fmt(renta.gastosMedicos)}`} variant="credit" />
          )}
          <TaxRow label="Renta neta imponible" value={fmt(renta.rentaNeta)} />
          <TaxRow label="Impuesto según tabla"
            sub={renta.tramo && renta.tramo.tasa > 0
              ? `${(renta.tramo.tasa * 100).toFixed(0)} % sobre el exceso de ${fmt(renta.tramo.sobreExceso)} + cuota fija ${fmt(renta.tramo.cuotaFija)}`
              : 'Tramo exento'}
            value={fmt(renta.impuesto)} variant="debit" />
          <TaxRow label="Retenciones de renta que te hicieron" sub={`10 % de tus ventas con retención (${fmt(renta.ventasConRetencion)}) · el cliente lo entera a Hacienda por ti`} value={`− ${fmt(renta.retenciones)}`} variant="credit" />
          <RetencionesClientes year={year} />
          <TaxRow label="Pago a cuenta del año (F-14, 1.75 %)" sub="Sobre las ventas sin retención, pagado cada mes" value={`− ${fmt(renta.pagoACuenta)}`} variant="credit" />
          <div className="tax-total-row">
            <div className="tax-total-label">{renta.aPagar >= 0 ? 'Impuesto estimado a pagar en la declaración anual' : 'Saldo estimado a tu favor (devolución)'}</div>
            <div className="tax-total-value">{fmt(Math.abs(renta.aPagar))}</div>
          </div>
          <div className="tax-row-sub" style={{ marginTop: 'var(--s-3)' }}>
            Estimación de apoyo con lo registrado en el sistema. Tabla anual = tabla mensual de retención vigente × 12. No incluye otras deducciones
            personales (colegiaturas, la deducción fija), planillas ni otros ingresos; los gastos médicos se deducen si son del país y con
            receta en el caso de las medicinas; los intereses solo son deducibles si el préstamo se usa en tu
            actividad. Confírmalo con tu contador antes de declarar.
          </div>
        </div>
      )}
    </div>
  );
}

function TaxRow({ label, sub, value, variant }: { label: string; sub?: string; value: string; variant?: 'credit' | 'debit' }) {
  return (
    <div className="tax-row">
      <div>
        <div className="tax-row-label">{label}</div>
        {sub && <div className="tax-row-sub">{sub}</div>}
      </div>
      <div className={`tax-row-value${variant ? ' ' + variant : ''}`}>{value}</div>
    </div>
  );
}

/** Compras del período separadas en compras normales y gasto financiero (intereses de bancos). */
function splitCompras(rows: Array<{ monto: string | number; metadata?: { categoria?: string; anulado?: boolean } }>): { cp: number; fin: number } {
  let cp = 0;
  let fin = 0;
  for (const r of rows) {
    if (r.metadata?.categoria === 'gasto_financiero') { if (!r.metadata?.anulado) fin += num(r.monto); }
    else cp += num(r.monto);
  }
  return { cp, fin };
}

/**
 * Clientes que retienen renta (10 % por servicios): la retención no viene en el
 * CCF, la aplica el cliente al pagar. Registrarla en cada venta la descuenta de la
 * base del pago a cuenta y la cuenta como anticipo en la declaración anual.
 */
function RetencionesClientes({ year }: { year: number }) {
  const ventas = useDataStore(s => s.data.ventasContribuyente);
  const patch = useDataStore(s => s.patch);
  const [busy, setBusy] = useState<string | null>(null);
  const clientes = useMemo(() => {
    const m = new Map<string, { nombre: string; n: number; base: number; conRet: number; ret: number }>();
    for (const v of ventas) {
      if (!(v.fecha ?? '').startsWith(String(year)) || (v.metadata as { anulado?: boolean } | undefined)?.anulado) continue;
      const k = (v.cliente || 'Sin nombre').trim().toUpperCase();
      const c = m.get(k) ?? { nombre: v.cliente || 'Sin nombre', n: 0, base: 0, conRet: 0, ret: 0 };
      const r = num(v.metadata?.retencionRenta ?? 0);
      c.n++; c.base += num(v.gravado) + num(v.exento);
      if (r > 0) { c.conRet++; c.ret += r; }
      m.set(k, c);
    }
    return [...m.entries()].sort((a, b) => b[1].base - a[1].base);
  }, [ventas, year]);
  if (!clientes.length) return null;

  const aplicar = async (key: string) => {
    setBusy(key);
    try {
      await patch(prev => ({
        ...prev,
        ventasContribuyente: prev.ventasContribuyente.map(v => {
          if (!(v.fecha ?? '').startsWith(String(year)) || (v.cliente || 'Sin nombre').trim().toUpperCase() !== key) return v;
          if (num(v.metadata?.retencionRenta ?? 0) > 0 || (v.metadata as { anulado?: boolean } | undefined)?.anulado) return v;
          const base = num(v.gravado) + num(v.exento);
          return { ...v, metadata: { ...(v.metadata ?? {}), retencionRenta: (Math.round(base * 10) / 100).toFixed(2) } };
        }),
      }));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div style={{ margin: '0 0 var(--s-3)', padding: 'var(--s-3)', border: '1px dashed var(--border)', borderRadius: 'var(--r-md)' }}>
      <div className="tax-row-sub" style={{ marginBottom: 6 }}>
        Clientes con CCF en {year}. La retención del 10 % no viene en el CCF: regístrala en las ventas del cliente que te retiene (p. ej. por servicios).
      </div>
      {clientes.map(([k, c]) => (
        <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 'var(--text-sm)', padding: '4px 0' }}>
          <span style={{ flex: 1, minWidth: 180 }}><strong>{c.nombre}</strong> · {c.n} CCF · {fmt(c.base)}</span>
          <span className="muted">retención registrada en {c.conRet} de {c.n} ({fmt(c.ret)})</span>
          {c.conRet < c.n && (
            <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => void aplicar(k)}>
              {busy === k ? 'Registrando…' : `Registrar 10 % en ${c.n - c.conRet} venta(s)`}
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * Vencimiento estimado del F-07 / F-14 del período: décimo día hábil (lunes a
 * viernes) del mes siguiente. No descuenta feriados — es una guía.
 */
function declarationDeadline(month: number, year: number): { label: string; daysLeft: number } {
  const d = new Date(year, month + 1, 1);
  let habiles = 0;
  while (true) {
    const dow = d.getDay();
    if (dow !== 0 && dow !== 6) habiles++;
    if (habiles === 10) break;
    d.setDate(d.getDate() + 1);
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const daysLeft = Math.round((d.getTime() - today.getTime()) / 86_400_000);
  const label = `${d.getDate()} ${MONTHS[d.getMonth()]!.slice(0, 3).toLowerCase()}`;
  return { label, daysLeft };
}
