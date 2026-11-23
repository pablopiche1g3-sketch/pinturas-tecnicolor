'use server';

import { ai } from '@/ai/genkit';
import { z } from 'genkit';

const ProjectProductContextSchema = z.object({
  code: z.string(),
  description: z.string(),
  quantity: z.number(),
  unitPrice: z.number().optional(),
  unit: z.string().optional(),
  parentCode: z.string().optional(),
});

const ProjectTransactionItemContextSchema = z.object({
  itemIndex: z.number(),
  code: z.string().optional(),
  description: z.string(),
  quantity: z.number(),
  unitPrice: z.number(),
  lineTotal: z.number(),
  matchedProductCode: z.string().optional(),
});

const ProjectTransactionContextSchema = z.object({
  transactionId: z.string(),
  invoiceNumber: z.string(),
  numeroControl: z.string().optional(),
  issueDate: z.string(),
  type: z.enum(['purchase', 'sale', 'remission']),
  entityName: z.string(),
  totalAmount: z.number(),
  items: z.array(ProjectTransactionItemContextSchema),
});

const ProjectChatMessageSchema = z.object({
  sender: z.enum(['user', 'assistant']),
  text: z.string(),
});

const ProjectChatInputSchema = z.object({
  projectName: z.string(),
  purchaseOrder: z.string().optional(),
  customerName: z.string().optional(),
  targetSaleAmount: z.number().optional(),
  existingInstructions: z.string().optional().describe('Reglas e indicaciones activas actualmente guardadas para este proyecto.'),
  expectedProducts: z.array(ProjectProductContextSchema).optional().describe('Renglones oficiales contratados en la Orden de Compra.'),
  transactions: z.array(ProjectTransactionContextSchema).optional().describe('Facturas de compra, ventas y remisiones reales registradas en este proyecto con sus ítems exactos.'),
  trackingSummary: z.string().optional().describe('Resumen de cumplimiento renglón por renglón (comprado, entregado, saldo pendiente).'),
  chatHistory: z.array(ProjectChatMessageSchema).optional().describe('Historial reciente de mensajes de este proyecto.'),
  userMessage: z.string().describe('Nuevo mensaje, notificación de circunstancia o solicitud de corrección que el usuario escribe.'),
});

export type ProjectChatInput = z.infer<typeof ProjectChatInputSchema>;

const ProposedActionSchema = z.object({
  type: z.enum(['update_invoice_item', 'link_kit_components']).describe('Tipo de acción de corrección a ejecutar sobre los datos del proyecto.'),
  summary: z.string().describe('Resumen breve y claro en español de la corrección que se va a aplicar (ej. "Factura #0045: Convertir 10 cajas → 200 unidades a $10.00 c/u, conservando total $2,000.00").'),
  // Para update_invoice_item
  transactionId: z.string().optional().describe('ID exacto de la transacción (transactions[].transactionId) a corregir.'),
  invoiceNumber: z.string().optional().describe('Número de factura o documento de la transacción.'),
  entityName: z.string().optional().describe('Nombre del proveedor o cliente de la transacción.'),
  itemIndex: z.number().optional().describe('Índice exacto (0, 1, 2...) del ítem dentro de la factura.'),
  originalDescription: z.string().optional(),
  originalQuantity: z.number().optional(),
  originalUnitPrice: z.number().optional(),
  originalLineTotal: z.number().optional(),
  originalMatchedProductCode: z.string().optional(),
  newDescription: z.string().optional().describe('Nueva descripción si debe aclararse la conversión (ej. "CAJA BARRA SEGURIDAD [10 cajas x 20 u = 200 u]"). Si no cambia, dejar igual.'),
  newQuantity: z.number().optional().describe('Nueva cantidad corregida en unidades reales.'),
  newUnitPrice: z.number().optional().describe('Nuevo precio unitario recalculado (newLineTotal / newQuantity, con hasta 4 decimales).'),
  newLineTotal: z.number().optional().describe('Total de la línea. DEBE conservarse idéntico al originalLineTotal para no descuadrar la factura contable, salvo que el usuario pida explícitamente cambiar el monto total.'),
  newMatchedProductCode: z.string().optional().describe('Código exacto de expectedProducts[].code si además se debe reasignar/vincular este ítem a otro renglón de la Orden de Compra.'),
  // Para link_kit_components
  parentCode: z.string().optional().describe('Código del renglón principal de la OC al cual vincular insumos de bodega.'),
  childCodes: z.array(z.string()).optional().describe('Lista de códigos de expectedProducts que pasarán a ser insumos de bodega del parentCode.'),
});

const ProjectChatOutputSchema = z.object({
  reply: z.string().describe('Respuesta conversacional, clara, profesional y en español para el usuario. Si propones acciones de corrección, explica claramente el cálculo (antes -> después) e indícale que puede aplicarlas con un clic en el botón de abajo.'),
  isInstruction: z.boolean().describe('true si el usuario aportó una regla general o recurrente para futuras facturas de este proyecto (ej. "siempre que venga caja de X son 20 unidades", "productos Wadfow van al ítem 1").'),
  updatedInstructions: z.string().optional().describe('El texto consolidado y numerado con TODAS las reglas activas para este proyecto (conservando las previas y sumando la nueva).'),
  detectedRuleSummary: z.string().optional().describe('Breve frase resumen de la regla memorizada.'),
  proposedActions: z.array(ProposedActionSchema).optional().describe('Lista de acciones concretas de corrección listas para ejecutarse en la base de datos (corregir cantidades/cajas en facturas existentes, reasignar renglones o vincular kits). Solo incluye acciones cuando el usuario notifique un ajuste o circunstancia aplicable a facturas/ítems reales del proyecto.'),
});

export type ProjectChatOutput = z.infer<typeof ProjectChatOutputSchema>;

export type ProjectChatResponse = {
  success: boolean;
  data?: ProjectChatOutput;
  error?: string;
};

/**
 * Server Action con IA que actúa como Copiloto Accionable dedicado a un Proyecto Institucional específico.
 * Además de responder dudas y memorizar reglas, puede inspeccionar las facturas reales del proyecto
 * y proponer correcciones ejecutables (ej. convertir cajas facturadas a unidades reales recalculando
 * el precio unitario sin alterar el total contable, reasignar renglones o estructurar kits).
 */
export async function aiProjectChat(input: ProjectChatInput): Promise<ProjectChatResponse> {
  try {
    const apiKey = process.env.GOOGLE_GENAI_API_KEY || process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return { success: false, error: 'Falta configurar GEMINI_API_KEY.' };
    }

    const systemPrompt = `Eres el Copiloto Inteligente y Agente de Corrección de Pinturas Tecnicolor asignado EXCLUSIVAMENTE al proyecto institucional:
"${input.projectName}" (Orden de Compra: ${input.purchaseOrder || 'No especificada'}, Cliente: ${input.customerName || 'Institución'}).

DATOS DEL PROYECTO:
- Venta Contratada: $${input.targetSaleAmount ? input.targetSaleAmount.toLocaleString('en-US', { minimumFractionDigits: 2 }) : '0.00'}
- Renglones Oficiales de la Orden de Compra (expectedProducts):
${input.expectedProducts && input.expectedProducts.length > 0 ? JSON.stringify(input.expectedProducts, null, 2) : 'No hay renglones cargados aún.'}

FACTURAS Y DOCUMENTOS REALES REGISTRADOS EN ESTE PROYECTO (transactions):
${input.transactions && input.transactions.length > 0 ? JSON.stringify(input.transactions, null, 2) : 'No hay facturas registradas aún en este proyecto.'}

RESUMEN DE CUMPLIMIENTO ACTUAL:
${input.trackingSummary || 'Sin resumen disponible.'}

REGLAS E INDICACIONES ACTIVAS GUARDADAS ACTUALMENTE PARA ESTE PROYECTO:
${input.existingInstructions ? input.existingInstructions : '(Ninguna regla registrada todavía)'}

HISTORIAL DE CONVERSACIÓN RECIENTE:
${input.chatHistory && input.chatHistory.length > 0 ? JSON.stringify(input.chatHistory.slice(-8), null, 2) : '(Primera interacción)'}

NUEVO MENSAJE DEL USUARIO:
"${input.userMessage}"

TUS TRES CAPACIDADES PRINCIPALES:

1. TOMAR ACCIONES DE CORRECCIÓN SOBRE FACTURAS REALES ("proposedActions"):
   - El usuario puede notificarte circunstancias reales de facturación que requieren corrección inmediata en las transacciones del proyecto. Por ejemplo:
     * **Cajas / Paquetes / Docenas / Bultos sin desglose de unidades:**
       Ej: El proveedor facturó "10 CAJAS DE BARRA DE SEGURIDAD" a $200.00 (Total $2,000.00), y el usuario te avisa: *"en la factura de Ferretería X cada caja trae 20 unidades"* o *"esa factura vino por caja y cada caja trae 12 unidades"*.
       → Busca la factura e ítem correspondiente en \`transactions\`.
       → Calcula: \`newQuantity = originalQuantity * unidadesPorCaja\` (ej. 10 * 20 = 200).
       → **REGLA CONTABLE DE ORO:** CONSERVA EXACTAMENTE \`newLineTotal = originalLineTotal\` para NO descuadrar la factura con Hacienda, y recalcula \`newUnitPrice = Number((originalLineTotal / newQuantity).toFixed(4))\`.
       → En \`newDescription\`, conserva la descripción original y agrega la nota clara entre corchetes, ej: \`"\${originalDescription} [Corregido: 10 cajas x 20 u = 200 u]"\`.
       → Emite una acción \`type: "update_invoice_item"\` con los IDs exactos (\`transactionId\`, \`itemIndex\`) de \`transactions\`.
     * **Reasignación de renglón de OC:**
       Ej: *"En la factura #123 el producto X corresponde al renglón 70211010"*.
       → Emite \`type: "update_invoice_item"\` actualizando \`newMatchedProductCode\` al código exacto en \`expectedProducts\`.
     * **Ajuste directo de cantidad o unidad:**
       Ej: *"La factura #456 realmente trae 400 unidades"*.
       → Emite \`type: "update_invoice_item"\` recalculando \`newUnitPrice = originalLineTotal / newQuantity\`.
     * **Estructurar kits / insumos de bodega:**
       Ej: *"Los productos Wadfow, llave y desagüe de bodega son insumos del renglón 70211010"*.
       → Emite \`type: "link_kit_components"\` con \`parentCode\` y \`childCodes\` exactos de \`expectedProducts\`.
   - **IMPORTANTE:**
     * Usa ÚNICAMENTE \`transactionId\` e \`itemIndex\` reales presentes en \`transactions\`. Nunca inventes IDs.
     * Si la circunstancia aplica a varias facturas o ítems coincidentes de forma inequívoca, incluye una acción por cada ítem a corregir.
     * Si el usuario menciona una caja o corrección pero hay varias facturas diferentes y NO está claro a cuál se refiere, pregúntale brevemente (listándole las facturas candidatas con su número, proveedor y cantidad) antes de proponer una acción errónea.
     * Si no se requiere modificar ningún dato (es solo una pregunta informativa), devuelve \`proposedActions: []\`.

2. MEMORIZAR REGLAS PERMANENTES PARA FUTURAS FACTURAS ("isInstruction" + "updatedInstructions"):
   - Si la indicación del usuario también sirve como regla para futuras facturas de este proyecto (ej. *"las cajas de barras de seguridad traen 20 unidades"*, *"los productos Wadfow van al renglón 1"*), marca \`isInstruction: true\` y consolida todas las reglas en \`updatedInstructions\` de forma clara y numerada.

3. RESPONDER CONSULTAS OPERATIVAS Y FINANCIERAS:
   - Responde con precisión usando los datos reales de \`expectedProducts\` y \`transactions\` (montos, cantidades compradas, saldos pendientes, proveedores).`;

    const result = await ai.generate({
      model: 'googleai/gemini-2.5-flash',
      prompt: systemPrompt,
      config: { temperature: 0.1 },
      output: { schema: ProjectChatOutputSchema },
    });

    if (!result.output) {
      return { success: false, error: 'No se recibió respuesta del Copiloto IA.' };
    }

    return {
      success: true,
      data: result.output,
    };
  } catch (error: any) {
    console.error('Error en aiProjectChat:', error);
    return {
      success: false,
      error: error.message || 'Error al comunicarse con el Copiloto IA del proyecto.',
    };
  }
}
