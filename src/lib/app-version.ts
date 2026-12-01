/**
 * Una pestaña abierta antes de publicar una versión seguía con el código viejo
 * (p. ej. el POS que fechaba en UTC y de noche registraba el día siguiente). Aquí se
 * consulta /version.json cada pocos minutos y al volver a la pestaña; si cambió, la
 * página se recarga en un momento seguro: al volver a la pestaña tras más de 2 min
 * fuera o al cambiar de pantalla. Mientras tanto se muestra un aviso con «Actualizar ahora».
 */
import { create } from 'zustand';

const CURRENT = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
const INTERVAL_MS = 3 * 60_000;

interface VersionState { stale: boolean; setStale: () => void }
export const useAppVersion = create<VersionState>(set => ({ stale: false, setStale: () => set({ stale: true }) }));

let reloading = false;
export function reloadNow(): void {
  if (reloading) return;
  reloading = true;
  window.location.reload();
}

/** Recarga si ya se sabe que hay una versión nueva (llamar en momentos seguros). */
export function reloadIfStale(): void {
  if (useAppVersion.getState().stale) reloadNow();
}

async function check(): Promise<void> {
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return;
    const { version } = (await res.json()) as { version?: string };
    if (version && version !== CURRENT) useAppVersion.getState().setStale();
  } catch {
    /* sin red: se reintenta en la próxima vuelta */
  }
}

export function startVersionWatch(): void {
  if (import.meta.env.DEV) return;
  // Un chunk que ya no existe tras publicar (pestaña vieja que navega): recargar
  window.addEventListener('vite:preloadError', () => reloadNow());
  // Al volver a la pestaña tras un rato fuera (no a mitad de copiar un dato): si hay
  // versión nueva, recarga
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
    const fuera = hiddenAt > 0 && Date.now() - hiddenAt >= 2 * 60_000;
    void check().then(() => { if (fuera && document.visibilityState === 'visible') reloadIfStale(); });
  });
  window.setInterval(() => { void check(); }, INTERVAL_MS);
  void check();
}
