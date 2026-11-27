/**
 * Motor ultrarrápido O(1) amortizado (con WeakMap + caché por ítem) para vincular
 * productos de facturas de proveedores con renglones de la Orden de Compra (OC).
 */
export interface ProductMatchSuggestion {
  invoiceItemIndex: number;
  suggestedProjectCode: string | null;
  confidence: number;
  reason?: string;
}

const RAW_SYNONYM_GROUPS: Record<string, string[]> = {
  cub: ['cubeta', 'cubetas', '5gal', '5 gal', '5gl', '5 gl', '5 galones', 'balde', 'cuveta', '18.9l'],
  gal: ['galon', 'galones', '1gal', '1 gal', '1gl', '1 gl', 'gal.', '3.78l'],
  cto: ['cuarto', 'cuartos', '1/4', '0.25gal'],
  ltx: ['latex', 'vinilica', 'emulsion', 'acrilica', 'acrilico', 'arquitectonica', 'arquitectonico', 'excello', 'excelo', 'super', 'tropical', 'colonial', 'ultralatex', 'satinada', 'mate'],
  esm: ['esmalte', 'oleo', 'alquidico', 'alquidica', 'aceite', 'kem', 'glo', 'kemglo', 'brillante', 'sintetico', 'metal'],
  antic: ['anticorrosivo', 'anticorrosiva', 'primer', 'fondo', 'minio', 'cromato', 'oxido', 'aparejo', 'base'],
  epox: ['epoxico', 'epoxica', 'epoxi', 'catalizador', 'resina', 'poliamida', 'aducto', 'parte a', 'parte b', 'kit'],
  traf: ['trafico', 'vial', 'senalizacion', 'carretera', 'demarcacion', 'clorocaucho'],
  solv: ['solvente', 'thinner', 'tiner', 'reductor', 'diluyente', 'aguarras', 'mineral', 'varsol', 'xileno'],
  imp: ['impermeabilizante', 'elastomerico', 'elastomerica', 'techo', 'cubierta', 'sellador', 'tapagoteras'],
  acc: ['brocha', 'brochas', 'rodillo', 'rodillos', 'felpa', 'bandeja', 'lija', 'lijas', 'espatula', 'cinta', 'tirro', 'masking'],
  bl: ['blanco', 'blanca', 'white', 'hueso', 'marfil'],
  ng: ['negro', 'negra', 'black'],
  am: ['amarillo', 'amarilla', 'yellow', 'ocre', 'cromo'],
  az: ['azul', 'blue', 'celeste', 'marino'],
  rj: ['rojo', 'red', 'oxido', 'colonial', 'teja'],
  gr: ['gris', 'grey', 'gray', 'perla', 'acero', 'plata'],
  vd: ['verde', 'green', 'olivo', 'esmeralda'],
  bg: ['beige', 'arena', 'crema', 'almendra', 'durazno', 'melocoton'],
  cf: ['cafe', 'marron', 'tabaco', 'caoba', 'nogal', 'barniz', 'tinte'],
};

// Índice inverso pre-compilado 1 sola vez al cargar el módulo (lookup O(1))
const TOKEN_TO_FAMILY = new Map<string, string[]>();
for (const [familyKey, syns] of Object.entries(RAW_SYNONYM_GROUPS)) {
  const fullGroup = [familyKey, ...syns];
  TOKEN_TO_FAMILY.set(familyKey, fullGroup);
  for (const s of syns) {
    const existing = TOKEN_TO_FAMILY.get(s);
    if (existing) {
      for (const item of fullGroup) {
        if (!existing.includes(item)) existing.push(item);
      }
    } else {
      TOKEN_TO_FAMILY.set(s, [...fullGroup]);
    }
  }
}

const GENERAL_OC_REGEX = /\b(suministro|lote|pinturas|materiales|general|varios|kit|servicio)\b/;

export function normalizeMatchText(str: any): string {
  if (!str) return '';
  return String(str)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanCodeKey(str: any): string {
  if (!str) return '';
  return String(str).replace(/\s+/g, ' ').trim().toLowerCase();
}

function expandTokensToSet(words: string[]): Set<string> {
  const set = new Set<string>();
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w.length <= 1) continue;
    set.add(w);
    const fam = TOKEN_TO_FAMILY.get(w);
    if (fam) {
      for (let j = 0; j < fam.length; j++) {
        set.add(fam[j]);
      }
    }
  }
  return set;
}

interface CompiledProductEntry<T> {
  raw: T;
  codeKey: string;
  normCode: string;
  normDesc: string;
  rawWords: string[];
  rawWordSet: Set<string>;
  expandedSet: Set<string>;
  isGeneral: boolean;
}

interface CompiledExpectedIndex<T> {
  singleItem: T | null;
  firstItem: T | null;
  byCodeKey: Map<string, T>;
  byNormCode: Map<string, T>;
  byNormDesc: Map<string, T>;
  entries: CompiledProductEntry<T>[];
  matchCache: Map<string, T | null>;
}

const INDEX_WEAK_CACHE = new WeakMap<object, CompiledExpectedIndex<any>>();

function getCompiledIndex<T extends { code: string; description: string }>(
  expectedProducts: T[]
): CompiledExpectedIndex<T> {
  const cached = INDEX_WEAK_CACHE.get(expectedProducts);
  if (cached) return cached;

  const byCodeKey = new Map<string, T>();
  const byNormCode = new Map<string, T>();
  const byNormDesc = new Map<string, T>();
  const entries: CompiledProductEntry<T>[] = [];

  for (let i = 0; i < expectedProducts.length; i++) {
    const ep = expectedProducts[i];
    const codeKey = cleanCodeKey(ep.code);
    const normCode = normalizeMatchText(ep.code);
    const normDesc = normalizeMatchText(ep.description);
    const rawWords = normDesc ? normDesc.split(' ').filter(Boolean) : [];
    const rawWordSet = new Set(rawWords);
    const expandedSet = expandTokensToSet(rawWords);

    if (codeKey && !byCodeKey.has(codeKey)) byCodeKey.set(codeKey, ep);
    if (normCode && !byNormCode.has(normCode)) byNormCode.set(normCode, ep);
    if (normDesc && !byNormDesc.has(normDesc)) byNormDesc.set(normDesc, ep);

    entries.push({
      raw: ep,
      codeKey,
      normCode,
      normDesc,
      rawWords,
      rawWordSet,
      expandedSet,
      isGeneral: GENERAL_OC_REGEX.test(normDesc),
    });
  }

  const compiled: CompiledExpectedIndex<T> = {
    singleItem: expectedProducts.length === 1 ? expectedProducts[0] : null,
    firstItem: expectedProducts[0] || null,
    byCodeKey,
    byNormCode,
    byNormDesc,
    entries,
    matchCache: new Map<string, T | null>(),
  };

  INDEX_WEAK_CACHE.set(expectedProducts, compiled);
  return compiled;
}

/**
 * Empareja un ítem de factura/remisión contra expectedProducts en tiempo O(1) amortizado.
 */
export function matchSingleItemFast<T extends { code: string; description: string }>(
  item: any,
  expectedProducts: T[] | undefined | null
): T | null {
  if (!item || !expectedProducts || expectedProducts.length === 0) return null;

  const index = getCompiledIndex(expectedProducts);

  // 1. Vinculación explícita (O(1) directo en Map)
  if (item.matchedProductCode) {
    if (item.matchedProductCode === '__UNMATCHED__') return null;
    const mcKey = cleanCodeKey(item.matchedProductCode);
    const exactByMatched = index.byCodeKey.get(mcKey) || index.byNormCode.get(normalizeMatchText(item.matchedProductCode));
    if (exactByMatched) return exactByMatched;
  }

  // 2. Si la OC solo tiene 1 renglón, todo pertenece a ese renglón
  if (index.singleItem) return index.singleItem;

  // 3. Revisar caché de este ítem para este proyecto (0.0001ms en llamadas repetidas)
  const cacheKey = `${item.code || ''}|${item.description || ''}`;
  if (index.matchCache.has(cacheKey)) {
    return index.matchCache.get(cacheKey) ?? null;
  }

  // 4. Coincidencia exacta por código
  if (item.code) {
    const icKey = cleanCodeKey(item.code);
    const byCode = index.byCodeKey.get(icKey) || index.byNormCode.get(normalizeMatchText(item.code));
    if (byCode) {
      index.matchCache.set(cacheKey, byCode);
      return byCode;
    }
  }

  const normDesc = normalizeMatchText(item.description);
  if (!normDesc) {
    index.matchCache.set(cacheKey, index.firstItem);
    return index.firstItem;
  }

  // 5. Coincidencia exacta por descripción
  const exactDesc = index.byNormDesc.get(normDesc);
  if (exactDesc) {
    index.matchCache.set(cacheKey, exactDesc);
    return exactDesc;
  }

  // 6. Substring o subconjunto de palabras usando Sets pre-compilados
  const iWords = normDesc.split(' ').filter(Boolean);
  const iWordSet = new Set(iWords);
  let bestSubsetMatch: T | null = null;
  let bestLenDiff = Infinity;

  const entries = index.entries;
  for (let idx = 0; idx < entries.length; idx++) {
    const entry = entries[idx];
    if (!entry.normDesc) continue;

    let isMatch = normDesc.includes(entry.normDesc) || entry.normDesc.includes(normDesc);
    if (!isMatch && iWords.length > 0 && entry.rawWords.length > 0) {
      let allEpInI = true;
      for (let k = 0; k < entry.rawWords.length; k++) {
        if (!iWordSet.has(entry.rawWords[k])) {
          allEpInI = false;
          break;
        }
      }
      if (allEpInI) {
        isMatch = true;
      } else {
        let allIInEp = true;
        for (let k = 0; k < iWords.length; k++) {
          if (!entry.rawWordSet.has(iWords[k])) {
            allIInEp = false;
            break;
          }
        }
        if (allIInEp) isMatch = true;
      }
    }

    if (isMatch) {
      const diff = Math.abs(entry.normDesc.length - normDesc.length);
      if (diff < bestLenDiff) {
        bestLenDiff = diff;
        bestSubsetMatch = entry.raw;
      }
    }
  }

  if (bestSubsetMatch) {
    index.matchCache.set(cacheKey, bestSubsetMatch);
    return bestSubsetMatch;
  }

  // 7. Puntuación semántica por familias/sinónimos pre-expandidos (O(palabras) con Set.has)
  const invExpanded = expandTokensToSet(iWords);
  let bestSemantic: T | null = null;
  let highestScore = -1;

  for (let idx = 0; idx < entries.length; idx++) {
    const entry = entries[idx];
    let sharedCount = 0;
    invExpanded.forEach((w) => {
      if (entry.expandedSet.has(w)) sharedCount++;
    });

    const denominator = Math.max(Math.min(invExpanded.size, entry.expandedSet.size), 1);
    let score = (sharedCount / denominator) * 100;
    if (entry.isGeneral) score += 15;

    if (score > highestScore) {
      highestScore = score;
      bestSemantic = entry.raw;
    }
  }

  const finalMatch = bestSemantic || index.firstItem;
  index.matchCache.set(cacheKey, finalMatch);
  return finalMatch;
}

export function calculateProductMatches(
  invoiceItems: Array<{ code?: string; description: string; quantity: number; unitPrice?: number; lineTotal?: number }>,
  expectedProducts: Array<{ code: string; description: string; quantity: number; unitPrice?: number }>
): Record<number, string> {
  const result: Record<number, string> = {};
  if (!expectedProducts || expectedProducts.length === 0 || !invoiceItems || invoiceItems.length === 0) {
    return result;
  }

  for (let idx = 0; idx < invoiceItems.length; idx++) {
    const matched = matchSingleItemFast(invoiceItems[idx], expectedProducts);
    if (matched) {
      result[idx] = matched.code;
    } else if (expectedProducts[0]) {
      result[idx] = expectedProducts[0].code;
    }
  }

  return result;
}
