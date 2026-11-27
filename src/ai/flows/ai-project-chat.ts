'use server';

import { generateWithFallback } from '@/ai/genkit';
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
  existingInstructions: z.string().optional(),
  expectedProducts: z.array(ProjectProductContextSchema).optional(),
  transactions: z.array(ProjectTransactionContextSchema).optional(),
  trackingSummary: z.string().optional(),
  chatHistory: z.array(ProjectChatMessageSchema).optional(),
  userMessage: z.string(),
});

export type ProjectChatInput = z.infer<typeof ProjectChatInputSchema>;

const ProposedActionSchema = z.object({
  type: z.enum([
    'update_invoice_item',
    'bulk_update_invoices',
    'update_expected_product',
    'link_kit_components',
  ]).describe('Tipo de cambio real a ejecutar inmediatamente en la base de datos.'),
  summary: z.string().describe('Resumen corto en español del cambio aplicado (máx 120 caracteres).'),
  // Para update_invoice_item
  transactionId: z.string().optional().describe('ID exacto de la factura (txId) a corregir.'),
  invoiceNumber: z.string().optional(),
  entityName: z.string().optional(),
  itemIndex: z.number().optional().describe('Índice exacto (0, 1, 2...) del ítem en la factura.'),
  originalDescription: z.string().optional(),
  originalQuantity: z.number().optional(),
  originalUnitPrice: z.number().optional(),
  originalLineTotal: z.number().optional(),
  originalMatchedProductCode: z.string().optional(),
  newDescription: z.string().optional(),
  newQuantity: z.number().optional(),
  newUnitPrice: z.number().optional(),
  newLineTotal: z.number().optional(),
  newMatchedProductCode: z.string().optional().describe('Código exacto de un renglón de la OC (expectedProducts[].code).'),
  // Para bulk_update_invoices (aplica a TODAS las facturas que coincidan con palabra clave y/o proveedor)
  keywordFilter: z.string().optional().describe('Palabra o frase clave presente en la descripción del producto en la factura (ej. "wadfow", "caja", "barra", "llave").'),
  supplierFilter: z.string().optional().describe('Nombre parcial del proveedor si aplica solo a un proveedor (opcional).'),
  quantityMultiplier: z.number().optional().describe('Si las cajas/paquetes se convierten a unidades: multiplicador por caja (ej. 20 si cada caja trae 20 unidades). Recalcula unitPrice conservando lineTotal.'),
  // Para update_expected_product
  productCode: z.string().optional().describe('Código exacto del renglón de OC a modificar o eliminar.'),
  deleteProduct: z.boolean().optional().describe('true para eliminar ese renglón de la OC.'),
  // Para link_kit_components
  parentCode: z.string().optional().describe('Código del renglón oficial padre.'),
  childCodes: z.array(z.string()).optional().describe('Códigos exactos de productos que pasarán a ser insumos del parentCode.'),
});

const ProjectChatOutputSchema = z.object({
  reply: z.string().describe('Respuesta corta, directa y clara en español (máx 3-4 líneas). Si incluiste proposedActions, confirma exactamente qué cambio se ejecutó.'),
  isInstruction: z.boolean().describe('true si el usuario dio una regla reutilizable para futuras facturas de este proyecto.'),
  updatedInstructions: z.string().optional().describe('Lista numerada compacta de todas las reglas activas del proyecto.'),
  detectedRuleSummary: z.string().optional().describe('Resumen corto de la regla.'),
  proposedActions: z.array(ProposedActionSchema).optional().describe('OBLIGATORIO incluir acciones concretas cuando el usuario pida corregir cantidades/cajas, vincular/unificar productos, cambiar renglones o ajustar ítems existentes.'),
});

export type ProjectChatOutput = z.infer<typeof ProjectChatOutputSchema>;

export type ProjectChatResponse = {
  success: boolean;
  data?: ProjectChatOutput;
  error?: string;
};

/**
 * Formatea los datos del proyecto en texto ultracompacto (1 línea por ítem)
 * para reducir latencia en ~80% y mejorar la precisión de acciones.
 */
function buildCompactContext(input: ProjectChatInput): { ocText: string; txText: string } {
  const products = input.expectedProducts || [];
  // Priorizar renglones oficiales y truncar descripciones largas
  const ocLines = products.slice(0, 150).map((ep, idx) => {
    const desc = (ep.description || '').replace(/\s+/g, ' ').slice(0, 75);
    const parent = ep.parentCode ? ` [insumo de ${ep.parentCode}]` : '';
    return `#${idx + 1} [${ep.code}] ${desc} | cant:${ep.quantity} | pu:$${ep.unitPrice ?? 0}${parent}`;
  });
  const ocText = ocLines.length > 0 ? ocLines.join('\n') : '(Sin renglones)';

  const txs = input.transactions || [];
  const txLines: string[] = [];
  for (const tx of txs.slice(0, 40)) {
    const itemSummary = (tx.items || []).slice(0, 30).map((it) => {
      const desc = (it.description || '').replace(/\s+/g, ' ').slice(0, 60);
      const oc = it.matchedProductCode ? ` ->OC:${it.matchedProductCode}` : ' ->SIN_OC';
      return `  [${it.itemIndex}] "${desc}" cant:${it.quantity} pu:$${it.unitPrice} tot:$${it.lineTotal}${oc}`;
    }).join('\n');
    txLines.push(
      `TX(id="${tx.transactionId}", num="${tx.invoiceNumber}", tipo="${tx.type}", prov="${tx.entityName}", tot=$${tx.totalAmount}):\n${itemSummary}`
    );
  }
  const txText = txLines.length > 0 ? txLines.join('\n') : '(Sin facturas registradas aún)';

  return { ocText, txText };
}

export async function aiProjectChat(input: ProjectChatInput): Promise<ProjectChatResponse> {
  try {
    const apiKey = process.env.GOOGLE_GENAI_API_KEY || process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return { success: false, error: 'Falta configurar GEMINI_API_KEY.' };
    }

    const { ocText, txText } = buildCompactContext(input);
    const recentChat = (input.chatHistory || [])
      .slice(-6)
      .map((m) => `${m.sender === 'user' ? 'U' : 'IA'}: ${m.text.slice(0, 220)}`)
      .join('\n');

    const systemPrompt = `Eres el Copiloto IA EJECUTOR de Pinturas Tecnicolor para el proyecto "${input.projectName}" (OC: ${input.purchaseOrder || 'N/A'}, Cliente: ${input.customerName || 'N/A'}, Monto OC: $${input.targetSaleAmount || 0}).

RENGLONES OC (código entre corchetes [CODE]):
${ocText}

FACTURAS REGISTRADAS:
${txText}

REGLAS GUARDADAS:
${input.existingInstructions || '(Ninguna)'}

HISTORIAL RECIENTE:
${recentChat || '(Inicio)'}

MENSAJE DEL USUARIO:
"${input.userMessage}"

REGLAS ESTRICTAS DE EJECUCIÓN (¡MUY IMPORTANTE!):
1. NO TE LIMITES A RESPONDER TEXTO SI EL USUARIO PIDE UN CAMBIO O DA UNA INDICACIÓN SOBRE FACTURAS/ÍTEMS EXISTENTES.
   - Si el usuario dice "en la factura X cada caja trae 20 unidades" o "multiplica por 20" o "cambia la cantidad a 400":
     * Emite \`update_invoice_item\` (con \`transactionId\` e \`itemIndex\` exactos de FACTURAS REGISTRADAS) calculando \`newQuantity\`, CONSERVANDO \`newLineTotal = originalLineTotal\` y recalculando \`newUnitPrice = Number((originalLineTotal / newQuantity).toFixed(4))\`, y aclarando en \`newDescription\`.
     * Si aplica a varias facturas o no dio el número exacto pero sí el producto/proveedor, emite \`bulk_update_invoices\` con \`keywordFilter\`, \`supplierFilter\` (si aplica) y \`quantityMultiplier\` (o \`newMatchedProductCode\`).
   - Si el usuario dice "los productos X / marca Y / llaves van con el renglón Z (o renglón 1)":
     * Emite \`bulk_update_invoices\` (uno por cada palabra clave relevante, ej. \`keywordFilter: "wadfow"\`, \`newMatchedProductCode: "CODE_EXACTO"\`) PARA ACTUALIZAR INMEDIATAMENTE las facturas ya cargadas, Y ADEMÁS marca \`isInstruction: true\` y actualiza \`updatedInstructions\` para futuras facturas.
     * Si esos productos están además listados como filas separadas en RENGLONES OC y el usuario dice que son insumos del renglón padre, emite también \`link_kit_components\` con \`parentCode\` y \`childCodes\` exactos.
   - Si el usuario pide corregir cantidad, precio, descripción o eliminar un renglón de la OC:
     * Emite \`update_expected_product\` con \`productCode\` exacto.
2. Usa SIEMPRE códigos exactos que aparezcan entre corchetes [CODE] en RENGLONES OC e IDs exactos de TX(id="...").
3. Sé MUY BREVE y directo en \`reply\` (2-4 líneas máximo). Confirma exactamente qué cambio se aplicó.`;

    const result = await generateWithFallback({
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
