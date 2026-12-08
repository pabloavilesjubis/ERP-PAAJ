import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { reloadIfStale, reloadNow, useAppVersion } from '@/lib/app-version';
import { Icon } from '@/components/icons/Icon';
import { MONTHS } from '@/config/constants';
import { usePeriodStore } from '@/stores/period.store';
import { useAuthStore } from '@/stores/auth.store';
import { useDataStore } from '@/stores/data.store';
import { isSupabaseConfigured } from '@/config/env';
import { useBranding } from '@/branding/BrandingProvider';
import { usePlatformAdmin } from '@/admin/usePlatformAdmin';
import { usePermissions } from '@/auth/usePermissions';
import type { IconProps } from '@/components/icons/Icon';
import { useAuth, signOut as saasSignOut } from '@/auth/useAuth';

/**
 * Devuelve sesión + signOut del auth local. Si no hay sesión SaaS, devuelve
 * `{ user: null, signOutSaas: null }` para que el AppShell caiga al legacy
 * auth.store (modo single-tenant PAAJ).
 */
function useSaasAuth() {
  const { user } = useAuth();
  return {
    user,
    signOutSaas: user ? () => saasSignOut() : null,
  };
}

/** Iniciales para el avatar de la empresa activa. */
function initials(name: string): string {
  const words = name.replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean);
  if (!words.length) return 'PE';
  return (words[0]![0]! + (words[1]?.[0] ?? words[0]![1] ?? '')).toUpperCase();
}

/**
 * Empresa activa siempre visible en el marco: logo (o iniciales), nombre del
 * tenant y ambiente de datos. Lleva a «Mi empresa».
 */
function TenantCard() {
  const branding = useBranding();
  return (
    <Link to="/mi-empresa" className="tenant-switch" title="Empresa activa">
      <span className="tenant-avatar">
        {branding.logoUrl
          ? <img src={branding.logoUrl} alt="" />
          : initials(branding.productName)}
      </span>
      <span className="tenant-meta">
        <span className="tenant-name">{branding.productName}</span>
        <span className="tenant-env">
          <span className={`tenant-env-dot${isSupabaseConfigured ? '' : ' offline'}`} />
          {isSupabaseConfigured ? 'En la nube · Hacienda' : 'Modo local (offline)'}
        </span>
      </span>
      <Icon name="chevrons-up-down" size={16} style={{ color: '#94A3B8' }} />
    </Link>
  );
}

interface NavItem {
  to: string;
  icon: IconProps['name'];
  label: string;
  section: string;
  end?: boolean;
  adminOnly?: boolean;
  /** Permiso del rol requerido para verlo (ver usePermissions). */
  perm?: string;
}

const NAV: NavItem[] = [
  { to: '/', icon: 'home', label: 'Resumen fiscal', section: 'Declaración', end: true },
  { to: '/consumidor', icon: 'receipt', label: 'Ventas consumidor', section: 'Declaración' },
  { to: '/contribuyente', icon: 'file-text', label: 'Ventas contribuyente', section: 'Declaración' },
  { to: '/compras', icon: 'credit-card', label: 'Compras', section: 'Declaración' },
  { to: '/fiscal', icon: 'percent', label: 'Posición fiscal', section: 'Declaración', perm: 'fiscal:view' },
  { to: '/facturacion', icon: 'grid', label: 'Facturación (POS)', section: 'Operación' },
  { to: '/contribuyentes', icon: 'users', label: 'Clientes / Proveedores', section: 'Operación' },
  { to: '/dtes-recibidos', icon: 'receipt', label: 'DTEs recibidos', section: 'Operación', perm: 'accounting:view' },
  { to: '/importaciones', icon: 'upload', label: 'Importaciones (DUCA)', section: 'Operación', perm: 'accounting:view' },
  { to: '/bancos', icon: 'landmark', label: 'Bancos', section: 'Finanzas', perm: 'banks:view' },
  { to: '/cxc', icon: 'arrow-down-left', label: 'Cuentas por cobrar', section: 'Finanzas', perm: 'receivables:view' },
  { to: '/cxp', icon: 'arrow-up-right', label: 'Cuentas por pagar', section: 'Finanzas', perm: 'payables:view' },
  { to: '/planillas', icon: 'briefcase', label: 'Planillas', section: 'Finanzas', perm: 'payroll:view' },
  { to: '/activos', icon: 'box', label: 'Activos fijos', section: 'Finanzas', perm: 'assets:view' },
  { to: '/contabilidad/asientos', icon: 'book', label: 'Asientos', section: 'Contabilidad', perm: 'accounting:view' },
  { to: '/contabilidad/libros', icon: 'list', label: 'Libros contables', section: 'Contabilidad', perm: 'accounting:view' },
  { to: '/contabilidad/estados', icon: 'scale', label: 'Estados financieros', section: 'Contabilidad', perm: 'accounting:view' },
  { to: '/contabilidad/catalogo', icon: 'layers', label: 'Catálogo de cuentas', section: 'Contabilidad', perm: 'accounting:view' },
  { to: '/contabilidad/periodos', icon: 'lock', label: 'Períodos y cierres', section: 'Contabilidad', perm: 'accounting:view' },
  { to: '/contabilidad/integracion', icon: 'refresh', label: 'Ventas y compras', section: 'Contabilidad', perm: 'accounting:view' },
  { to: '/contabilidad/configuracion', icon: 'edit', label: 'Configuración contable', section: 'Contabilidad', perm: 'accounting:view' },
  { to: '/contabilidad/compras', icon: 'shopping-bag', label: 'Análisis de compras', section: 'Análisis' },
  { to: '/contabilidad/ventas', icon: 'trending-up', label: 'Análisis de ventas', section: 'Análisis' },
  { to: '/contabilidad/inteligencia', icon: 'building', label: 'Inteligencia de negocios', section: 'Análisis' },
  { to: '/csv', icon: 'download', label: 'CSV / Plantillas', section: 'Ajustes' },
  { to: '/mi-empresa', icon: 'building', label: 'Mi empresa', section: 'Ajustes', perm: 'company:view' },
  { to: '/configuracion', icon: 'settings', label: 'Configuración', section: 'Ajustes' },
  { to: '/usuarios', icon: 'shield', label: 'Usuarios', section: 'Ajustes', perm: 'users:manage' },
  { to: '/admin/tenants', icon: 'building', label: 'Empresas', section: 'Plataforma', adminOnly: true },
];

const TITLES: Record<string, string> = {
  '/': 'Resumen fiscal',
  '/facturacion': 'Facturación — Punto de venta',
  '/consumidor': 'Ventas al consumidor',
  '/contribuyente': 'Ventas al contribuyente',
  '/compras': 'Compras y costos',
  '/contabilidad/compras': 'Contabilidad — Compras',
  '/contabilidad/ventas': 'Contabilidad — Ventas',
  '/contabilidad/inteligencia': 'Inteligencia de Negocios',
  '/contabilidad/asientos': 'Contabilidad — Asientos',
  '/contabilidad/libros': 'Contabilidad — Libros',
  '/contabilidad/estados': 'Contabilidad — Estados financieros',
  '/contabilidad/catalogo': 'Contabilidad — Catálogo de cuentas',
  '/contabilidad/periodos': 'Contabilidad — Períodos',
  '/contabilidad/configuracion': 'Contabilidad — Configuración',
  '/contabilidad/integracion': 'Contabilidad — Ventas y compras',
  '/cxc': 'Cuentas por cobrar',
  '/bancos': 'Bancos',
  '/planillas': 'Planillas',
  '/fiscal': 'Posición fiscal',
  '/activos': 'Activos fijos',
  '/dtes-recibidos': 'DTEs recibidos',
  '/importaciones': 'Importaciones',
  '/cxp': 'Cuentas por pagar',
  '/contribuyentes': 'Clientes / Proveedores',
  '/csv': 'Importar / Exportar CSV',
  '/mi-empresa': 'Mi empresa',
  '/configuracion': 'Configuración',
  '/usuarios': 'Usuarios de la empresa',
  '/admin/tenants': 'Plataforma — Empresas',
};

/** Título por la ruta más específica que coincida (los módulos tienen subrutas). */
function titleFor(pathname: string): string {
  if (TITLES[pathname]) return TITLES[pathname]!;
  const match = Object.keys(TITLES)
    .filter(k => k !== '/' && pathname.startsWith(k + '/'))
    .sort((a, b) => b.length - a.length)[0];
  return match ? TITLES[match]! : 'ERP';
}

/** Sección de navegación de la ruta actual (para las migas de pan). */
function sectionFor(pathname: string): string | null {
  const exact = NAV.find(n => n.to === pathname);
  if (exact) return exact.section;
  const match = NAV
    .filter(n => n.to !== '/' && pathname.startsWith(n.to + '/'))
    .sort((a, b) => b.to.length - a.to.length)[0];
  return match?.section ?? null;
}

const YEARS = [2023, 2024, 2025, 2026, 2027, 2028];

export function AppShell() {
  const location = useLocation();
  const { mode, month, year, setMode, setMonth, setYear } = usePeriodStore();
  const legacyAuth = useAuthStore();
  const dataError = useDataStore(s => s.error);
  const saving = useDataStore(s => s.saving);
  const stale = useAppVersion(s => s.stale);
  // Hay una versión nueva publicada: al cambiar de pantalla (momento seguro) se recarga
  useEffect(() => { if (!saving) reloadIfStale(); }, [location.pathname]); // eslint-disable-line react-hooks/exhaustive-deps
  // Soporta ambos modos: legacy (auth.store con email/signOut) y SaaS
  // (Supabase via useAuth). El SaaS toma precedencia si hay sesión.
  const { user, signOutSaas } = useSaasAuth();
  const email = user?.email ?? legacyAuth.email;
  const signOut = signOutSaas ?? legacyAuth.signOut;

  const isPlatformAdmin = usePlatformAdmin();
  const { can } = usePermissions();
  const visibleNav = NAV.filter(n => (!n.adminOnly || isPlatformAdmin) && (!n.perm || can(n.perm)));
  const sections = Array.from(new Set(visibleNav.map(n => n.section)));

  // Filtro rápido del menú (⌘K / Ctrl+K enfoca el buscador).
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const q = query.trim().toLowerCase();
  const filteredNav = q
    ? visibleNav.filter(n => n.label.toLowerCase().includes(q) || n.section.toLowerCase().includes(q))
    : visibleNav;
  const shownSections = sections.filter(sec => filteredNav.some(n => n.section === sec));

  const shiftMonth = (delta: number) => {
    if (mode === 'annual') { setYear(year + delta); return; }
    const m = month + delta;
    if (m < 0) { setMonth(11); setYear(year - 1); }
    else if (m > 11) { setMonth(0); setYear(year + 1); }
    else setMonth(m);
  };
  const section = sectionFor(location.pathname);
  const title = titleFor(location.pathname);

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Navegación principal">
        <TenantCard />

        <label className="nav-search">
          <Icon name="search" size={15} />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Buscar o ir a…"
            aria-label="Buscar en el menú"
          />
          <kbd>⌘K</kbd>
        </label>

        <nav style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {shownSections.map(sec => (
            <div className="sidebar-section" key={sec}>
              <div className="sidebar-section-label">{sec}</div>
              {filteredNav.filter(n => n.section === sec).map(n => (
                <NavLink
                  key={n.to}
                  to={n.to}
                  end={n.end ?? false}
                  onClick={() => setQuery('')}
                  className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}
                >
                  <Icon name={n.icon} size={16} className="nav-icon" />
                  {n.label}
                </NavLink>
              ))}
            </div>
          ))}
          {shownSections.length === 0 && (
            <div style={{ padding: '0 10px', fontSize: 12, color: 'var(--ink-fg-muted)' }}>Sin resultados para «{query}»</div>
          )}
        </nav>

        <div className="sidebar-footer">
          <span className="user-avatar">{(email ?? 'U').charAt(0).toUpperCase()}</span>
          <span className="user-meta">
            <span className="user-email">{email ?? 'Usuario'}</span>
            <span className="user-sub">
              <Icon name={isSupabaseConfigured ? 'cloud' : 'database'} size={11} />
              {isSupabaseConfigured ? 'Sincronizado' : 'Datos locales'}
            </span>
          </span>
          {isSupabaseConfigured && (
            <button type="button" className="ink-icon-btn" onClick={signOut} aria-label="Cerrar sesión" title="Cerrar sesión">
              <Icon name="log-out" size={16} />
            </button>
          )}
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="crumbs">
            {section && <><span>{section}</span><span aria-hidden="true">/</span></>}
            <span className="crumbs-current">{section ? title.replace(/^[^—]+ — /, '') : title}</span>
          </div>
          <div className="period-pill" role="group" aria-label="Período">
            <button type="button" className="period-arrow" onClick={() => shiftMonth(-1)} aria-label={mode === 'annual' ? 'Año anterior' : 'Mes anterior'}>
              <Icon name="chevron-left" size={16} />
            </button>
            {mode === 'monthly' && (
              <select className="period-select" value={month} onChange={e => setMonth(+e.target.value)} aria-label="Mes">
                {MONTHS.map((m, i) => <option key={i} value={i}>{m}</option>)}
              </select>
            )}
            <select className="period-select" value={year} onChange={e => setYear(+e.target.value)} aria-label="Año">
              {YEARS.map(y => <option key={y}>{y}</option>)}
            </select>
            <button type="button" className="period-arrow" onClick={() => shiftMonth(1)} aria-label={mode === 'annual' ? 'Año siguiente' : 'Mes siguiente'}>
              <Icon name="chevron-right" size={16} />
            </button>
            <span className="sep" />
            <button type="button" className={`seg-btn${mode === 'monthly' ? ' on' : ''}`} onClick={() => setMode('monthly')} aria-pressed={mode === 'monthly'}>Mes</button>
            <button type="button" className={`seg-btn${mode === 'annual' ? ' on' : ''}`} onClick={() => setMode('annual')} aria-pressed={mode === 'annual'}>Año</button>
          </div>
        </header>

        <main className="content">
          {dataError && (
            <div className="banner banner-danger" style={{ marginBottom: 'var(--s-5)' }}>
              <Icon name="alert" size={16} />
              <div>
                <strong>Error:</strong> {dataError}
                <div style={{ fontSize: 'var(--text-xs)', marginTop: 4, opacity: 0.85 }}>
                  Abre la consola del navegador (F12) para ver el detalle. Los cambios pueden no estar persistiendo en la nube.
                </div>
              </div>
            </div>
          )}
          {saving && (
            <div style={{
              position: 'fixed', bottom: 16, right: 16,
              background: 'var(--surface-1)', border: '1px solid var(--border)',
              padding: '6px 12px', borderRadius: 'var(--r-pill)',
              fontSize: 'var(--text-xs)', color: 'var(--fg-3)', boxShadow: 'var(--shadow-1)',
              zIndex: 50,
            }}>Guardando…</div>
          )}
          {stale && (
            <div role="status" style={{
              position: 'fixed', bottom: 16, left: '50%', transform: 'translateX(-50%)',
              background: 'var(--surface-1)', border: '1px solid var(--border)',
              padding: '8px 12px', borderRadius: 'var(--r-pill)', boxShadow: 'var(--shadow-1)',
              fontSize: 'var(--text-sm)', zIndex: 60, display: 'flex', gap: 10, alignItems: 'center',
            }}>
              Hay una versión nueva del ERP.
              <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={reloadNow}>Actualizar ahora</button>
            </div>
          )}
          <Outlet />
        </main>
      </div>
    </div>
  );
}
