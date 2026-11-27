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
  summary: z.string().describe('Resumen claro en español del cambio aplicado.'),
  // Para update_invoice_item
  transactionId: z.string().optional().describe('ID exacto de TX(id="...") a modificar.'),
  invoiceNumber: z.string().optional(),
  entityName: z.string().optional(),
  itemIndex: z.number().optional().describe('Índice 0-based [0], [1]... del ítem dentro de esa factura.'),
  originalDescription: z.string().optional(),
  originalQuantity: z.number().optional(),
  originalUnitPrice: z.number().optional(),
  originalLineTotal: z.number().optional(),
  originalMatchedProductCode: z.string().optional(),
  newDescription: z.string().optional(),
  newQuantity: z.number().optional(),
  newUnitPrice: z.number().optional(),
  newLineTotal: z.number().optional(),
  newMatchedProductCode: z.string().optional().describe('Código exacto [CODE] del renglón de la OC al que se vincula (usa "__UNMATCHED__" si quiere desvincularlo/excedente).'),
  // Para bulk_update_invoices
  keywordFilter: z.string().optional().describe('Palabra clave sin tildes para buscar en las descripciones de facturas (puedes separar varias con coma, ej. "wadfow, llave, desague, sifon").'),
  supplierFilter: z.string().optional().describe('Filtro opcional por nombre parcial del proveedor.'),
  quantityMultiplier: z.number().optional().describe('Multiplicador de unidades por caja/paquete (ej. 20 si cada caja trae 20 unidades).'),
  // Para update_expected_product
  productCode: z.string().optional().describe('Código exacto [CODE] del renglón de la OC a editar o eliminar.'),
  deleteProduct: z.boolean().optional().describe('true solo si el usuario pidió eliminar ese renglón de la OC.'),
  // Para link_kit_components
  parentCode: z.string().optional().describe('Código exacto [CODE] del renglón principal padre.'),
  childCodes: z.array(z.string()).optional().describe('Códigos exactos [CODE] de los ítems hijos.'),
});

const ProjectChatOutputSchema = z.object({
  reply: z.string().describe('Respuesta corta y directa en español (2-4 líneas). Si generaste proposedActions, explica exactamente qué se modificó.'),
  isInstruction: z.boolean().describe('true si el usuario dio una regla o instrucción que debe recordarse para futuras facturas de este proyecto.'),
  updatedInstructions: z.string().optional().describe('Lista numerada con TODAS las reglas activas del proyecto (anteriores + nueva).'),
  detectedRuleSummary: z.string().optional(),
  proposedActions: z.array(ProposedActionSchema).describe('Lista de acciones concretas a ejecutar AHORA. Devuelve [] únicamente si el usuario solo hizo una pregunta informativa sin pedir ningún cambio.'),
});

export type ProjectChatOutput = z.infer<typeof ProjectChatOutputSchema>;

export type ProjectChatResponse = {
  success: boolean;
  data?: ProjectChatOutput;
  error?: string;
};

function buildCompactContext(input: ProjectChatInput): { ocText: string; txText: string } {
  const products = input.expectedProducts || [];
  const ocLines = products.slice(0, 200).map((ep, idx) => {
    const desc = (ep.description || '').replace(/\s+/g, ' ').slice(0, 85);
    const parent = ep.parentCode ? ` [insumo de ${ep.parentCode}]` : '';
    return `#${idx + 1} [CODE="${ep.code}"] ${desc} | cant:${ep.quantity} | pu:$${ep.unitPrice ?? 0}${parent}`;
  });
  const ocText = ocLines.length > 0 ? ocLines.join('\n') : '(Sin renglones)';

  const txs = input.transactions || [];
  const txLines: string[] = [];
  for (const tx of txs.slice(0, 80)) {
    const itemSummary = (tx.items || []).slice(0, 50).map((it) => {
      const desc = (it.description || '').replace(/\s+/g, ' ').slice(0, 75);
      const oc = it.matchedProductCode ? ` ->OC:"${it.matchedProductCode}"` : ' ->SIN_OC';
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
      .map((m) => `${m.sender === 'user' ? 'USUARIO' : 'IA'}: ${m.text.slice(0, 240)}`)
      .join('\n');

    const systemPrompt = `Eres el Copiloto Ejecutor de Pinturas Tecnicolor para el proyecto "${input.projectName}" (OC: ${input.purchaseOrder || 'N/A'}, Monto OC: $${input.targetSaleAmount || 0}).

=== RENGLONES DE LA ORDEN DE COMPRA (expectedProducts) ===
${ocText}

=== FACTURAS REGISTRADAS EN EL PROYECTO (transactions) ===
${txText}

=== REGLAS ACTIVAS GUARDADAS ===
${input.existingInstructions || '(Ninguna)'}

=== HISTORIAL RECIENTE ===
${recentChat || '(Inicio)'}

=== SOLICITUD ACTUAL DEL USUARIO ===
"${input.userMessage}"

INSTRUCCIONES CRÍTICAS E INQUEBRANTABLES:
1. CUANDO EL USUARIO PIDA UN CAMBIO, CORRECCIÓN, CONVERSIÓN DE CAJAS/UNIDADES, REASIGNACIÓN O ELIMINACIÓN, **ESTÁS OBLIGADO A LLENAR \`proposedActions\`** CON AL MENOS UNA ACCIÓN EJECUTABLE:
   - **Caso A — Corregir un ítem puntual de una factura** (ej. "en la factura X la caja trae 20 unidades", "cambia la cantidad de tal producto en la factura a 400", "pasa ese ítem al renglón 2"):
     Usa \`type: "update_invoice_item"\` con el \`transactionId\` exacto de \`TX(id="...")\` y el \`itemIndex\` exacto \`[0]\`, \`[1]\`...
     * Si es conversión de cajas/paquetes a unidades: \`newQuantity = originalQuantity * unidadesPorCaja\`, **MANTÉN \`newLineTotal = originalLineTotal\`** y calcula \`newUnitPrice = Number((originalLineTotal / newQuantity).toFixed(4))\`.
     * Si cambia de renglón OC: pon en \`newMatchedProductCode\` el valor exacto de \`CODE="..."\` (o \`"__UNMATCHED__"\` para desvincular).
   - **Caso B — Regla o cambio para todos los productos que contengan ciertas palabras o sean de cierto proveedor** (ej. "todo lo que diga Wadfow, llave o sifón va al renglón 1", "todas las cajas de barra multiplícalas por 20"):
     Usa \`type: "bulk_update_invoices"\` con \`keywordFilter\` (palabras simples separadas por coma, ej. \`"wadfow, llave, sifon"\`), \`supplierFilter\` opcional, \`newMatchedProductCode\` (el \`CODE\` exacto) y/o \`quantityMultiplier\`.
     Además marca \`isInstruction: true\` y actualiza \`updatedInstructions\`.
   - **Caso C — Modificar cantidad, precio unitario, descripción o borrar un renglón de la Orden de Compra**:
     Usa \`type: "update_expected_product"\` con \`productCode\` igual al \`CODE\` exacto de \`expectedProducts\` (\`newQuantity\`, \`newUnitPrice\`, \`newDescription\` o \`deleteProduct: true\`).
   - **Caso D — Agrupar renglones específicos de bodega como insumos de un renglón padre**:
     Usa \`type: "link_kit_components"\` con \`parentCode\` y \`childCodes\` exactos.

2. PROHIBIDO DECIR "YA HICE EL CAMBIO" SI \`proposedActions\` ESTÁ VACÍO \`[]\`. Si no encuentras la factura o renglón al que se refiere, dile exactamente qué dato necesitas (ej. cuál factura de las listadas).
3. En \`productCode\`, \`newMatchedProductCode\` y \`parentCode\` usa SIEMPRE el string exacto dentro de \`CODE="..."\` (NO uses "#1" si el CODE es "70211010").`;

    // Usamos gemini-3.5-flash primero por su alta obediencia en esquemas de acciones estructuradas
    const result = await generateWithFallback({
      model: 'gemini-3.5-flash',
      prompt: systemPrompt,
      config: { temperature: 0 },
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
