import { useState, type CSSProperties } from 'react';
import { v2 } from '@/lib/api/client';

/**
 * Las 3 celdas con los valores fiscales EXACTOS que usa Hacienda por cada DTE
 * (número de control, código de generación, sello) + botones PDF / JSON.
 *
 * PDF  → consulta pública del MH (factura.gob.sv): PDF oficial por codigoGeneracion.
 * JSON → si tenemos el DTE firmado (documentoJws) lo decodificamos y descargamos
 *        el JSON canónico; si no, también va a la consulta pública del MH.
 *
 * `DteCells` devuelve UNA celda «Documento» (diseño Ledger): correlativo
 * compacto en mono, código de generación abreviado y acciones PDF / JSON /
 * copiar sello. Los valores completos van en el tooltip — agregá un <th>.
 */

const linkStyle: CSSProperties = {
  fontSize: '11px', fontWeight: 600, color: 'var(--fg-2)', textDecoration: 'none', cursor: 'pointer',
  border: '1px solid var(--border)', borderRadius: 6, padding: '1px 7px', background: 'var(--surface-1)',
  fontFamily: 'var(--font-sans)', lineHeight: '18px',
};
const btnStyle: CSSProperties = { ...linkStyle };

/** «DTE-01-M001P000-000000000000533» → { tipo: '01', corto: '…000533' }. */
function shortControl(nc?: string): { tipo: string | null; corto: string } | null {
  if (!nc) return null;
  const tipo = /^DTE-(\d{2})-/.exec(nc)?.[1] ?? null;
  const digits = /(\d+)$/.exec(nc)?.[1];
  return { tipo, corto: digits ? `…${digits.slice(-6)}` : nc };
}
const TIPO_LABEL: Record<string, string> = { '01': 'FE', '03': 'CCF', '05': 'NC', '06': 'ND', '11': 'FEX', '14': 'FSE' };
const dash = <span style={{ color: 'var(--fg-4)' }}>—</span>;

/** URL de la consulta pública del MH (factura.gob.sv) → PDF + JSON oficiales. */
export function mhFacturaUrl(
  codigoGeneracion?: string,
  fecha?: string,
  ambiente = '01',
): string | null {
  if (!codigoGeneracion) return null;
  const fechaEmi = (fecha ?? '').slice(0, 10);
  const f = fechaEmi ? `&fechaEmi=${fechaEmi}` : '';
  return `https://admin.factura.gob.sv/consultapublica?ambiente=${ambiente}&codGen=${encodeURIComponent(codigoGeneracion)}${f}`;
}

/**
 * Decodifica el payload del JWS (= el DTE JSON canónico) y lo descarga.
 * El `selloRecibido` NO viaja dentro del DTE firmado (Hacienda lo asigna como
 * acuse tras la recepción), así que lo inyectamos para que el JSON quede
 * completo: código de generación + número de control + SELLO de recepción.
 */
function downloadDteJson(jws: string, numeroControl?: string, selloRecibido?: string): void {
  try {
    const parts = jws.split('.');
    const payload = parts.length >= 2 ? parts[1]! : parts[0]!;
    const b64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
    const decoded = new TextDecoder('utf-8').decode(bytes);
    const obj = JSON.parse(decoded) as Record<string, unknown>;
    if (selloRecibido) obj.selloRecibido = selloRecibido;
    const pretty = JSON.stringify(obj, null, 2);
    const blob = new Blob([pretty], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(numeroControl || 'dte').replace(/[^A-Za-z0-9-]/g, '_')}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(a.href);
  } catch {
    // eslint-disable-next-line no-alert
    alert('No se pudo decodificar el JSON de este DTE.');
  }
}

export interface DteFiscalMeta {
  numeroControl?: string;
  codigoGeneracion?: string;
  /** En ventas a contribuyente el código de generación se guarda acá. */
  numeroDocumento?: string;
  selloRecibido?: string;
  /** DTE firmado (JWS). Su payload es el JSON canónico — para descarga. */
  documentoJws?: string;
  /** Origen de la emisión: 'BEON' muestra marca Beon en el PDF; ERP no. */
  origen?: string;
  beonSaleId?: string;
}

/** Fragmento de 3 <td>: número de control (+ PDF/JSON), código de generación, sello. */
export function DteCells({ meta, fecha }: { meta?: DteFiscalMeta; fecha?: string }) {
  const m = meta ?? {};
  // Consumidor usa `codigoGeneracion`; contribuyente lo guarda en `numeroDocumento`.
  const codGen = m.codigoGeneracion || m.numeroDocumento;
  const url = mhFacturaUrl(codGen, fecha);
  const jws = m.documentoJws;

  async function openPdf() {
    if (!jws) return;
    const w = window.open('', '_blank');
    try {
      const res = await v2.renderDte({
        documentoJws: jws, codigoGeneracion: codGen,
        numeroControl: m.numeroControl, selloRecibido: m.selloRecibido, fecEmi: fecha,
        origen: m.origen, beonSaleId: m.beonSaleId,
      });
      if (w) w.location.href = res.pdf_url; else window.open(res.pdf_url, '_blank');
    } catch {
      if (w) w.close();
      // eslint-disable-next-line no-alert
      alert('No se pudo generar el PDF de este DTE.');
    }
  }

  const nc = shortControl(m.numeroControl);
  const tooltip = [
    m.numeroControl && `Nº control: ${m.numeroControl}`,
    codGen && `Cód. generación: ${codGen}`,
    m.selloRecibido && `Sello MH: ${m.selloRecibido}`,
  ].filter(Boolean).join('\n');
  const [copied, setCopied] = useState(false);
  const copySello = () => {
    if (!m.selloRecibido) return;
    void navigator.clipboard?.writeText(m.selloRecibido).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
  };

  return (
    <td title={tooltip || undefined} style={{ minWidth: 190 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, fontWeight: 600, color: 'var(--fg-1)', whiteSpace: 'nowrap' }}>
          {nc ? <>{nc.tipo ? `${TIPO_LABEL[nc.tipo] ?? nc.tipo} · ` : ''}{nc.corto}</> : dash}
        </span>
        {codGen && (
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--fg-3)', whiteSpace: 'nowrap' }}>
            {codGen.length > 18 ? `${codGen.slice(0, 18)}…` : codGen}
          </span>
        )}
        {(url || jws || m.selloRecibido) && (
          <div style={{ display: 'flex', gap: 4, marginTop: 3, flexWrap: 'wrap' }}>
            {jws ? (
              <button type="button" style={btnStyle} onClick={openPdf} title="Generar y abrir el PDF del DTE">PDF</button>
            ) : url && (
              <a href={url} target="_blank" rel="noreferrer" style={linkStyle} title="Ver el PDF oficial en el MH">PDF ↗</a>
            )}
            {jws ? (
              <button type="button" style={btnStyle} onClick={() => downloadDteJson(jws, m.numeroControl, m.selloRecibido)} title="Descargar el JSON del DTE (con sello de recepción)">JSON</button>
            ) : url && (
              <a href={url} target="_blank" rel="noreferrer" style={linkStyle} title="Ver el JSON oficial en el MH">JSON ↗</a>
            )}
            {m.selloRecibido && (
              <button type="button" style={{ ...btnStyle, color: 'var(--brand-primary-700)' }} onClick={copySello} title={`Copiar sello: ${m.selloRecibido}`}>
                {copied ? 'Copiado ✓' : 'Sello'}
              </button>
            )}
          </div>
        )}
      </div>
    </td>
  );
}
