import type { Config } from '../config.js';
import { MH_BASE } from '../config.js';
import { MhRejectedError } from '../errors.js';
import { clearTokenCache, getToken } from './auth.js';
import { postJson } from './client.js';

interface ContingenciaResponse {
  estado?: string;
  fechaHora?: string;
  mensaje?: string;
  selloRecibido?: string | null;
  observaciones?: string[] | null;
  [key: string]: unknown;
}

/** Envía el evento de contingencia firmado al MH. */
export async function sendContingencia(args: { cfg: Config; documento: string }): Promise<{ selloRecibido: string | null; raw: ContingenciaResponse }> {
  const url = `${MH_BASE[args.cfg.MH_ENV]}/fesv/contingencia`;
  const body = { nit: args.cfg.MH_NIT, documento: args.documento };
  let token = await getToken(args.cfg);
  let res = await postJson<ContingenciaResponse>(url, body, { headers: { Authorization: token } });
  if (res.status === 401) {
    clearTokenCache();
    token = await getToken(args.cfg, true);
    res = await postJson<ContingenciaResponse>(url, body, { headers: { Authorization: token } });
  }
  if (res.status >= 400 || res.body.estado === 'RECHAZADO' || !res.body.selloRecibido) {
    throw new MhRejectedError(res.body.mensaje ?? `HTTP ${res.status}`, res.body.observaciones ?? [], { httpStatus: res.status, body: res.body });
  }
  return { selloRecibido: res.body.selloRecibido ?? null, raw: res.body };
}
