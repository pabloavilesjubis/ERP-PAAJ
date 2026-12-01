/**
 * Retención de renta (10 %) que hacen algunos clientes sobre sus CCF (p. ej. por
 * servicios). No viene en el DTE que emitimos: la hace el cliente al pagar. Si el
 * último CCF vigente de ese cliente quedó con retención, el nuevo también la lleva.
 */
import type { VentaContribuyente } from '@/types/domain';
import { esVigente } from './vigentes';
import { num } from './format';

export const RETENCION_RENTA_CLIENTE_PCT = 0.10;

const digitos = (s: string | undefined | null) => String(s ?? '').replace(/\D/g, '');
const nombre = (s: string | undefined | null) => String(s ?? '').trim().toUpperCase();

export function clienteRetieneRenta(
  ventas: VentaContribuyente[],
  cliente: { nit?: string | null; nrc?: string | null; nombre?: string | null },
): boolean {
  const nit = digitos(cliente.nit), nrc = digitos(cliente.nrc), nom = nombre(cliente.nombre);
  const mismo = (v: VentaContribuyente) =>
    (nit !== '' && digitos(v.metadata?.nit) === nit)
    || (nrc !== '' && digitos(v.nrc) === nrc)
    || (nit === '' && nrc === '' && nom !== '' && nombre(v.cliente) === nom);
  const previos = ventas
    .filter(v => esVigente(v) && v.metadata?.tipoDocumento !== '05' && mismo(v))
    .sort((a, b) => (a.fecha ?? '').localeCompare(b.fecha ?? ''));
  const ultimo = previos[previos.length - 1];
  return !!ultimo && num(ultimo.metadata?.retencionRenta ?? 0) > 0;
}

/** Monto de la retención (10 % de gravado + exento) con dos decimales. */
export function retencionRentaDe(gravado: number, exento = 0): string {
  return (Math.round((gravado + exento) * RETENCION_RENTA_CLIENTE_PCT * 100) / 100).toFixed(2);
}
