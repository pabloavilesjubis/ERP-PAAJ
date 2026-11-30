import { useState, type FormEvent } from 'react';
import { env } from '@/config/env';
import { login, signup } from './useAuth';

/**
 * Página de login/signup para PIPELINE ERP — auth local (sin Supabase).
 * Sin magic links ni 2FA por ahora — solo email + password.
 */

type Mode = 'signin' | 'signup';

export function SignInPage() {
  const [mode, setMode] = useState<Mode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setLoading(true); setError(null);
    try {
      if (mode === 'signin') {
        await login({ email, password });
      } else {
        await signup({ email, password, full_name: fullName || undefined });
      }
      // useAuth state se actualiza vía evento — AuthGate re-renderiza.
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error inesperado');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-shell">
      <section className="auth-brand" aria-label={env.productName}>
        <div className="auth-brand-mark">
          <span className="mk" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#04241A" strokeWidth="2.5" strokeLinecap="round"><path d="M4 7h16" /><path d="M4 12h10" /><path d="M4 17h6" /></svg>
          </span>
          {env.productName}
        </div>
        <div>
          <h1>Tus impuestos,<br />al día y sin sorpresas.</h1>
          <p>Facturación electrónica con Hacienda, IVA, compras y contabilidad de todas tus empresas en un solo lugar.</p>
        </div>
        <div className="auth-ledger" aria-hidden="true">
          <div><span>IVA débito</span><span>ventas × 13%</span></div>
          <div><span>IVA crédito</span><span style={{ color: '#6EE7B7' }}>− compras con CCF</span></div>
          <div><span>Pago a cuenta</span><span style={{ color: '#FCD34D' }}>+ 1.75%</span></div>
          <div style={{ background: 'var(--ink-2)' }}><strong>Total a declarar</strong><strong>calculado por vos</strong></div>
        </div>
      </section>

      <main className="auth-main">
        <div className="auth-card">
          <div className="tabs" style={{ display: 'flex', marginBottom: 24 }} role="tablist">
            {([['signin', 'Ingresar'], ['signup', 'Crear cuenta']] as Array<[Mode, string]>).map(([m, label]) => (
              <button key={m}
                type="button" role="tab" aria-selected={mode === m}
                onClick={() => { setMode(m); setError(null); }}
                className={`tab${mode === m ? ' active' : ''}`}
                style={{ flex: 1, justifyContent: 'center', border: 'none', fontFamily: 'inherit', background: mode === m ? undefined : 'transparent' }}>
                {label}
              </button>
            ))}
          </div>

          <div className="auth-title">{mode === 'signin' ? 'Ingresá a tu cuenta' : 'Creá tu cuenta'}</div>
          <div className="auth-subtitle">
            {mode === 'signin' ? 'ERP fiscal multi-empresa · facturación electrónica MH.' : 'Después vas a registrar tu primera empresa.'}
          </div>

          <form onSubmit={handleSubmit} className="auth-form">
            {mode === 'signup' && (
              <label className="field-group">
                <span className="field-label">Tu nombre</span>
                <input className="field-input" style={{ minHeight: 44 }}
                  value={fullName} onChange={e => setFullName(e.target.value)}
                  placeholder="Nombre y apellido"
                />
              </label>
            )}
            <label className="field-group">
              <span className="field-label">Correo</span>
              <input className="field-input" style={{ minHeight: 44 }}
                type="email" required autoComplete="email"
                value={email} onChange={e => setEmail(e.target.value)}
                placeholder="nombre@empresa.com"
              />
            </label>
            <label className="field-group">
              <span className="field-label">Contraseña</span>
              <input className="field-input" style={{ minHeight: 44 }}
                type="password" required
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                value={password} onChange={e => setPassword(e.target.value)}
                placeholder={mode === 'signup' ? 'Mínimo 8 caracteres' : '••••••••'}
                minLength={mode === 'signup' ? 8 : undefined}
              />
            </label>

            {error && <div className="banner banner-danger">{error}</div>}

            <button type="submit" disabled={loading} className="btn btn-dark btn-block" style={{ minHeight: 48, fontSize: 15, marginTop: 4 }}>
              {loading ? 'Procesando…' : (mode === 'signin' ? 'Continuar' : 'Crear cuenta')}
            </button>
          </form>

          <p className="auth-footer">
            {mode === 'signin'
              ? '¿Primera vez? Elegí «Crear cuenta» arriba.'
              : 'Tu contraseña se guarda cifrada (bcrypt).'}
          </p>
          {/* Debug discreto — confirma qué build y qué backend está usando. */}
          <p style={{ marginTop: 8, fontSize: 10, color: 'var(--fg-4)', textAlign: 'center', fontFamily: 'var(--font-mono)' }}>
            build: PIPELINE-ERP-v2 · api: {(import.meta.env.VITE_DTE_SERVICE_URL ?? '(default)').replace(/^https?:\/\//, '')}
          </p>
        </div>
      </main>
    </div>
  );
}
