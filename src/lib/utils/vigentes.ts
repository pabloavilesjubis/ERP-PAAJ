/** ¿La venta o compra sigue vigente? Las invalidadas ante el MH no suman en ningún total. */
export function esVigente(r: { metadata?: unknown }): boolean {
  return !(r.metadata as { anulado?: boolean } | undefined)?.anulado;
}

/** Solo los documentos vigentes (sin los invalidados ante el MH). */
export function vigentes<T extends { metadata?: unknown }>(rows: T[]): T[] {
  return rows.filter(esVigente);
}
