export type ContribuyenteTipo = 'Cliente' | 'Proveedor' | 'Ambos';

export interface Contribuyente {
  id: string;
  nombre: string;
  nit: string;
  /** DUI — alternativo al NIT cuando es persona natural reportada por DUI (F-14). */
  dui?: string;
  nrc: string;
  giro?: string;
  telefono?: string;
  email?: string;
  /** Dirección — texto libre / complemento (calle, colonia, número). */
  direccion?: string;
  /** CAT-012 — código de departamento (2 dígitos). Para emisión DTE. */
  departamento?: string;
  /** CAT-013 — código de municipio (2 dígitos), único dentro del departamento. */
  municipio?: string;
  /** CAT-019 — código de actividad económica (CIIU rev. 4). */
  codActividad?: string;
  tipo: ContribuyenteTipo;
}

export interface VentaConsumidorMetadata {
  orden?: string;
  numeroControl?: string;
  codigoGeneracion?: string;
  selloRecibido?: string;
  hora?: string;
  autorizadoPor?: string;
  cliente?: string;
  tipoDocumento?: string;
  numeroDocumento?: string;
  subtotal?: string;
  iva?: string;
  /** Porción EXENTA de IVA de la venta (ítems marcados "Exento"), con IVA incl.
   *  como el resto del FCF. El anexo la lleva a la columna "Ventas exentas". */
  exento?: string;
  /**
   * PREFACTURA (borrador interno): si está presente, esta "venta" NO es un DTE
   * emitido — quedó pendiente de transmitir al MH (sin sello). Guarda el carrito
   * para poder promoverla luego a FCF/CCF y generar un PDF sin sello. Las
   * prefacturas se excluyen de totales, anexos y listados de ventas reales.
   */
  prefactura?: PrefacturaSnapshot;
  source?: 'pos' | 'manual';
  /** Origen real del DTE — para reportes/conciliación. 'POS' = UI ERP · 'BEON' = API externa. */
  origen?: 'POS' | 'BEON' | 'API';
  /** Vendedor / cajero (lo pasa BEON en el body o lo setea el POS). */
  vendedorNombre?: string;
  /** ID del sale en BEON, para conciliación inversa. */
  beonSaleId?: string;
  /** JWS compacto del DTE firmado — preserva el JSON original en payload base64. */
  documentoJws?: string;
  /** Si se ejecutó una anulación contra este DTE, el código del evento + sello. */
  anulado?: boolean;
  codigoEventoAnulacion?: string;
  selloEventoAnulacion?: string;
  fechaAnulacion?: string;
  motivoAnulacion?: string;
}

export interface VentaConsumidor {
  id: string;
  fecha: string;
  descripcion: string;
  monto: string;
  notas?: string;
  metadata?: VentaConsumidorMetadata;
}

export interface VentaContribuyenteMetadata {
  claseDocumento?: ClaseDocumento;
  tipoDocumento?: string;        // '03' = CCF (típico), '11' = exportación
  numeroDocumento?: string;      // Cód. Generación (DTE) o correlativo
  numeroControl?: string;        // DTE-03-... opcional
  selloRecibido?: string;
  nit?: string;                  // del cliente
  /**
   * Monto retenido en concepto de Renta (ISR) por el cliente cuando es Sujeto
   * de Retención. Típicamente 10% del gravado para servicios profesionales o
   * contratos con grandes contribuyentes. Si > 0, esta venta NO entra en la
   * base del Pago a Cuenta del 1.75% — porque ya pagó ISR vía la retención.
   */
  retencionRenta?: string;
  source?: 'manual' | 'imported';
  /** Origen real del DTE — para reportes/conciliación. */
  origen?: 'POS' | 'BEON' | 'API';
  vendedorNombre?: string;
  beonSaleId?: string;
  pdfPath?: string;              // si más adelante se adjunta PDF
  pdfFilename?: string;
  /** JWS compacto del DTE firmado — preserva el JSON original en payload base64. */
  documentoJws?: string;
  /** Si se ejecutó una anulación contra este DTE, el código del evento + sello. */
  anulado?: boolean;
  codigoEventoAnulacion?: string;
  selloEventoAnulacion?: string;
  fechaAnulacion?: string;
  motivoAnulacion?: string;
  /** Si esta venta es una Nota de Crédito, referencia al CCF original. */
  ncRelacionadaCodigo?: string;     // codigoGeneracion del CCF al que ajusta
}

export interface VentaContribuyente {
  id: string;
  fecha: string;
  cliente: string;
  nrc: string;
  descripcion: string;
  gravado: string;
  exento: string;
  notas?: string;
  metadata?: VentaContribuyenteMetadata;
}

/** Clase de documento según F-930 del MH:
 *   1 = Impreso por imprenta o tiquete
 *   2 = Formulario único
 *   3 = Otros
 *   4 = Documento Tributario Electrónico (DTE)
 */
export type ClaseDocumento = '1' | '2' | '3' | '4';

/** Tipo de documento (códigos del MH): 03=CCF, 14=Sujeto Excluido, etc. */
export interface CompraMetadata {
  /**
   * gasto_financiero: intereses de préstamos y tarjetas, deducibles en renta, sin IVA acreditable.
   * gasto_medico: medicinas y doctores (farmacias, médicos, hospitales), gasto personal sin IVA acreditable.
   */
  categoria?: 'gasto_financiero' | 'gasto_medico' | string;
  /** Parte de intereses del documento (el resto: capital, pólizas, comisiones) */
  intereses?: string;
  detalleIntereses?: Array<{ fecha?: string; descripcion: string; monto: number }>;
  otrosCargos?: Array<{ fecha?: string; descripcion: string; monto: number }>;
  deducibleRenta?: boolean;
  /** El JSON del DTE no traía el sello de recepción del MH */
  selloPendiente?: boolean;
  /** Estado de cuenta: tarjeta/cuenta enmascarada y fecha de corte */
  cuenta?: string;
  fechaCorte?: string;
  origen?: string;
  claseDocumento?: ClaseDocumento;
  tipoDocumento?: string;        // '03', '14', '05', etc.
  numeroDocumento?: string;      // Cód. Generación (DTE) o correlativo (impreso)
  numeroControl?: string;        // DTE-03-... opcional
  selloRecibido?: string;        // opcional para DTE
  // Campos de clasificación contable (defaults configurables):
  tipoOperacion?: string;        // '1' = Local
  clasificacion?: string;        // '1'=Costo, '2'=Gasto
  sector?: string;               // '1'=Industria, '2'=Comercio, '3'=Servicio
  tipoCostoGasto?: string;       // libre
  numeroAnexo?: string;          // libre
  /** NIT del proveedor — necesario para el F-14 (ISR usa NIT, no NRC). */
  nit?: string;
  /** DUI del proveedor (alternativo al NIT para personas naturales). */
  dui?: string;
  /** Para F-14: tipo de persona del proveedor — afecta el código MH y el subtipo. */
  tipoPersona?: 'natural' | 'juridica';
  /**
   * Código de retención del MH (campo 2 del F-14). Default 9300 para natural,
   * 9450 para jurídica. Otros códigos posibles: 9438, 9642, 9705 (servicios
   * marítimos, etc.).
   */
  retencionCodigoMH?: string;
  /**
   * Monto retenido en concepto de Renta (ISR) cuando NOSOTROS somos Sujeto de
   * Retención y le retuvimos 10% al proveedor (servicios profesionales,
   * contratos, etc.). Esto va al F-14 mensual.
   */
  retencionRenta?: string;
  /**
   * Tipo de operación del F-14 (campo 6): "01" empleados · "11" servicios
   * profesionales · "36" servicios del exterior · "60" empleados sin ISR.
   * Default "11" para CCF de servicios.
   */
  retencionConcepto?: string;
  /**
   * Código de ingreso del F-14 (campo 22). Validado por el portal contra la
   * clase de contribuyente. Valores típicos:
   *   "2" → Natural común (empleados, servicios profesionales)
   *   "4" → Jurídica (servicios del exterior)
   *   "5" → Casos especiales / honorarios eventuales
   *   "1" → Eventual
   */
  retencionCodigoIngreso?: string;
  /**
   * AFP retenida al empleado (campo 12 del F-14). Aplica solo cuando el
   * tipo de operación (retencionConcepto) es "01" o "60" (planilla).
   * Default sugerido: 7.25% × salario base.
   */
  afpRetenido?: string;
  /**
   * ISSS retenido al empleado (campo 13 del F-14). Aplica solo cuando
   * retencionConcepto es "01" o "60". Default sugerido: 3% × salario,
   * con tope de $30 (sobre techo cotizable de $1000).
   */
  isssRetenido?: string;
  /** Compra sin crédito fiscal (factura de consumidor final): IVA pagado que forma parte del costo. */
  ivaNoDeducible?: string;
  /** 'pos' = FSE emitido desde el POS (CIPA compra al sujeto excluido). */
  source?: 'manual' | 'imported' | 'pos';
  /** JWS del FSE emitido — preserva el JSON original (PDF/JSON en DTEs emitidos). */
  documentoJws?: string;
  anulado?: boolean;
  codigoEventoAnulacion?: string;
  selloEventoAnulacion?: string;
  fechaAnulacion?: string;
  motivoAnulacion?: string;
  // Archivo PDF adjunto (Supabase Storage):
  pdfPath?: string;              // path relativo dentro del bucket "compras-pdfs"
  pdfFilename?: string;          // nombre original del archivo para mostrar
}

/** Archivos adjuntos a una compra en el backend (sin el contenido). */
export interface CompraAdjuntos {
  pdf?: { filename: string; size: number };
  json?: { filename: string; size: number };
}

export interface Compra {
  id: string;
  fecha: string;
  proveedor: string;
  nrc: string;
  descripcion: string;
  monto: string;
  ivaCredito: string;
  notas?: string;
  metadata?: CompraMetadata;
  /** PDF/JSON guardados en el backend (/v2/compras/:id/adjuntos). */
  adjuntos?: CompraAdjuntos;
}

/* ──────────────────────── Productos / catálogo POS ──────────────────────── */

export type ProductoTipo = 'bien' | 'servicio';

export interface Producto {
  id: string;
  codigo?: string;             // SKU interno opcional
  nombre: string;
  descripcion?: string;
  tipo: ProductoTipo;
  /** Precio unitario por defecto, SIN IVA. El cálculo final depende del DTE
   *  (FCF lo presenta con IVA incluido; CCF separa el IVA). */
  precioUnitario: string;
  /** Unidad de medida según CAT-014 del MH (ej. 59 = "Unidad"). */
  uniMedida: number;
  /** Código de actividad económica del MH (ej. 47711). Si está vacío usa
   *  el del emisor — útil cuando un mismo emisor vende productos de actividades
   *  distintas. */
  codActividad?: string;
  activo: boolean;
  /**
   * Cómo está expresado el precio: 'mas_iva' = precio sin IVA (se le suma el 13 %),
   * 'con_iva' = el IVA ya va incluido. Sin valor: como antes, según el documento
   * (factura de consumidor con IVA incluido, CCF sin IVA).
   */
  precioModo?: PrecioModo;
  /**
   * Operación EXENTA de IVA. Si es true, al facturar el monto viaja como
   * `ventaExenta` del DTE (no `ventaGravada`), NO se le aplica el 13 % y el ítem
   * no lleva el tributo IVA. Default/undefined = gravado con IVA (lo normal).
   */
  exento?: boolean;
}

export type PrecioModo = 'mas_iva' | 'con_iva';

/** Snapshot del carrito del POS para una prefactura (borrador sin emitir). */
export interface PrefacturaLinea {
  productoId: string;
  codigo?: string;
  nombre: string;
  tipo: ProductoTipo;
  uniMedida: number;
  cantidad: number;
  precioUnitario: number;
  modo?: PrecioModo;
  exento?: boolean;
}

export interface PrefacturaSnapshot {
  /** Cliente seleccionado al crear la prefactura (puede ser null = consumidor). */
  clienteId: string | null;
  /** ISO de creación. */
  createdAt: string;
  /** Líneas del carrito tal cual (precio sin convertir; la convención se aplica
   *  al promover según el tipo elegido FCF/CCF). */
  lines: PrefacturaLinea[];
}

/* ──────────────────────── Correlativos DTE ──────────────────────── */

/**
 * Trackea el último consecutivo emitido EXITOSAMENTE al MH por tipo de DTE.
 * El siguiente envío usa `ultimoConsecutivo + 1`. Sin esto, dos emisiones
 * podrían usar el mismo número y MH rechazaría duplicados.
 *
 * Convención: ultimoConsecutivo = 0 significa "nunca se ha emitido" → próximo = 1.
 * Asume un solo (establecimiento, puntoVenta) por empresa (caso típico PyME).
 */
export type TipoDteCode = '01' | '03' | '05' | '14' | '06' | '11';

export interface CorrelativoDte {
  id: string;
  tipoDte: TipoDteCode;
  ultimoConsecutivo: number;
}

export type ReporteTipo =
  | 'anexo_consumidor_final'
  | 'anexo_compras'
  | 'anexo_ventas_contribuyente'
  | 'f14_retenciones';

export interface ReporteGenerado {
  id: string;
  tipo: ReporteTipo;
  periodoYear: number;
  periodoMonth: number;          // 1-12
  filename: string;
  csvContent: string;
  rowCount: number;
  totalAmount: string;
  generatedAt: string;           // ISO timestamp
}

export interface AppData {
  ventasConsumidor: VentaConsumidor[];
  ventasContribuyente: VentaContribuyente[];
  compras: Compra[];
  contribuyentes: Contribuyente[];
  productos: Producto[];
  correlativosDte: CorrelativoDte[];
  reportesGenerados: ReporteGenerado[];
}

export type AppCollection = keyof AppData;
