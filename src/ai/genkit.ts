import { genkit, type z } from 'genkit';
import { googleAI } from '@genkit-ai/google-genai';

export const ai = genkit({
  plugins: [
    googleAI({
      apiKey: process.env.GOOGLE_GENAI_API_KEY || process.env.GEMINI_API_KEY,
    }),
  ],
  model: 'googleai/gemini-2.5-flash-lite',
});

/**
 * Orden de modelos de respaldo con cuotas independientes en Google AI Studio.
 * gemini-2.5-flash-lite tiene un límite gratuito diario muy superior a gemini-2.5-flash (20/día).
 */
export const GEMINI_FALLBACK_MODELS = [
  'googleai/gemini-2.5-flash-lite',
  'googleai/gemini-2.5-flash',
  'googleai/gemini-2.0-flash',
  'googleai/gemini-2.0-flash-lite',
] as const;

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
    msg.includes('not_found')
  );
}

/**
 * Ejecuta ai.generate con salto automático entre modelos de Gemini cuando alguno
 * alcanza su límite de cuota (429 RESOURCE_EXHAUSTED) o no está disponible.
 */
export async function generateWithFallback<O extends z.ZodTypeAny = z.ZodTypeAny>(options: {
  prompt: any;
  config?: Record<string, any>;
  output?: { schema?: O };
  model?: string;
  models?: readonly string[];
}): Promise<{ output: z.infer<O> | null; text: string }> {
  const { models, model, ...rest } = options;
  const candidateModels: string[] = models
    ? [...models]
    : model
      ? [model, ...GEMINI_FALLBACK_MODELS.filter((m) => m !== model)]
      : [...GEMINI_FALLBACK_MODELS];

  let lastError: any = null;

  for (const candidate of candidateModels) {
    try {
      const response = await ai.generate({
        ...rest,
        model: candidate,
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
