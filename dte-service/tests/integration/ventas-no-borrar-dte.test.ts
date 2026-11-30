import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { auth, createTenant, db, hasDb, type TestTenant } from './helpers.js';

describe.skipIf(!hasDb)('una venta con DTE emitido no se borra', () => {
  let app: FastifyInstance;
  let t: TestTenant;
  beforeAll(async () => {
    const { errorHandler } = await import('../../src/http/error-handler.js');
    const { registerV2EntityRoutes } = await import('../../src/v2/entity.routes.js');
    app = Fastify({ logger: false });
    app.setErrorHandler(errorHandler);
    registerV2EntityRoutes(app);
    await app.ready();
    t = await createTenant();
  });
  afterAll(async () => { await app?.close(); });

  it('con sello del MH: 409 y la venta sigue; sin DTE: se borra', async () => {
    const { query } = await db();
    const conDte = (await query<{ id: number }>(`INSERT INTO ventas (tenant_id, kind, fecha, descripcion, monto, metadata)
      VALUES ($1, 'consumidor', '2026-11-30', 'x', 113, '{"selloRecibido": "2026ABC", "codigoGeneracion": "AAAA-1"}') RETURNING id`, [t.tenantId])).rows[0]!.id;
    const sinDte = (await query<{ id: number }>(`INSERT INTO ventas (tenant_id, kind, fecha, descripcion, monto)
      VALUES ($1, 'consumidor', '2026-11-30', 'manual', 10) RETURNING id`, [t.tenantId])).rows[0]!.id;
    const r1 = await app.inject({ method: 'DELETE', url: `/v2/ventas/${conDte}`, headers: auth(t.token) });
    expect(r1.statusCode, r1.body).toBe(409);
    expect((await query('SELECT 1 FROM ventas WHERE id = $1', [conDte])).rows).toHaveLength(1);
    const r2 = await app.inject({ method: 'DELETE', url: `/v2/ventas/${sinDte}`, headers: auth(t.token) });
    expect(r2.statusCode).toBe(200);
    expect((await query('SELECT 1 FROM ventas WHERE id = $1', [sinDte])).rows).toHaveLength(0);
  });
});
