-- Cuenta de correo con que cada empresa envía sus DTE (Gmail con contraseña de aplicación)
CREATE TABLE IF NOT EXISTS tenant_mail (
  tenant_id          BIGINT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  smtp_host          TEXT NOT NULL DEFAULT 'smtp.gmail.com',
  smtp_port          INT  NOT NULL DEFAULT 465,
  smtp_user          TEXT NOT NULL,
  smtp_password_enc  TEXT NOT NULL,
  from_name          TEXT,
  reply_to           TEXT,
  cc                 TEXT,
  auto_send          BOOLEAN NOT NULL DEFAULT TRUE,
  verified_at        TIMESTAMPTZ,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Último envío por correo de cada DTE (a quién, cuándo, error si lo hubo)
ALTER TABLE dtes ADD COLUMN IF NOT EXISTS email_envio JSONB;
