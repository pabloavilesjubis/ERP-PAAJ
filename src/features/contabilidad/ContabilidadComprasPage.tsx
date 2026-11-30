import { useMemo, useState } from 'react';
import { Icon } from '@/components/icons/Icon';
import { EmptyState } from '@/components/ui/EmptyState';
import { Field, Input, Select } from '@/components/ui/Field';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { displayDate, fmt, inDateRange, num } from '@/lib/utils/format';
import { useDataStore } from '@/stores/data.store';

/**
 * Vista contable de Compras: análisis con filtros independientes del selector
 * global (que vive en la barra superior). Permite filtrar por:
 *   - Proveedor (NRC)
 *   - Rango de fechas (desde / hasta)
 *   - Tipo de documento
 *   - Texto libre (descripción)
 */
export function ContabilidadComprasPage() {
  const data = useDataStore(s => s.data);

  const [proveedorNrc, setProveedorNrc] = useState<string>('all');
  const [tipoDoc, setTipoDoc] = useState<string>('all');
  const [desde, setDesde] = useState<string>('');
  const [hasta, setHasta] = useState<string>('');
  const [search, setSearch] = useState<string>('');

  const proveedoresUnicos = useMemo(() => {
    const map = new Map<string, { nrc: string; nombre: string }>();
    for (const c of data.compras) {
      if (c.nrc && !map.has(c.nrc)) map.set(c.nrc, { nrc: c.nrc, nombre: c.proveedor });
    }
    return Array.from(map.values()).sort((a, b) => a.nombre.localeCompare(b.nombre));
  }, [data.compras]);

  const tiposUnicos = useMemo(() => {
    const set = new Set<string>();
    for (const c of data.compras) {
      if (c.metadata?.tipoDocumento) set.add(c.metadata.tipoDocumento);
    }
    return Array.from(set).sort();
  }, [data.compras]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.compras
      .filter(c => proveedorNrc === 'all' || c.nrc === proveedorNrc)
      .filter(c => tipoDoc === 'all' || c.metadata?.tipoDocumento === tipoDoc)
      .filter(c => inDateRange(c.fecha, desde || undefined, hasta || undefined))
      .filter(c => !q
        || c.proveedor.toLowerCase().includes(q)
        || (c.descripcion ?? '').toLowerCase().includes(q)
        || c.nrc.toLowerCase().includes(q)
        || (c.metadata?.numeroDocumento ?? '').toLowerCase().includes(q))
      .sort((a, b) => b.fecha.localeCompare(a.fecha));
  }, [data.compras, proveedorNrc, tipoDoc, desde, hasta, search]);

  const totalMonto = filtered.reduce((s, r) => s + num(r.monto), 0);
  const totalIva = filtered.reduce((s, r) => s + num(r.ivaCredito), 0);
  const baseTotal = totalMonto - totalIva;

  const ivaShare = totalMonto > 0 ? (totalIva / totalMonto) * 100 : 0;
  const sinCredito = filtered.reduce((acc, r) => num(r.ivaCredito) > 0 ? acc : { count: acc.count + 1, monto: acc.monto + num(r.monto) }, { count: 0, monto: 0 });
  const tipoSinCredito = tiposUnicos.includes('01') ? '01' : 'all';

  function clearFilters() {
    setProveedorNrc('all');
    setTipoDoc('all');
    setDesde('');
    setHasta('');
    setSearch('');
  }

  return (
    <div>
      <SectionHeader
        title="Análisis de compras"
        description="Todo lo que compraste, por proveedor, período y tipo de documento."
      />

      <div className="card" style={{ marginBottom: 'var(--s-5)', padding: 'var(--s-4)' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 'var(--s-3)', alignItems: 'flex-end' }}>
          <Field label="Proveedor">
            <Select value={proveedorNrc} onChange={e => setProveedorNrc(e.target.value)}>
              <option value="all">Todos los proveedores ({proveedoresUnicos.length})</option>
              {proveedoresUnicos.map(p => (
                <option key={p.nrc} value={p.nrc}>{p.nombre} · {p.nrc}</option>
              ))}
            </Select>
          </Field>
          <Field label="Tipo de documento">
            <Select value={tipoDoc} onChange={e => setTipoDoc(e.target.value)}>
              <option value="all">Todos</option>
              {tiposUnicos.map(t => <option key={t} value={t}>{t}</option>)}
            </Select>
          </Field>
          <Field label="Desde">
            <Input type="date" value={desde} onChange={e => setDesde(e.target.value)} />
          </Field>
          <Field label="Hasta">
            <Input type="date" value={hasta} onChange={e => setHasta(e.target.value)} />
          </Field>
          <Field label="Buscar">
            <Input type="text" placeholder="Descripción / NRC / DTE…" value={search} onChange={e => setSearch(e.target.value)} />
          </Field>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={clearFilters}
            style={{ alignSelf: 'end', justifySelf: 'start' }}
          >
            <Icon name="x" size={13} /> Limpiar
          </button>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: 'var(--s-4)', marginBottom: 'var(--s-5)' }}>
        <section className="card" aria-label="Totales" style={{ gridColumn: 'span 2', display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 28 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 13, color: 'var(--fg-3)' }}>Total compras</span>
              <span className="num" style={{ fontSize: 30, fontWeight: 600, letterSpacing: '-0.03em' }}>{fmt(totalMonto)}</span>
              <span style={{ fontSize: 12, color: 'var(--fg-3)' }}>{filtered.length} documentos, con IVA</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 13, color: 'var(--fg-3)' }}>Base sin IVA</span>
              <span className="num" style={{ fontSize: 30, fontWeight: 600, letterSpacing: '-0.03em' }}>{fmt(baseTotal)}</span>
              <span style={{ fontSize: 12, color: 'var(--fg-3)' }}>Base imponible</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 13, color: 'var(--fg-3)' }}>IVA crédito</span>
              <span className="num" style={{ fontSize: 30, fontWeight: 600, letterSpacing: '-0.03em', color: 'var(--brand-primary-700)' }}>{fmt(totalIva)}</span>
              <span style={{ fontSize: 12, color: 'var(--fg-3)' }}>Acreditable</span>
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div role="img" aria-label={`Base ${(100 - ivaShare).toFixed(1)} %, IVA crédito ${ivaShare.toFixed(1)} %`} style={{ display: 'flex', height: 10, gap: 2, borderRadius: 5, overflow: 'hidden', background: 'var(--surface-3)' }}>
              {totalMonto > 0 && <span style={{ flex: `${100 - ivaShare} 1 0`, background: 'var(--data-1)' }} />}
              {totalIva > 0 && <span style={{ flex: `${Math.max(ivaShare, 0.8)} 1 0`, background: 'var(--brand-primary)' }} />}
            </div>
            <span style={{ fontSize: 12, color: 'var(--fg-3)' }}>
              El <strong className="num" style={{ color: 'var(--fg-1)' }}>{ivaShare.toFixed(1)}%</strong> del gasto es IVA acreditable.
            </span>
          </div>
        </section>
        <section className="insight" aria-label="Observación">
          <span className="insight-tag">Observación</span>
          {sinCredito.count > 0 ? (
            <p><strong>{sinCredito.count}</strong> de {filtered.length} documentos (<span className="num">{fmt(sinCredito.monto)}</span>) no generan crédito fiscal: facturas 01, intereses y cargos bancarios.</p>
          ) : (
            <p>Todas las compras filtradas generan crédito fiscal.</p>
          )}
          {sinCredito.count > 0 && (
            <button type="button" onClick={() => setTipoDoc(tipoSinCredito)} className="btn btn-sm" style={{ alignSelf: 'flex-start', marginTop: 'auto', background: 'transparent', color: '#6EE7B7', padding: 0 }}>
              Ver solo facturas sin crédito →
            </button>
          )}
        </section>
      </div>

      <div className="table-wrap">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Documento</th>
                <th>Proveedor</th>
                <th>Descripción</th>
                <th className="num">Base</th>
                <th className="num">IVA crédito</th>
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr><td colSpan={7}><EmptyState title="Sin resultados" description="Ajusta los filtros o limpia para ver todas las compras." /></td></tr>
              )}
              {filtered.map(r => {
                const m = r.metadata ?? {};
                const base = num(r.monto) - num(r.ivaCredito);
                const docCorto = m.numeroDocumento
                  ? (m.claseDocumento === '4' ? m.numeroDocumento.slice(0, 12) + '…' : m.numeroDocumento)
                  : '—';
                return (
                  <tr key={r.id}>
                    <td style={{ whiteSpace: 'nowrap', color: 'var(--fg-2)', fontVariantNumeric: 'tabular-nums' }}>{displayDate(r.fecha)}</td>
                    <td title={m.numeroDocumento ? `Documento: ${m.numeroDocumento}` : undefined}>
                      {m.tipoDocumento
                        ? <span className={`doc-tag${m.tipoDocumento === '03' ? ' ccf' : ''}`}>{tipoLabel(m.tipoDocumento)}</span>
                        : <span style={{ color: 'var(--fg-4)' }}>—</span>}
                      {m.numeroDocumento && <div className="cell-mono" style={{ color: 'var(--fg-3)', marginTop: 3, fontSize: 11 }}>{docCorto}</div>}
                    </td>
                    <td style={{ maxWidth: 280 }}>
                      <div style={{ fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={r.proveedor}>{r.proveedor}</div>
                      <div className="cell-mono" style={{ fontSize: 11, color: 'var(--fg-3)' }}>NRC {r.nrc || '—'}</div>
                    </td>
                    <td className="muted" style={{ maxWidth: 360, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={r.descripcion}>{r.descripcion}</td>
                    <td className="num">{fmt(base)}</td>
                    <td className="num" style={{ color: num(r.ivaCredito) > 0 ? 'var(--brand-primary-700)' : 'var(--fg-4)', fontWeight: 500 }}>{fmt(r.ivaCredito)}</td>
                    <td className="num"><strong>{fmt(r.monto)}</strong></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {filtered.length > 0 && (
          <div className="table-footer">
            <div className="table-totals">
              <div className="total-item">Base: <strong>{fmt(baseTotal)}</strong></div>
              <div className="total-item">IVA: <strong style={{ color: 'var(--success-text)' }}>{fmt(totalIva)}</strong></div>
              <div className="total-item">Total: <strong>{fmt(totalMonto)}</strong></div>
            </div>
            <div className="caption">{filtered.length} registros</div>
          </div>
        )}
      </div>
    </div>
  );
}

const TIPOS: Record<string, string> = { '01': 'FE 01', '03': 'CCF 03', '05': 'NC 05', '06': 'ND 06', '11': 'FEX 11', '14': 'FSE 14' };
function tipoLabel(t?: string): string {
  if (!t) return '—';
  return TIPOS[t] ?? t;
}
