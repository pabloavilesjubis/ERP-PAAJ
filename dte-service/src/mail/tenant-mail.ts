import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import nodemailer from 'nodemailer';
import { decryptSecret, encryptSecret } from '../auth/crypto.js';
import { buildDteFiles } from '../beon/pdf.js';
import type { DteRecord } from '../beon/storage.js';
import { query } from '../db/client.js';
import { ValidationError } from '../errors.js';

/**
 * Envío de DTE por correo con la cuenta de cada empresa (Gmail + contraseña de
 * aplicación). El PDF y el JSON del DTE van adjuntos; el JSON es el documento
 * firmado tal como lo exige el MH para el receptor.
 */

export interface MailSettings {
  smtp_host: string;
  smtp_port: number;
  smtp_user: string;
  from_name: string | null;
  reply_to: string | null;
  cc: string | null;
  auto_send: boolean;
  verified_at: string | null;
}

interface MailRow extends MailSettings { smtp_password_enc: string }

export async function getMailSettings(tenantId: number): Promise<MailSettings | null> {
  const r = await query<MailRow>('SELECT * FROM tenant_mail WHERE tenant_id = $1', [tenantId]);
  const row = r.rows[0];
  if (!row) return null;
  const { smtp_password_enc: _secret, ...rest } = row;
  return rest;
}

export async function saveMailSettings(tenantId: number, s: {
  smtp_user: string; app_password?: string | null; from_name?: string | null; reply_to?: string | null; cc?: string | null;
  auto_send: boolean; smtp_host?: string; smtp_port?: number;
}): Promise<void> {
  const prev = await query<{ smtp_password_enc: string }>('SELECT smtp_password_enc FROM tenant_mail WHERE tenant_id = $1', [tenantId]);
  // Gmail muestra la contraseña de aplicación en grupos de 4 con espacios
  const pass = s.app_password?.replace(/\s+/g, '');
  if (!pass && !prev.rows[0]) throw new ValidationError('Pega la contraseña de aplicación de Gmail (16 letras)');
  const enc = pass ? encryptSecret(pass) : prev.rows[0]!.smtp_password_enc;
  await query(`
    INSERT INTO tenant_mail (tenant_id, smtp_host, smtp_port, smtp_user, smtp_password_enc, from_name, reply_to, cc, auto_send, verified_at, updated_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NULL, NOW())
    ON CONFLICT (tenant_id) DO UPDATE SET smtp_host = EXCLUDED.smtp_host, smtp_port = EXCLUDED.smtp_port,
      smtp_user = EXCLUDED.smtp_user, smtp_password_enc = EXCLUDED.smtp_password_enc, from_name = EXCLUDED.from_name,
      reply_to = EXCLUDED.reply_to, cc = EXCLUDED.cc, auto_send = EXCLUDED.auto_send,
      verified_at = CASE WHEN $10 THEN NULL ELSE tenant_mail.verified_at END, updated_at = NOW()`,
  [tenantId, s.smtp_host ?? 'smtp.gmail.com', s.smtp_port ?? 465, s.smtp_user.trim(), enc,
    s.from_name?.trim() || null, s.reply_to?.trim() || null, s.cc?.trim() || null, s.auto_send, !!pass]);
}

async function transportFor(tenantId: number) {
  const r = await query<MailRow>('SELECT * FROM tenant_mail WHERE tenant_id = $1', [tenantId]);
  const row = r.rows[0];
  if (!row) throw new ValidationError('Configura primero el correo de envío en Mi empresa → Datos fiscales');
  const transporter = nodemailer.createTransport({
    host: row.smtp_host, port: row.smtp_port, secure: row.smtp_port === 465,
    auth: { user: row.smtp_user, pass: decryptSecret(row.smtp_password_enc) },
  });
  const from = row.from_name ? `"${row.from_name.replace(/"/g, '')}" <${row.smtp_user}>` : row.smtp_user;
  return { transporter, from, row };
}

/** Explica en español los errores típicos de Gmail. */
function explain(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (/Username and Password not accepted|535|BadCredentials|Invalid login/i.test(msg)) {
    return 'Gmail rechazó el usuario o la contraseña de aplicación. Revisa que el correo sea exacto y que la contraseña sea la de aplicación (16 letras), no la normal.';
  }
  if (/Application-specific password required|534/i.test(msg)) {
    return 'Gmail pide una contraseña de aplicación: activa la verificación en dos pasos y crea una en myaccount.google.com/apppasswords.';
  }
  if (/ETIMEDOUT|ECONNREFUSED|ENOTFOUND/i.test(msg)) return `No se pudo conectar con el servidor de correo (${msg}).`;
  return msg;
}

/** Envía un correo de prueba a la misma cuenta y marca la configuración como verificada. */
export async function sendTestMail(tenantId: number, empresa: string): Promise<{ to: string }> {
  const { transporter, from, row } = await transportFor(tenantId);
  try {
    await transporter.sendMail({
      from, to: row.smtp_user, subject: `Prueba de envío de DTE · ${empresa}`,
      text: `La cuenta ${row.smtp_user} quedó lista para enviar los documentos tributarios electrónicos de ${empresa} desde el ERP.`,
    });
  } catch (e) {
    throw new ValidationError(explain(e));
  }
  await query('UPDATE tenant_mail SET verified_at = NOW() WHERE tenant_id = $1', [tenantId]);
  return { to: row.smtp_user };
}

const NOMBRE_DTE: Record<string, string> = {
  '01': 'Factura', '03': 'Comprobante de Crédito Fiscal', '05': 'Nota de Crédito', '11': 'Factura de Exportación', '14': 'Factura de Sujeto Excluido',
};

/**
 * Envía el DTE (PDF + JSON) al receptor. Regenera el PDF si no está en disco.
 * Registra el resultado en dtes.email_envio.
 */
export async function sendDteMail(tenantId: number, codigoGeneracion: string, storageDir: string, to?: string | null,
  opts: { pdf?: Buffer | null; auto?: boolean; cc?: string | null } = {}): Promise<{ to: string[]; cc?: string[]; skipped?: string }> {
  const r = await query<DteRecord & { tenant_id: number }>('SELECT * FROM dtes WHERE tenant_id = $1 AND codigo_generacion = $2', [tenantId, codigoGeneracion]);
  const rec = r.rows[0];
  if (!rec) throw new ValidationError('Ese DTE no existe en esta empresa');
  const dte = rec.dte_json as unknown as Record<string, Record<string, unknown> | null>;
  const destino = (to?.trim() || rec.receptor_correo || (dte.receptor?.correo as string | undefined) || (dte.sujetoExcluido?.correo as string | undefined) || '').trim();
  if (opts.auto) {
    // Envío automático tras emitir: solo si la empresa lo tiene activo y el cliente trae correo
    const cfg = await getMailSettings(tenantId);
    if (!cfg) return { to: [], skipped: 'sin_configuracion' };
    if (!cfg.auto_send) return { to: [], skipped: 'automatico_apagado' };
    if (!destino) return { to: [], skipped: 'cliente_sin_correo' };
  }
  if (!destino) throw new ValidationError('El DTE no tiene correo del receptor: indica a quién enviarlo');
  const { transporter, from, row } = await transportFor(tenantId);

  const outDir = path.join(storageDir, 'files');
  const pdfPath = path.join(outDir, `${rec.codigo_generacion}.pdf`);
  let pdf: Buffer;
  if (opts.pdf?.length) {
    // El PDF que genera el ERP (el mismo que se descarga, con el logo de la empresa)
    if (opts.pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new ValidationError('El archivo enviado no es un PDF');
    await mkdir(outDir, { recursive: true });
    await writeFile(pdfPath, opts.pdf);
    pdf = opts.pdf;
  } else try { pdf = await readFile(pdfPath); } catch {
    await buildDteFiles({ rec: { ...rec, erp_invoice_id: rec.codigo_generacion } as DteRecord, outDir, tenantId });
    pdf = await readFile(pdfPath);
  }
  const json = Buffer.from(JSON.stringify({ ...(rec.dte_json as object), firmaElectronica: rec.documento_jws, selloRecibido: rec.sello_recibido }, null, 2));
  const emisor = (dte.emisor?.nombre as string | undefined) ?? '';
  const tipo = NOMBRE_DTE[rec.tipo_dte] ?? 'Documento tributario electrónico';
  const fecha = String(rec.fec_emi).slice(0, 10);
  const html = `
    <p>Estimado cliente:</p>
    <p>Adjuntamos su <strong>${tipo}</strong> electrónico emitido por <strong>${emisor}</strong>.</p>
    <table cellpadding="4" style="border-collapse:collapse;font-size:14px">
      <tr><td style="color:#666">Número de control</td><td><strong>${rec.numero_control}</strong></td></tr>
      <tr><td style="color:#666">Código de generación</td><td>${rec.codigo_generacion}</td></tr>
      <tr><td style="color:#666">Sello de recepción</td><td>${rec.sello_recibido ?? ''}</td></tr>
      <tr><td style="color:#666">Fecha de emisión</td><td>${fecha}</td></tr>
    </table>
    <p>Puede verificarlo en <a href="https://admin.factura.gob.sv/consultaPublica?ambiente=${rec.ambiente}&codGen=${rec.codigo_generacion}&fechaEmi=${fecha}">el portal del Ministerio de Hacienda</a>.</p>
    <p>Saludos,<br>${row.from_name || emisor}</p>`;
  const toList = destino.split(/[,;]/).map(s => s.trim()).filter(Boolean);
  // Copia: la de la configuración de la empresa más la indicada en este envío
  const ccList = [...new Set([row.cc, opts.cc].flatMap(v => (v ?? '').split(/[,;]/)).map(v => v.trim()).filter(Boolean))];
  try {
    await transporter.sendMail({
      from, to: toList, cc: ccList.length ? ccList : undefined, replyTo: row.reply_to || undefined,
      subject: `${tipo} ${rec.numero_control} · ${emisor}`, html,
      attachments: [
        { filename: `${rec.numero_control}.pdf`, content: pdf, contentType: 'application/pdf' },
        { filename: `${rec.numero_control}.json`, content: json, contentType: 'application/json' },
      ],
    });
  } catch (e) {
    const error = explain(e);
    await query(`UPDATE dtes SET email_envio = $3::JSONB WHERE tenant_id = $1 AND codigo_generacion = $2`,
      [tenantId, codigoGeneracion, JSON.stringify({ to: toList, at: new Date().toISOString(), ok: false, error })]);
    throw new ValidationError(error);
  }
  await query(`UPDATE dtes SET email_envio = $3::JSONB WHERE tenant_id = $1 AND codigo_generacion = $2`,
    [tenantId, codigoGeneracion, JSON.stringify({ to: toList, cc: ccList, at: new Date().toISOString(), ok: true })]);
  return { to: toList, cc: ccList };
}
