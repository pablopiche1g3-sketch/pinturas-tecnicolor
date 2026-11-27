import { genkit, type z } from 'genkit';
import { googleAI } from '@genkit-ai/google-genai';

export const ai = genkit({
  plugins: [
    googleAI({
      apiKey: process.env.GOOGLE_GENAI_API_KEY || process.env.GEMINI_API_KEY,
    }),
  ],
  model: googleAI.model('gemini-3.5-flash-lite'),
});

/**
 * Orden de modelos activos y verificados en Google AI Studio con cuotas independientes.
 * Se priorizan modelos vigentes de la familia 3.5 / 3.1 Flash Lite (rápidos y con alta cuota).
 */
export const GEMINI_FALLBACK_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-3.1-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-3-flash-preview',
  'gemini-2.5-flash',
] as const;

function normalizeModelId(modelName: string): string {
  return modelName.replace(/^googleai\//i, '').replace(/^models\//i, '').trim();
}

function isRetryableModelError(err: any): boolean {
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('too many requests') ||
    msg.includes('rate limit') ||
    msg.includes('503') ||
    msg.includes('overloaded') ||
    msg.includes('404') ||
    msg.includes('not found') ||
    msg.includes('not_found') ||
    msg.includes('no longer available') ||
    msg.includes('deprecated')
  );
}

/**
 * Ejecuta ai.generate con salto automático entre modelos vigentes de Gemini cuando alguno
 * alcanza su límite de cuota (429 RESOURCE_EXHAUSTED) o no está disponible (404).
 */
export async function generateWithFallback<O extends z.ZodTypeAny = z.ZodTypeAny>(options: {
  prompt: any;
  config?: Record<string, any>;
  output?: { schema?: O };
  model?: string;
  models?: readonly string[];
}): Promise<{ output: z.infer<O> | null; text: string }> {
  const { models, model, ...rest } = options;
  const rawList: string[] = models
    ? [...models]
    : model
      ? [model, ...GEMINI_FALLBACK_MODELS.filter((m) => normalizeModelId(m) !== normalizeModelId(model))]
      : [...GEMINI_FALLBACK_MODELS];

  const candidateModels = Array.from(new Set(rawList.map(normalizeModelId)));

  let lastError: any = null;

  for (const candidate of candidateModels) {
    try {
      const response = await ai.generate({
        ...rest,
        model: googleAI.model(candidate),
      });
      return {
        output: (response.output ?? null) as z.infer<O> | null,
        text: response.text,
      };
    } catch (err: any) {
      lastError = err;
      if (isRetryableModelError(err)) {
        console.warn(`[IA Fallback] Modelo ${candidate} sin cuota o no disponible, probando siguiente...`, err?.message?.slice(0, 140));
        continue;
      }
      throw err;
    }
  }

  const rawMsg = String(lastError?.message || '');
  if (rawMsg.toLowerCase().includes('429') || rawMsg.toLowerCase().includes('quota') || rawMsg.toLowerCase().includes('resource_exhausted')) {
    throw new Error(
      'Se alcanzó el límite diario gratuito de la API de Google Gemini en todos los modelos disponibles. Puedes esperar al reinicio diario o habilitar facturación (Pay-as-you-go) en Google AI Studio (aistudio.google.com) para uso ilimitado.'
    );
  }
  throw lastError || new Error('No se pudo conectar con ningún modelo de IA disponible.');
}
