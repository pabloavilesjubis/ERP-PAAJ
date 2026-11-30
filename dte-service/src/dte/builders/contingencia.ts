import type { Config } from '../../config.js';
import { AMBIENTE } from '../../config.js';
import { newCodigoGeneracion } from '../numero-control.js';

export interface ContingenciaInput {
  /** DTEs emitidos durante la contingencia (modelo diferido). */
  documentos: Array<{ codigoGeneracion: string; tipoDoc: string }>;
  /** Inicio y fin de la contingencia (hora local de El Salvador). */
  inicio: Date;
  fin: Date;
  /** CAT-005: 1 no disponibilidad del MH, 2 del emisor, 3 falla de internet del emisor, 4 falla de energía, 5 otro. */
  tipoContingencia: 1 | 2 | 3 | 4 | 5;
  motivoContingencia: string | null;
  responsable: { nombre: string; tipoDocumento: string; numeroDocumento: string };
  transmision?: Date;
}

const pad2 = (n: number) => (n < 10 ? `0${n}` : String(n));
const fecha = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const hora = (d: Date) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;

/**
 * Evento de contingencia (versión 3). Se firma como un DTE y se envía a
 * `/fesv/contingencia`; después se transmiten los DTEs que lista.
 */
export function buildContingencia(cfg: Config, input: ContingenciaInput) {
  const tx = input.transmision ?? new Date();
  return {
    identificacion: {
      version: 3,
      ambiente: AMBIENTE[cfg.MH_ENV],
      codigoGeneracion: newCodigoGeneracion(),
      fTransmision: fecha(tx),
      hTransmision: hora(tx),
    },
    emisor: {
      nit: cfg.MH_NIT,
      nombre: cfg.EMISOR_NOMBRE,
      nombreResponsable: input.responsable.nombre,
      tipoDocResponsable: input.responsable.tipoDocumento,
      numeroDocResponsable: input.responsable.numeroDocumento,
      tipoEstablecimiento: cfg.EMISOR_TIPO_ESTABLECIMIENTO,
      codEstableMH: cfg.EMISOR_COD_ESTABLE_MH ?? null,
      codPuntoVenta: cfg.PUNTO_VENTA_PUNTO ?? null,
      telefono: cfg.EMISOR_TELEFONO ?? '',
      correo: cfg.EMISOR_EMAIL,
    },
    detalleDTE: input.documentos.map((d, i) => ({ noItem: i + 1, codigoGeneracion: d.codigoGeneracion, tipoDoc: d.tipoDoc })),
    motivo: {
      fInicio: fecha(input.inicio),
      fFin: fecha(input.fin),
      hInicio: hora(input.inicio),
      hFin: hora(input.fin),
      tipoContingencia: input.tipoContingencia,
      motivoContingencia: input.motivoContingencia,
    },
  };
}
