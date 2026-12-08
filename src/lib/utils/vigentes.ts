/** ¿Es una prefactura (borrador interno sin emitir ante el MH)? No es una venta
 *  real: no suma en totales, anexos ni listados de ventas. */
export function esPrefactura(r: { metadata?: unknown }): boolean {
  return !!(r.metadata as { prefactura?: unknown } | undefined)?.prefactura;
}

/** ¿La venta o compra sigue vigente? Las invalidadas ante el MH no suman en
 *  ningún total. Una prefactura tampoco: aún no es un documento emitido. */
export function esVigente(r: { metadata?: unknown }): boolean {
  const m = r.metadata as { anulado?: boolean } | undefined;
  return !m?.anulado && !esPrefactura(r);
}

/** Solo los documentos vigentes (sin invalidados ante el MH ni prefacturas). */
export function vigentes<T extends { metadata?: unknown }>(rows: T[]): T[] {
  return rows.filter(esVigente);
}
