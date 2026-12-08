import { useState } from 'react';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { PosTab, type NcContext, type PrefacturaContext } from './PosTab';
import { ProductosTab } from './ProductosTab';
import { DtesEmitidosTab, type DteEmitido } from './DtesEmitidosTab';
import { PendientesTab } from './PendientesTab';
import { CorrelativosTab } from './CorrelativosTab';
import { useDataStore } from '@/stores/data.store';
import { esPrefactura } from '@/lib/utils/vigentes';

type Tab = 'pos' | 'emitidos' | 'pendientes' | 'productos' | 'correlativos';

export function FacturacionPage() {
  const [tab, setTab] = useState<Tab>('pos');
  const [ncContext, setNcContext] = useState<NcContext | null>(null);
  const [prefacturaContext, setPrefacturaContext] = useState<PrefacturaContext | null>(null);
  const pendientesCount = useDataStore(s => s.data.ventasConsumidor.filter(esPrefactura).length);

  function handleCrearNc(ccf: DteEmitido) {
    setNcContext({
      ref: { ccfCodigo: ccf.codigoGeneracion, ccfFecha: ccf.fecha },
      clienteNit: ccf.nit,
      clienteNombre: ccf.cliente,
      onCompleted: () => setNcContext(null),
    });
    setTab('pos');
  }

  function handlePromover(ctx: Omit<PrefacturaContext, 'onCompleted'>) {
    setPrefacturaContext({ ...ctx, onCompleted: () => setPrefacturaContext(null) });
    setTab('pos');
  }

  return (
    <div>
      <SectionHeader
        title="Facturación"
        description="Punto de venta + emisión de DTE (FCF / CCF / NC / FSE) contra Hacienda"
      />

      <div className="tabs">
        <div className={`tab${tab === 'pos' ? ' active' : ''}`} onClick={() => setTab('pos')}>
          Punto de venta
          {ncContext && <span style={{
            marginLeft: 6, padding: '1px 6px', borderRadius: 'var(--r-pill)',
            background: 'var(--brand-accent-700)', color: '#fff', fontSize: 10,
          }}>NC</span>}
        </div>
        <div className={`tab${tab === 'emitidos' ? ' active' : ''}`} onClick={() => setTab('emitidos')}>
          DTEs Emitidos
        </div>
        <div className={`tab${tab === 'pendientes' ? ' active' : ''}`} onClick={() => setTab('pendientes')}>
          Ventas pendientes
          {pendientesCount > 0 && <span style={{
            marginLeft: 6, padding: '1px 6px', borderRadius: 'var(--r-pill)',
            background: 'var(--warning-bg, var(--surface-3))', color: 'var(--warning-text, var(--fg-2))', fontSize: 10,
          }}>{pendientesCount}</span>}
        </div>
        <div className={`tab${tab === 'productos' ? ' active' : ''}`} onClick={() => setTab('productos')}>
          Productos / Servicios
        </div>
        <div className={`tab${tab === 'correlativos' ? ' active' : ''}`} onClick={() => setTab('correlativos')}>
          Correlativos
        </div>
      </div>

      {tab === 'pos' && <PosTab ncContext={ncContext ?? undefined} prefacturaContext={prefacturaContext ?? undefined} />}
      {tab === 'emitidos' && <DtesEmitidosTab onCrearNc={handleCrearNc} />}
      {tab === 'pendientes' && <PendientesTab onPromover={handlePromover} />}
      {tab === 'productos' && <ProductosTab />}
      {tab === 'correlativos' && <CorrelativosTab />}
    </div>
  );
}
