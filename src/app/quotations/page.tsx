"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { AppLayout } from "@/components/layout/AppLayout"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Plus,
  Trash2,
  Printer,
  Save,
  RotateCcw,
  Calculator,
  TrendingUp,
  DollarSign,
  Percent,
  FileSpreadsheet,
  Building2,
  User,
  Calendar,
  Sparkles,
  CheckCircle2,
  FolderOpen,
  Copy,
  FileDown,
  Upload,
  Briefcase,
  Search,
  Loader2,
  FileText,
  Package,
  Clock,
  MapPin,
  ShieldAlert,
  ShieldCheck,
  Pencil,
  Settings2,
  BookmarkPlus,
  RefreshCw,
  AlertTriangle,
  Wand2,
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { useToast } from "@/hooks/use-toast"
import { useLedgerStore, type ProjectProduct, type CatalogProduct } from "@/lib/store"
import { useFirestore } from "@/firebase"
import { aiTenderParser } from "@/ai/flows/ai-tender-parser"
import {
  generateFormalQuotationPDF,
  numberToSpanishDollars,
  DEFAULT_COMPANY_PDF_PROFILE,
  type CompanyPdfProfile,
} from "@/lib/quotation-pdf"

export interface QuotationItem {
  id: string
  code: string
  description: string
  unit: string
  costoLista: number
  precioPublico: number
  isSpecialQuote: boolean
  divisor: number
  pricingMode: "auto" | "manual"
  manualMarginPct: number
  isTightMarginOverride?: boolean
  quantity: number
  catalogProductId?: string
}

export interface SavedQuotation {
  id: string
  quoteNumber: string
  referenceProcess?: string
  institution: string
  contactName: string
  quoteDate: string
  validityDays: string
  deliveryTime?: string
  paymentTerms?: string
  notes?: string
  factoryDiscountPct: number
  autoNormalMarginPct?: number
  autoSpecialMarginPct?: number
  tightMarginThresholdPct?: number
  protectTightMargin?: boolean
  applyRetention1Pct: boolean
  status: "Borrador" | "Enviada" | "Aprobada" | "Rechazada"
  items: QuotationItem[]
  totals: {
    totalCotizado: number
    costoTotal: number
    utilidadBruta: number
    margenRealPct: number
  }
  savedAt: string
  convertedProjectId?: string
}

const UNIDADES_COMUNES = [
  "Cubeta 5 Gal",
  "Galón",
  "Kit",
  "Cuarto (1/4 Gal)",
  "Litro",
  "Caneca",
  "Unidad",
  "Par",
  "Pliego",
  "Rollo",
  "Caja",
  "Bolsa",
]

const CATEGORIAS_COMUNES = [
  "Linea Arquitectonica",
  "tinte",
  "Linea Industria",
  "Tintes Industria",
  "Linea Importados",
  "Linea Madera",
  "Tintes Madera",
  "Linea Automotriz",
  "Linea Solventes",
  "Linea Asociados",
  "Linea Equipos Graco",
  "Promocionales",
  "Otros",
]

const COMPANY_PROFILE_STORAGE_KEY = "tecnicolor_pdf_company_profile_v1"
const CATALOG_PAGE_SIZE = 50

const clampMargin = (pct: number) => Math.max(0, Math.min(95, Number.isFinite(pct) ? pct : 0))
const marginToDivisor = (pct: number) => Number((1 - clampMargin(pct) / 100).toFixed(4))
const divisorToMargin = (div: number) => {
  const safeDiv = div > 0.05 && div <= 1 ? div : 0.79
  return Number(((1 - safeDiv) * 100).toFixed(2))
}

const normalizeHeaderText = (val: any): string =>
  String(val ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase()

const parseExcelMoney = (val: any): number => {
  if (typeof val === "number") return Number.isFinite(val) ? Number(val.toFixed(2)) : 0
  let s = String(val ?? "").replace(/[$€£\s]/g, "").trim()
  if (!s || s === "-" || s === "N/A") return 0
  // Formato latino/europeo: "31,54" o "1.245,90"
  if (s.includes(",") && !s.includes(".")) {
    s = s.replace(",", ".")
  } else if (s.includes(",") && s.includes(".")) {
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) {
      s = s.replace(/\./g, "").replace(",", ".")
    } else {
      s = s.replace(/,/g, "")
    }
  }
  const n = Number(s)
  return Number.isFinite(n) ? Number(n.toFixed(2)) : 0
}

const detectUnitFromCodeAndDesc = (code: string, desc: string): string => {
  const c = (code || "").trim().toUpperCase()
  const d = (desc || "").trim().toUpperCase()
  if (/-55$/.test(c) || d.includes("BARRIL") || d.includes("TAMBOR")) return "Barril 55 Gal"
  if (/-5G?$/.test(c) || d.includes("CUBETA") || d.includes("5 GL") || d.includes("5 GAL")) return "Cubeta 5 Gal"
  if (/-1\/4$/.test(c) || d.includes("1/4") || d.includes("CUARTO")) return "Cuarto (1/4 Gal)"
  if (/-1\/8$/.test(c) || d.includes("1/8")) return "Octavo (1/8 Gal)"
  if (/-1\/16$/.test(c)) return "1/16 Gal"
  if (/-1\/32$/.test(c)) return "1/32 Gal"
  if (/-1$/.test(c) || /-GL$/.test(c) || d.includes("GALON") || d.includes("GALÓN")) return "Galón"
  if (d.includes("KIT")) return "Kit"
  if (d.includes("SPRAY") || d.includes("AEROSOL")) return "Spray"
  if (d.includes("LITRO") || /-LT$/.test(c)) return "Litro"
  return "Unidad"
}

export default function QuotationsPage() {
  const { toast } = useToast()
  const router = useRouter()
  const db = useFirestore()
  const {
    entities,
    projects,
    inventory,
    catalogProducts,
    addEntity,
    addProject,
    addCatalogProduct,
    addCatalogProductsBatch,
    upsertCatalogProductsBatch,
    updateCatalogProduct,
    deleteCatalogProduct,
    clearCatalogProducts,
  } = useLedgerStore()

  // Pestaña activa principal
  const [activeTab, setActiveTab] = React.useState<"builder" | "catalog" | "history">("builder")

  // Encabezado de la cotización
  const [institution, setInstitution] = React.useState("")
  const [contactName, setContactName] = React.useState("")
  const [referenceProcess, setReferenceProcess] = React.useState("")
  const [quoteNumber, setQuoteNumber] = React.useState(`COT-${new Date().getFullYear()}-101`)
  const [quoteDate, setQuoteDate] = React.useState(new Date().toISOString().split("T")[0])
  const [validityDays, setValidityDays] = React.useState("30 días calendario")
  const [deliveryTime, setDeliveryTime] = React.useState("Inmediato / 5 días hábiles")
  const [paymentTerms, setPaymentTerms] = React.useState("Crédito 30 días / Quedan Institucional")
  const [quoteStatus, setQuoteStatus] = React.useState<"Borrador" | "Enviada" | "Aprobada" | "Rechazada">("Borrador")
  const [notes, setNotes] = React.useState(
    "Garantía de fábrica de 12 meses. Entrega en bodega institucional sin costo adicional dentro del área metropolitana."
  )

  // Reglas globales de cotización (Automático + Protección Margen Ajustado)
  const [factoryDiscountPct, setFactoryDiscountPct] = React.useState<number>(12)
  const [autoNormalMarginPct, setAutoNormalMarginPct] = React.useState<number>(21) // equiv. ÷ 0.79
  const [autoSpecialMarginPct, setAutoSpecialMarginPct] = React.useState<number>(15) // equiv. ÷ 0.85
  const [tightMarginThresholdPct, setTightMarginThresholdPct] = React.useState<number>(18)
  const [protectTightMargin, setProtectTightMargin] = React.useState<boolean>(true)
  const [applyRetention1Pct, setApplyRetention1Pct] = React.useState<boolean>(false)

  // Perfil de empresa para encabezado formal del PDF
  const [companyProfile, setCompanyProfile] = React.useState<CompanyPdfProfile>(DEFAULT_COMPANY_PDF_PROFILE)
  const [isCompanyProfileOpen, setIsCompanyProfileOpen] = React.useState(false)

  // Historial y búsquedas
  const [savedQuotes, setSavedQuotes] = React.useState<SavedQuotation[]>([])
  const [historySearch, setHistorySearch] = React.useState("")
  const [historyStatusFilter, setHistoryStatusFilter] = React.useState<string>("all")

  // Buscador rápido de catálogo dentro del Cotizador
  const [quickAddQuery, setQuickAddQuery] = React.useState("")
  const [isQuickAddFocused, setIsQuickAddFocused] = React.useState(false)

  // Gestor de Listado de Productos (Catálogo)
  const [catalogSearch, setCatalogSearch] = React.useState("")
  const [catalogCategoryFilter, setCatalogCategoryFilter] = React.useState<string>("all")
  const [catalogBrandFilter, setCatalogBrandFilter] = React.useState<string>("all")
  const [catalogOnlyTightFilter, setCatalogOnlyTightFilter] = React.useState<boolean>(false)
  const [catalogPage, setCatalogPage] = React.useState<number>(1)
  const [isProductModalOpen, setIsProductModalOpen] = React.useState(false)
  const [editingCatalogProduct, setEditingCatalogProduct] = React.useState<CatalogProduct | null>(null)
  const [productForm, setProductForm] = React.useState({
    brand: "",
    subBrand: "",
    code: "",
    lineType: "LN",
    description: "",
    category: "Linea Arquitectonica",
    unit: "Galón",
    padSinIva: 0,
    costoLista: 0,
    psmSinIva: 0,
    precioPublico: 0,
    isTightMargin: false,
    manualMarginPct: "" as string,
    notes: "",
  })
  const [isSavingProduct, setIsSavingProduct] = React.useState(false)
  const [isSyncingCatalog, setIsSyncingCatalog] = React.useState(false)

  // Estados de importación IA / Excel y conversión a proyecto
  const [isImportingAI, setIsImportingAI] = React.useState(false)
  const [isConvertingToProject, setIsConvertingToProject] = React.useState(false)

  const aiFileInputRef = React.useRef<HTMLInputElement>(null)
  const excelFileInputRef = React.useRef<HTMLInputElement>(null)
  const catalogExcelInputRef = React.useRef<HTMLInputElement>(null)

  // Controles de interfaz simples (ocultar secciones avanzadas para no saturar a usuarios nuevos)
  const [showCommercialConditions, setShowCommercialConditions] = React.useState(false)
  const [showMarginRulesPanel, setShowMarginRulesPanel] = React.useState(false)

  // Líneas de la cotización activa (inicia siempre limpia, sin datos falsos)
  const [items, setItems] = React.useState<QuotationItem[]>([])

  const customers = React.useMemo(() => entities.filter((e) => e.type === "customer"), [entities])

  // Cargar perfil de empresa y cotizaciones guardadas al montar
  const loadSavedQuotesFromStorage = React.useCallback(() => {
    if (typeof window === "undefined") return
    try {
      const list: SavedQuotation[] = []
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)
        if (k && k.startsWith("quote_")) {
          const raw = localStorage.getItem(k)
          if (raw) {
            const parsed = JSON.parse(raw)
            list.push({
              id: parsed.id || parsed.quoteNumber || k,
              quoteNumber: parsed.quoteNumber || k.replace("quote_", ""),
              referenceProcess: parsed.referenceProcess || "",
              institution: parsed.institution || "Sin Institución",
              contactName: parsed.contactName || "",
              quoteDate: parsed.quoteDate || new Date().toISOString().split("T")[0],
              validityDays: parsed.validityDays || "30 días calendario",
              deliveryTime: parsed.deliveryTime || "Inmediato",
              paymentTerms: parsed.paymentTerms || "Crédito 30 días",
              notes: parsed.notes || "",
              factoryDiscountPct: parsed.factoryDiscountPct ?? 12,
              autoNormalMarginPct: parsed.autoNormalMarginPct ?? 21,
              autoSpecialMarginPct: parsed.autoSpecialMarginPct ?? 15,
              tightMarginThresholdPct: parsed.tightMarginThresholdPct ?? 18,
              protectTightMargin: parsed.protectTightMargin ?? true,
              applyRetention1Pct: parsed.applyRetention1Pct ?? false,
              status: parsed.status || "Borrador",
              items: (parsed.items || []).map((it: any, idx: number) => {
                const div = Number(it.divisor) || (it.isSpecialQuote ? 0.85 : 0.79)
                return {
                  id: it.id || `item-${idx}`,
                  code: it.code || `Renglón ${idx + 1}`,
                  description: it.description || "",
                  unit: it.unit || "Unidad",
                  costoLista: Number(it.costoLista) || 0,
                  precioPublico: Number(it.precioPublico) || 0,
                  isSpecialQuote: Boolean(it.isSpecialQuote),
                  divisor: div,
                  pricingMode: it.pricingMode === "manual" ? "manual" : "auto",
                  manualMarginPct:
                    it.manualMarginPct !== undefined && it.manualMarginPct !== null
                      ? Number(it.manualMarginPct)
                      : divisorToMargin(div),
                  isTightMarginOverride: Boolean(it.isTightMarginOverride),
                  quantity: Number(it.quantity) || 1,
                  catalogProductId: it.catalogProductId,
                }
              }),
              totals: parsed.totals || { totalCotizado: 0, costoTotal: 0, utilidadBruta: 0, margenRealPct: 0 },
              savedAt: parsed.savedAt || new Date().toISOString(),
              convertedProjectId: parsed.convertedProjectId,
            })
          }
        }
      }
      list.sort((a, b) => new Date(b.savedAt).getTime() - new Date(a.savedAt).getTime())
      setSavedQuotes(list)
    } catch (e) {
      console.warn("Error leyendo cotizaciones guardadas:", e)
    }
  }, [])

  React.useEffect(() => {
    setQuoteNumber(`COT-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 900) + 100)}`)
    loadSavedQuotesFromStorage()
    if (typeof window !== "undefined") {
      try {
        const storedProfile = localStorage.getItem(COMPANY_PROFILE_STORAGE_KEY)
        if (storedProfile) {
          setCompanyProfile({ ...DEFAULT_COMPANY_PDF_PROFILE, ...JSON.parse(storedProfile) })
        }
      } catch {}
    }
  }, [loadSavedQuotesFromStorage])

  const saveCompanyProfile = () => {
    if (typeof window !== "undefined") {
      localStorage.setItem(COMPANY_PROFILE_STORAGE_KEY, JSON.stringify(companyProfile))
    }
    setIsCompanyProfileOpen(false)
    toast({
      title: "Membrete de Empresa Guardado",
      description: "Tus datos fiscales y de contacto aparecerán en todos los PDFs de cotización.",
    })
  }

  // Catálogo unificado para autocompletado rápido (prioriza el Catálogo Oficial de Firestore)
  const unifiedQuickCatalog = React.useMemo(() => {
    const map = new Map<
      string,
      {
        id?: string
        brand?: string
        subBrand?: string
        lineType?: string
        code: string
        description: string
        category: string
        unit: string
        costoLista: number
        precioPublico: number
        isTightMargin: boolean
        manualMarginPct?: number | null
        source: "catalogo" | "inventario" | "proyecto"
        sourceLabel: string
      }
    >()

    catalogProducts.forEach((cp) => {
      const key = `${(cp.code || "").trim().toUpperCase()}::${(cp.description || "").trim().toUpperCase()}`
      map.set(key, {
        id: cp.id,
        brand: cp.brand || "",
        subBrand: cp.subBrand || "",
        lineType: cp.lineType || "",
        code: cp.code || "S/C",
        description: cp.description.trim(),
        category: cp.category || "General",
        unit: cp.unit || "Unidad",
        costoLista: Number(cp.costoLista) || 0,
        precioPublico: Number(cp.precioPublico) || 0,
        isTightMargin: Boolean(cp.isTightMargin),
        manualMarginPct: cp.manualMarginPct,
        source: "catalogo",
        sourceLabel: [cp.brand, cp.category].filter(Boolean).join(" • ") || "Catálogo",
      })
    })

    const existingDescSet = new Set(catalogProducts.map((cp) => (cp.description || "").trim().toUpperCase()))

    inventory.forEach((inv) => {
      const descKey = (inv.description || "").trim().toUpperCase()
      if (!descKey || existingDescSet.has(descKey)) return
      existingDescSet.add(descKey)
      map.set(`INV::${descKey}`, {
        code: inv.code || "INV",
        description: inv.description.trim(),
        category: "Inventario",
        unit: "Unidad",
        costoLista: Number(inv.unitPrice) || 0,
        precioPublico: 0,
        isTightMargin: false,
        source: "inventario",
        sourceLabel: "Inventario Global",
      })
    })

    projects.forEach((proj) => {
      ;(proj.expectedProducts || []).forEach((ep) => {
        const descKey = (ep.description || "").trim().toUpperCase()
        if (!descKey || existingDescSet.has(descKey)) return
        existingDescSet.add(descKey)
        map.set(`PROJ::${descKey}`, {
          code: ep.code || "OC",
          description: ep.description.trim(),
          category: "Proyectos",
          unit: ep.unit || "Unidad",
          costoLista: 0,
          precioPublico: Number(ep.unitPrice) || 0,
          isTightMargin: false,
          source: "proyecto",
          sourceLabel: `OC: ${proj.name.slice(0, 22)}`,
        })
      })
    })

    return Array.from(map.values())
  }, [catalogProducts, inventory, projects])

  const filteredQuickAdd = React.useMemo(() => {
    const q = quickAddQuery.trim().toLowerCase()
    if (!q) return unifiedQuickCatalog.slice(0, 10)
    return unifiedQuickCatalog
      .filter(
        (p) =>
          p.description.toLowerCase().includes(q) ||
          p.code.toLowerCase().includes(q) ||
          (p.brand || "").toLowerCase().includes(q) ||
          (p.subBrand || "").toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q)
      )
      .slice(0, 15)
  }, [unifiedQuickCatalog, quickAddQuery])

  // Motor de cálculo inteligente por ítem (Automático + Manual + Excepción Margen Ajustado)
  const calculateItem = React.useCallback(
    (item: QuotationItem) => {
      const costoLista = Math.max(0, Number(item.costoLista) || 0)
      const precioPublico = Math.max(0, Number(item.precioPublico) || 0)
      const quantity = Math.max(0, Number(item.quantity) || 0)

      // 1. Análisis de Margen Público del producto
      const factorCosto = precioPublico > 0 && costoLista > 0 ? costoLista / precioPublico : 0
      const margenPublico = precioPublico > 0 && costoLista > 0 ? (1 - factorCosto) * 100 : 0

      // 2. Detección automática o manual de "Margen Muy Ajustado"
      const isAutoTightByThreshold =
        protectTightMargin &&
        precioPublico > 0 &&
        costoLista > 0 &&
        margenPublico < tightMarginThresholdPct
      const isTightMargin = Boolean(item.isTightMarginOverride) || isAutoTightByThreshold
      const isRuleExempt = protectTightMargin && isTightMargin

      // 3. Costo real según regla:
      // Si el producto está exento por margen ajustado en modo automático, NO aplicamos las reglas estándar (ni descuento fábrica)
      const discountFactor = 1 - Math.max(0, Math.min(99, factoryDiscountPct)) / 100
      const appliesSpecialDiscount = item.isSpecialQuote && (!isRuleExempt || item.pricingMode === "manual")
      const costoReal = appliesSpecialDiscount ? costoLista * discountFactor : costoLista

      // 4. Porcentaje de margen y divisor efectivo
      let effectiveMarginPct: number
      let appliedRuleLabel: string

      if (item.pricingMode === "manual") {
        effectiveMarginPct = clampMargin(item.manualMarginPct)
        appliedRuleLabel = `Manual (${effectiveMarginPct.toFixed(1)}%)`
      } else if (isRuleExempt) {
        // Exento de reglas estándar por margen muy ajustado:
        // Protege el precio para respetar el precio público (o el margen natural disponible sin exceder precio público)
        if (precioPublico > costoLista && costoLista > 0) {
          effectiveMarginPct = clampMargin(margenPublico)
          appliedRuleLabel = "Exento · Precio Público"
        } else {
          effectiveMarginPct = clampMargin(item.manualMarginPct || 0)
          appliedRuleLabel = "Exento · Margen Directo"
        }
      } else {
        // Regla automática estándar
        effectiveMarginPct = clampMargin(item.isSpecialQuote ? autoSpecialMarginPct : autoNormalMarginPct)
        appliedRuleLabel = item.isSpecialQuote
          ? `Auto Esp. (${effectiveMarginPct.toFixed(0)}%)`
          : `Auto Normal (${effectiveMarginPct.toFixed(0)}%)`
      }

      const effectiveDivisor = marginToDivisor(effectiveMarginPct)

      let precioUnitarioFinal = 0
      if (item.pricingMode === "auto" && isRuleExempt && precioPublico > costoLista && costoLista > 0) {
        // Garantizamos exactitud al centavo contra el Precio Público
        precioUnitarioFinal = precioPublico
      } else if (costoReal > 0 && effectiveDivisor > 0) {
        precioUnitarioFinal = costoReal / effectiveDivisor
      } else if (costoReal === 0 && precioPublico > 0) {
        precioUnitarioFinal = precioPublico
      }

      const exceedsPublicPrice = precioPublico > 0 && precioUnitarioFinal > precioPublico + 0.01
      const subtotal = precioUnitarioFinal * quantity
      const costoTotalItem = costoReal * quantity
      const utilidadItem = subtotal - costoTotalItem
      const margenItemPct = subtotal > 0 ? (utilidadItem / subtotal) * 100 : 0

      return {
        factorCosto,
        margenPublico,
        isTightMargin,
        isAutoTightByThreshold,
        isRuleExempt,
        appliesSpecialDiscount,
        costoReal,
        effectiveMarginPct,
        effectiveDivisor,
        appliedRuleLabel,
        exceedsPublicPrice,
        precioUnitarioFinal,
        subtotal,
        costoTotalItem,
        utilidadItem,
        margenItemPct,
      }
    },
    [factoryDiscountPct, autoNormalMarginPct, autoSpecialMarginPct, tightMarginThresholdPct, protectTightMargin]
  )

  const calculatedItems = React.useMemo(() => {
    return items.map((item) => ({
      item,
      calcs: calculateItem(item),
    }))
  }, [items, calculateItem])

  const totals = React.useMemo(() => {
    const totalCotizado = calculatedItems.reduce((acc, curr) => acc + curr.calcs.subtotal, 0)
    const costoTotal = calculatedItems.reduce((acc, curr) => acc + curr.calcs.costoTotalItem, 0)
    const subtotalSinIva = totalCotizado / 1.13
    const iva13 = totalCotizado - subtotalSinIva
    const retencion1 = applyRetention1Pct && subtotalSinIva >= 100 ? subtotalSinIva * 0.01 : 0
    const liquidoRecibir = totalCotizado - retencion1
    const utilidadBruta = totalCotizado - costoTotal
    const margenRealPct = totalCotizado > 0 ? (utilidadBruta / totalCotizado) * 100 : 0
    const tightItemsCount = calculatedItems.filter((c) => c.calcs.isRuleExempt).length
    const manualItemsCount = calculatedItems.filter((c) => c.item.pricingMode === "manual").length

    return {
      totalCotizado,
      costoTotal,
      subtotalSinIva,
      iva13,
      retencion1,
      liquidoRecibir,
      utilidadBruta,
      margenRealPct,
      tightItemsCount,
      manualItemsCount,
    }
  }, [calculatedItems, applyRetention1Pct])

  // Modificar ítem de la cotización
  const updateItem = (id: string, updates: Partial<QuotationItem>) => {
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== id) return it
        const updated = { ...it, ...updates }
        if (updates.manualMarginPct !== undefined) {
          updated.divisor = marginToDivisor(updates.manualMarginPct)
        } else if (updates.isSpecialQuote !== undefined && updated.pricingMode === "auto") {
          const targetPct = updates.isSpecialQuote ? autoSpecialMarginPct : autoNormalMarginPct
          updated.manualMarginPct = targetPct
          updated.divisor = marginToDivisor(targetPct)
        }
        return updated
      })
    )
  }

  // Añadir producto vacío
  const addBlankItem = () => {
    const nextNum = items.length + 1
    setItems((prev) => [
      ...prev,
      {
        id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        code: `Renglón ${nextNum}`,
        description: "",
        unit: "Galón",
        costoLista: 0,
        precioPublico: 0,
        isSpecialQuote: false,
        divisor: marginToDivisor(autoNormalMarginPct),
        pricingMode: "auto",
        manualMarginPct: autoNormalMarginPct,
        isTightMarginOverride: false,
        quantity: 1,
      },
    ])
  }

  // Añadir producto desde el Catálogo a la cotización
  const addCatalogProductToQuote = (prod: {
    id?: string
    code: string
    description: string
    unit: string
    costoLista: number
    precioPublico: number
    isTightMargin?: boolean
    manualMarginPct?: number | null
  }) => {
    const hasCustomManual =
      prod.manualMarginPct !== undefined && prod.manualMarginPct !== null && Number(prod.manualMarginPct) > 0
    const initialMargin = hasCustomManual ? Number(prod.manualMarginPct) : autoNormalMarginPct

    const newItem: QuotationItem = {
      id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      code: prod.code || `Renglón ${items.length + 1}`,
      description: prod.description,
      unit: prod.unit || "Unidad",
      costoLista: Number(prod.costoLista) || 0,
      precioPublico: Number(prod.precioPublico) || 0,
      isSpecialQuote: false,
      divisor: marginToDivisor(initialMargin),
      pricingMode: hasCustomManual ? "manual" : "auto",
      manualMarginPct: initialMargin,
      isTightMarginOverride: Boolean(prod.isTightMargin),
      quantity: 1,
      catalogProductId: prod.id,
    }

    setItems((prev) => {
      // Si solo hay una fila vacía por defecto, reemplazarla
      if (prev.length === 1 && !prev[0].description.trim() && prev[0].costoLista === 0) {
        return [newItem]
      }
      return [...prev, newItem]
    })
    setQuickAddQuery("")
    setIsQuickAddFocused(false)
    toast({
      title: "Producto añadido a la cotización",
      description: `${prod.description}${prod.isTightMargin ? " (Protegido: Margen Ajustado)" : ""}`,
    })
  }

  // Guardar un ítem de la cotización al Catálogo de Firestore
  const handleSaveRowToCatalog = async (item: QuotationItem) => {
    if (!item.description.trim()) {
      toast({ title: "Falta descripción", description: "Escribe el nombre del producto primero.", variant: "destructive" })
      return
    }
    const alreadyExists = catalogProducts.some(
      (cp) => cp.description.trim().toLowerCase() === item.description.trim().toLowerCase()
    )
    if (alreadyExists) {
      toast({
        title: "Ya existe en el Catálogo",
        description: `"${item.description}" ya está registrado en tu Listado de Productos.`,
      })
      return
    }
    try {
      const newId = await addCatalogProduct(db, {
        code: item.code || "S/C",
        description: item.description.trim(),
        category: "Látex / Arquitectónica",
        unit: item.unit || "Unidad",
        costoLista: Number(item.costoLista) || 0,
        precioPublico: Number(item.precioPublico) || 0,
        isTightMargin: Boolean(item.isTightMarginOverride),
        manualMarginPct: item.pricingMode === "manual" ? item.manualMarginPct : null,
      })
      updateItem(item.id, { catalogProductId: newId })
      toast({
        title: "✅ Guardado en el Listado de Productos",
        description: `"${item.description}" quedó guardado en tu catálogo permanente.`,
      })
    } catch (err: any) {
      toast({
        title: "Error al guardar en catálogo",
        description: err.message || "No se pudo guardar en Firestore.",
        variant: "destructive",
      })
    }
  }

  const duplicateItem = (item: QuotationItem) => {
    const nextNum = items.length + 1
    setItems((prev) => [
      ...prev,
      {
        ...item,
        id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        code: `Renglón ${nextNum}`,
      },
    ])
  }

  const removeItem = (id: string) => {
    setItems((prev) => prev.filter((it) => it.id !== id))
  }

  // Acciones masivas que RESPETAN productos con Margen Ajustado y Manuales
  const toggleAllSpecialQuote = (enableSpecial: boolean) => {
    let updatedCount = 0
    let skippedCount = 0
    setItems((prev) =>
      prev.map((it) => {
        const c = calculateItem(it)
        if (c.isRuleExempt || it.pricingMode === "manual") {
          skippedCount++
          return it
        }
        updatedCount++
        const nextPct = enableSpecial ? autoSpecialMarginPct : autoNormalMarginPct
        return {
          ...it,
          isSpecialQuote: enableSpecial,
          manualMarginPct: nextPct,
          divisor: marginToDivisor(nextPct),
        }
      })
    )
    toast({
      title: enableSpecial
        ? `Cotización Especial (-${factoryDiscountPct}%) aplicada a ${updatedCount} ítem(s)`
        : `Modo Normal (${autoNormalMarginPct}%) aplicado a ${updatedCount} ítem(s)`,
      description:
        skippedCount > 0
          ? `${skippedCount} producto(s) con Margen Ajustado o Manual quedaron protegidos sin cambios.`
          : "Todos los renglones automáticos fueron actualizados.",
    })
  }

  const applyMarginPctToEligible = (pct: number) => {
    const cleanPct = clampMargin(pct)
    let updatedCount = 0
    let skippedCount = 0
    setItems((prev) =>
      prev.map((it) => {
        const c = calculateItem(it)
        if (c.isRuleExempt) {
          skippedCount++
          return it
        }
        updatedCount++
        return {
          ...it,
          pricingMode: "manual",
          manualMarginPct: cleanPct,
          divisor: marginToDivisor(cleanPct),
        }
      })
    )
    toast({
      title: `Margen manual ${cleanPct}% (÷ ${marginToDivisor(cleanPct)}) aplicado a ${updatedCount} ítem(s)`,
      description:
        skippedCount > 0
          ? `${skippedCount} producto(s) con Margen Ajustado quedaron protegidos.`
          : undefined,
    })
  }

  const resetAllToAuto = () => {
    setItems((prev) =>
      prev.map((it) => {
        const pct = it.isSpecialQuote ? autoSpecialMarginPct : autoNormalMarginPct
        return {
          ...it,
          pricingMode: "auto",
          manualMarginPct: pct,
          divisor: marginToDivisor(pct),
        }
      })
    )
    toast({
      title: "Modo Automático restaurado",
      description: "Los productos aplican las reglas globales (respetando la protección de margen ajustado).",
    })
  }

  const resetQuote = () => {
    if (items.length > 0 || institution.trim()) {
      if (!confirm("¿Desea limpiar esta cotización y empezar una nueva en blanco?")) return
    }
    setInstitution("")
    setContactName("")
    setReferenceProcess("")
    setQuoteStatus("Borrador")
    setQuoteNumber(`COT-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 900) + 100)}`)
    setQuoteDate(new Date().toISOString().split("T")[0])
    setItems([])
    toast({ title: "Cotización en blanco lista" })
  }

  // Guardar cotización en historial
  const saveQuote = (silent = false): SavedQuotation | null => {
    if (!institution.trim()) {
      if (!silent) {
        toast({
          title: "Falta institución o cliente",
          description: "Indique el nombre de la institución o cliente antes de guardar.",
          variant: "destructive",
        })
      }
      return null
    }

    try {
      const quoteData: SavedQuotation = {
        id: quoteNumber,
        quoteNumber,
        referenceProcess,
        institution: institution.trim(),
        contactName: contactName.trim(),
        quoteDate,
        validityDays,
        deliveryTime,
        paymentTerms,
        notes,
        factoryDiscountPct,
        autoNormalMarginPct,
        autoSpecialMarginPct,
        tightMarginThresholdPct,
        protectTightMargin,
        applyRetention1Pct,
        status: quoteStatus,
        items,
        totals: {
          totalCotizado: totals.totalCotizado,
          costoTotal: totals.costoTotal,
          utilidadBruta: totals.utilidadBruta,
          margenRealPct: totals.margenRealPct,
        },
        savedAt: new Date().toISOString(),
      }
      localStorage.setItem(`quote_${quoteNumber}`, JSON.stringify(quoteData))
      loadSavedQuotesFromStorage()
      if (!silent) {
        toast({
          title: "✅ Cotización Guardada",
          description: `La cotización ${quoteNumber} para ${institution} quedó guardada en el historial.`,
        })
      }
      return quoteData
    } catch {
      if (!silent) {
        toast({ title: "Error al guardar", description: "No se pudo guardar la cotización.", variant: "destructive" })
      }
      return null
    }
  }

  const handleLoadSavedQuote = (sq: SavedQuotation) => {
    setQuoteNumber(sq.quoteNumber)
    setReferenceProcess(sq.referenceProcess || "")
    setInstitution(sq.institution)
    setContactName(sq.contactName)
    setQuoteDate(sq.quoteDate)
    setValidityDays(sq.validityDays)
    setDeliveryTime(sq.deliveryTime || "Inmediato / 5 días hábiles")
    setPaymentTerms(sq.paymentTerms || "Crédito 30 días")
    setNotes(sq.notes || "")
    setFactoryDiscountPct(sq.factoryDiscountPct ?? 12)
    setAutoNormalMarginPct(sq.autoNormalMarginPct ?? 21)
    setAutoSpecialMarginPct(sq.autoSpecialMarginPct ?? 15)
    setTightMarginThresholdPct(sq.tightMarginThresholdPct ?? 18)
    setProtectTightMargin(sq.protectTightMargin ?? true)
    setApplyRetention1Pct(sq.applyRetention1Pct ?? false)
    setQuoteStatus(sq.status || "Borrador")
    setItems(sq.items)
    setActiveTab("builder")
    toast({ title: `Cotización ${sq.quoteNumber} Cargada`, description: `Cliente: ${sq.institution}` })
  }

  const handleDuplicateSavedQuote = (sq: SavedQuotation) => {
    const newNum = `COT-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 900) + 100)}`
    handleLoadSavedQuote({
      ...sq,
      id: newNum,
      quoteNumber: newNum,
      quoteDate: new Date().toISOString().split("T")[0],
      status: "Borrador",
    })
    toast({ title: "Cotización Duplicada", description: `Se creó la copia ${newNum} lista para editar.` })
  }

  const handleDeleteSavedQuote = (qNum: string) => {
    if (confirm(`¿Eliminar la cotización ${qNum} del historial?`)) {
      localStorage.removeItem(`quote_${qNum}`)
      loadSavedQuotesFromStorage()
      toast({ title: "Cotización Eliminada", description: `${qNum} fue eliminada del historial.` })
    }
  }

  // Descargar PDF Formal estructurado (para cotización actual o desde el historial)
  const handleDownloadPDF = (overrideQuote?: SavedQuotation) => {
    try {
      const targetItems = overrideQuote
        ? overrideQuote.items.map((it) => {
            const c = calculateItem(it)
            return {
              code: it.code || "S/C",
              description: it.description,
              unit: it.unit || "Unidad",
              quantity: it.quantity,
              unitPrice: c.precioUnitarioFinal,
              subtotal: c.subtotal,
            }
          })
        : calculatedItems.map(({ item, calcs }) => ({
            code: item.code || "S/C",
            description: item.description,
            unit: item.unit || "Unidad",
            quantity: item.quantity,
            unitPrice: calcs.precioUnitarioFinal,
            subtotal: calcs.subtotal,
          }))

      const targetTotalCotizado = overrideQuote
        ? targetItems.reduce((a, b) => a + b.subtotal, 0)
        : totals.totalCotizado
      const targetSubSinIva = targetTotalCotizado / 1.13
      const targetIva = targetTotalCotizado - targetSubSinIva
      const targetApplyRet = overrideQuote ? overrideQuote.applyRetention1Pct : applyRetention1Pct
      const targetRet = targetApplyRet && targetSubSinIva >= 100 ? targetSubSinIva * 0.01 : 0

      generateFormalQuotationPDF({
        quoteNumber: overrideQuote ? overrideQuote.quoteNumber : quoteNumber,
        quoteDate: overrideQuote ? overrideQuote.quoteDate : quoteDate,
        status: overrideQuote ? overrideQuote.status : quoteStatus,
        institution: overrideQuote ? overrideQuote.institution : institution,
        contactName: overrideQuote ? overrideQuote.contactName : contactName,
        referenceProcess: overrideQuote ? overrideQuote.referenceProcess || "" : referenceProcess,
        validityDays: overrideQuote ? overrideQuote.validityDays : validityDays,
        deliveryTime: overrideQuote ? overrideQuote.deliveryTime || "" : deliveryTime,
        paymentTerms: overrideQuote ? overrideQuote.paymentTerms || "" : paymentTerms,
        notes: overrideQuote ? overrideQuote.notes || "" : notes,
        applyRetention1Pct: targetApplyRet,
        items: targetItems,
        totals: {
          subtotalSinIva: targetSubSinIva,
          iva13: targetIva,
          retencion1: targetRet,
          liquidoRecibir: targetTotalCotizado - targetRet,
          totalCotizado: targetTotalCotizado,
        },
        company: companyProfile,
      })

      toast({
        title: "📄 PDF Formal Descargado",
        description: `Cotización ${overrideQuote ? overrideQuote.quoteNumber : quoteNumber} lista para enviar al cliente.`,
      })
    } catch (err) {
      console.error(err)
      toast({ title: "Error generando PDF", variant: "destructive" })
    }
  }

  // Importar Solicitud Word/PDF con IA (con cruce automático contra el Catálogo de Productos)
  const handleImportWordOrPdfWithAI = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    const lower = file.name.toLowerCase()
    const isWord = lower.endsWith(".docx") || lower.endsWith(".doc")
    const isPdf = lower.endsWith(".pdf")

    if (!isWord && !isPdf) {
      toast({
        title: "Formato no soportado",
        description: "Seleccione un archivo Word (.docx / .doc) o PDF.",
        variant: "destructive",
      })
      return
    }

    try {
      setIsImportingAI(true)
      let dataUri = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = (ev) => resolve(ev.target?.result as string)
        reader.onerror = reject
        reader.readAsDataURL(file)
      })

      if (isWord && dataUri.includes("base64,")) {
        const b64 = dataUri.split("base64,")[1]
        const mime = lower.endsWith(".doc")
          ? "application/msword"
          : "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        dataUri = `data:${mime};base64,${b64}`
      }

      const resp = await aiTenderParser({ pdfDataUri: dataUri, documentName: file.name })
      if (!resp.success || !resp.data) {
        throw new Error(resp.error || "No se pudieron extraer los renglones del documento.")
      }

      const d = resp.data
      if (d.customerName) setInstitution(d.customerName)
      if (d.purchaseOrder || d.projectName) {
        setReferenceProcess([d.purchaseOrder, d.projectName].filter(Boolean).join(" - "))
      }
      if (d.deliveryDeadline) setDeliveryTime(d.deliveryDeadline)
      if (d.paymentTerms) setPaymentTerms(d.paymentTerms)

      if (d.items && d.items.length > 0) {
        const importedItems: QuotationItem[] = d.items.map((it, idx) => {
          const desc = (it.description || `Producto ${idx + 1}`).trim()
          const matchedCat = catalogProducts.find(
            (cp) =>
              (it.code && cp.code && cp.code.trim().toLowerCase() === it.code.trim().toLowerCase()) ||
              cp.description.trim().toLowerCase() === desc.toLowerCase()
          )
          const costo = matchedCat ? Number(matchedCat.costoLista) || 0 : Number(it.unitPrice) || 0
          const pub = matchedCat
            ? Number(matchedCat.precioPublico) || 0
            : Number(it.unitPrice) > 0
            ? Number((Number(it.unitPrice) / 0.7).toFixed(2))
            : 0
          const hasManual =
            matchedCat?.manualMarginPct !== undefined &&
            matchedCat?.manualMarginPct !== null &&
            Number(matchedCat.manualMarginPct) > 0
          const initMargin = hasManual ? Number(matchedCat!.manualMarginPct) : autoNormalMarginPct

          return {
            id: `item-${Date.now()}-${idx}`,
            code: it.code || matchedCat?.code || `Renglón ${idx + 1}`,
            description: desc,
            unit: it.unit || matchedCat?.unit || "Galón",
            costoLista: costo,
            precioPublico: pub,
            isSpecialQuote: false,
            divisor: marginToDivisor(initMargin),
            pricingMode: hasManual ? "manual" : "auto",
            manualMarginPct: initMargin,
            isTightMarginOverride: Boolean(matchedCat?.isTightMargin),
            quantity: Number(it.quantity) || 1,
            catalogProductId: matchedCat?.id,
          }
        })
        setItems(importedItems)
      }

      toast({
        title: isWord ? "Solicitud Word Importada con IA" : "Solicitud PDF Importada con IA",
        description: `Se cargaron ${d.items?.length || 0} renglones en el cotizador.`,
      })
    } catch (err: any) {
      toast({
        title: "Error al importar con IA",
        description: err.message || "No se pudo procesar el archivo.",
        variant: "destructive",
      })
    } finally {
      setIsImportingAI(false)
      if (e.target) e.target.value = ""
    }
  }

  // Importar filas de cotización desde Excel
  const handleImportExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    try {
      const XLSX = await import("xlsx")
      const reader = new FileReader()
      reader.onload = (evt) => {
        try {
          const bstr = evt.target?.result
          const wb = XLSX.read(bstr, { type: "binary" })
          const ws = wb.Sheets[wb.SheetNames[0]]
          const data = XLSX.utils.sheet_to_json(ws)

          const imported: QuotationItem[] = []
          data.forEach((row: any, idx: number) => {
            const desc =
              row["DESCRIPCION"] ||
              row["DESCRIPCIÓN"] ||
              row["DESCRIPCION DEL PRODUCTO"] ||
              row["Descripcion"] ||
              row["Producto"] ||
              ""
            const code = row["CODIGO"] || row["CÓDIGO"] || row["RENGLON"] || row["Codigo"] || `Renglón ${idx + 1}`
            const unit = row["UNIDAD"] || row["Unidad"] || "Galón"
            const qty = Number(row["CANTIDAD"] || row["Cantidad"] || 1) || 1
            const costo = Number(row["COSTO LISTA"] || row["COSTO"] || row["Costo"] || 0) || 0
            const pub = Number(row["PRECIO PUBLICO"] || row["PRECIO PÚBLICO"] || row["Publico"] || 0) || 0
            const rawManualPct = Number(row["MARGEN %"] || row["PORCENTAJE"] || 0) || 0

            if (String(desc).trim()) {
              const marginPct = rawManualPct > 0 ? clampMargin(rawManualPct) : autoNormalMarginPct
              imported.push({
                id: `item-${Date.now()}-${idx}`,
                code: String(code).trim(),
                description: String(desc).trim(),
                unit: String(unit).trim(),
                costoLista: costo,
                precioPublico: pub,
                isSpecialQuote: false,
                divisor: marginToDivisor(marginPct),
                pricingMode: rawManualPct > 0 ? "manual" : "auto",
                manualMarginPct: marginPct,
                isTightMarginOverride: false,
                quantity: qty,
              })
            }
          })

          if (imported.length > 0) {
            setItems(imported)
            toast({ title: "Excel Importado", description: `Se cargaron ${imported.length} productos en la cotización.` })
          } else {
            toast({
              title: "Sin filas válidas",
              description: "Verifique que el Excel tenga columna DESCRIPCION y CANTIDAD.",
              variant: "destructive",
            })
          }
        } catch {
          toast({ title: "Error leyendo Excel", description: "El archivo no es un Excel válido.", variant: "destructive" })
        }
      }
      reader.readAsBinaryString(file)
    } catch (err) {
      console.error(err)
    }
    e.target.value = ""
  }

  // Exportar Cotización a Excel (.xlsx) con 2 pestañas
  const handleExportExcel = async () => {
    try {
      const XLSX = await import("xlsx")
      const wb = XLSX.utils.book_new()

      const clientRows = calculatedItems.map(({ item, calcs }, idx) => ({
        "No.": idx + 1,
        "Renglón / Código": item.code || `Renglón ${idx + 1}`,
        "Descripción del Producto": item.description,
        "Unidad de Medida": item.unit || "Unidad",
        Cantidad: item.quantity,
        "Precio Unitario c/IVA ($)": Number(calcs.precioUnitarioFinal.toFixed(2)),
        "Subtotal c/IVA ($)": Number(calcs.subtotal.toFixed(2)),
      }))
      const wsClient = XLSX.utils.json_to_sheet(clientRows)
      XLSX.utils.book_append_sheet(wb, wsClient, "Oferta Cliente")

      const internalRows = calculatedItems.map(({ item, calcs }, idx) => ({
        "No.": idx + 1,
        "Renglón / Código": item.code || `Renglón ${idx + 1}`,
        Descripción: item.description,
        Unidad: item.unit || "Unidad",
        "Costo Lista c/IVA ($)": item.costoLista,
        "Precio Público ($)": item.precioPublico,
        "Margen Público (%)": Number(calcs.margenPublico.toFixed(1)),
        "Margen Ajustado (Exento)": calcs.isRuleExempt ? "SÍ (Exento de Regla)" : "NO",
        "Modo Precio": item.pricingMode === "manual" ? "Manual" : "Automático",
        "Regla Aplicada": calcs.appliedRuleLabel,
        "Cot. Especial Fábrica": calcs.appliesSpecialDiscount ? `SÍ (-${factoryDiscountPct}%)` : "NO",
        "Costo Real ($)": Number(calcs.costoReal.toFixed(2)),
        "Margen Aplicado (%)": Number(calcs.effectiveMarginPct.toFixed(1)),
        "Divisor Equiv. (÷)": calcs.effectiveDivisor,
        "Precio Unitario Cotizado ($)": Number(calcs.precioUnitarioFinal.toFixed(2)),
        Cantidad: item.quantity,
        "Subtotal Venta ($)": Number(calcs.subtotal.toFixed(2)),
        "Costo Total Línea ($)": Number(calcs.costoTotalItem.toFixed(2)),
        "Utilidad Bruta Línea ($)": Number(calcs.utilidadItem.toFixed(2)),
        "Margen Real (%)": Number(calcs.margenItemPct.toFixed(1)),
      }))
      const wsInternal = XLSX.utils.json_to_sheet(internalRows)
      XLSX.utils.book_append_sheet(wb, wsInternal, "Analisis Interno Margen")

      XLSX.writeFile(
        wb,
        `Cotizacion_${quoteNumber}_${(institution || "Cliente").replace(/[^a-zA-Z0-9]/g, "_").slice(0, 25)}.xlsx`
      )
      toast({
        title: "Excel Exportado",
        description: "Incluye pestaña 'Oferta Cliente' y pestaña 'Análisis Interno Margen'.",
      })
    } catch (err) {
      console.error(err)
      toast({ title: "Error al exportar Excel", variant: "destructive" })
    }
  }

  // Convertir Cotización Aprobada en Proyecto Institucional en Firestore
  const handleConvertToProject = async () => {
    if (!institution.trim()) {
      toast({
        title: "Falta nombre de Institución / Cliente",
        description: "Ingrese la institución antes de convertir la cotización en proyecto.",
        variant: "destructive",
      })
      return
    }

    const validItems = calculatedItems.filter((c) => c.item.description.trim() !== "")
    if (validItems.length === 0) {
      toast({
        title: "Sin productos",
        description: "Agregue al menos un producto con descripción para crear el proyecto.",
        variant: "destructive",
      })
      return
    }

    setIsConvertingToProject(true)
    try {
      let matchedCustId = ""
      let matchedCustName = institution.trim()

      const existingCust = customers.find(
        (c) =>
          c.name.trim().toLowerCase() === matchedCustName.toLowerCase() ||
          c.name.trim().toLowerCase().includes(matchedCustName.toLowerCase()) ||
          matchedCustName.toLowerCase().includes(c.name.trim().toLowerCase())
      )

      if (existingCust) {
        matchedCustId = existingCust.id
        matchedCustName = existingCust.name
      } else {
        matchedCustId = await addEntity(db, {
          name: matchedCustName,
          type: "customer",
          isGranContribuyente: applyRetention1Pct,
        })
      }

      const expectedProducts: ProjectProduct[] = validItems.map(({ item, calcs }, idx) => ({
        code: item.code?.trim() || `Renglón ${idx + 1}`,
        description: item.description.trim(),
        unit: item.unit || "Unidad",
        quantity: Number(item.quantity) || 1,
        unitPrice: Number(calcs.precioUnitarioFinal.toFixed(2)),
      }))

      const projName = referenceProcess.trim()
        ? `${institution.trim()} - ${referenceProcess.trim()}`
        : `Proyecto ${institution.trim()} (${quoteNumber})`

      const createdProjId = await addProject(db, {
        name: projName,
        purchaseOrder: referenceProcess.trim() || quoteNumber,
        targetSaleAmount: Number(totals.totalCotizado.toFixed(2)),
        customerId: matchedCustId || "institucional",
        customerName: matchedCustName,
        expectedProducts,
        status: "active",
        warrantyStartDate: new Date().toISOString().split("T")[0],
        warrantyMonths: 12,
        deliveryDeadline: deliveryTime || null,
        paymentTerms: paymentTerms || null,
        orderRequirements: `Generado desde Cotización ${quoteNumber}. Contacto: ${contactName}. ${notes || ""}`.trim(),
      })

      setQuoteStatus("Aprobada")
      const saved = saveQuote(true)
      if (saved && createdProjId) {
        localStorage.setItem(
          `quote_${quoteNumber}`,
          JSON.stringify({ ...saved, status: "Aprobada", convertedProjectId: createdProjId })
        )
        loadSavedQuotesFromStorage()
      }

      toast({
        title: "🚀 Proyecto Institucional Creado",
        description: `La cotización ${quoteNumber} se convirtió en "${projName}" con ${expectedProducts.length} renglones.`,
      })
      router.push("/institutional")
    } catch (err: any) {
      toast({
        title: "Error al crear proyecto",
        description: err.message || "No se pudo convertir la cotización en proyecto.",
        variant: "destructive",
      })
    } finally {
      setIsConvertingToProject(false)
    }
  }

  // ------------------------------------------------------------------
  // CRUD DEL LISTADO DE PRODUCTOS (CATÁLOGO EN FIRESTORE)
  // ------------------------------------------------------------------
  const openCreateCatalogModal = () => {
    setEditingCatalogProduct(null)
    setProductForm({
      brand: "",
      subBrand: "",
      code: "",
      lineType: "LN",
      description: "",
      category: "Linea Arquitectonica",
      unit: "Galón",
      padSinIva: 0,
      costoLista: 0,
      psmSinIva: 0,
      precioPublico: 0,
      isTightMargin: false,
      manualMarginPct: "",
      notes: "",
    })
    setIsProductModalOpen(true)
  }

  const openEditCatalogModal = (prod: CatalogProduct) => {
    setEditingCatalogProduct(prod)
    const padCon = Number(prod.costoLista) || 0
    const padSin = Number(prod.padSinIva) || (padCon > 0 ? Number((padCon / 1.13).toFixed(2)) : 0)
    const psmCon = Number(prod.precioPublico) || 0
    const psmSin = Number(prod.psmSinIva) || (psmCon > 0 ? Number((psmCon / 1.13).toFixed(2)) : 0)
    setProductForm({
      brand: prod.brand || "",
      subBrand: prod.subBrand || "",
      code: prod.code || "",
      lineType: prod.lineType || "LN",
      description: prod.description || "",
      category: prod.category || "Linea Arquitectonica",
      unit: prod.unit || "Galón",
      padSinIva: padSin,
      costoLista: padCon,
      psmSinIva: psmSin,
      precioPublico: psmCon,
      isTightMargin: Boolean(prod.isTightMargin),
      manualMarginPct:
        prod.manualMarginPct !== undefined && prod.manualMarginPct !== null ? String(prod.manualMarginPct) : "",
      notes: prod.notes || "",
    })
    setIsProductModalOpen(true)
  }

  const handleSaveCatalogProduct = async () => {
    if (!productForm.description.trim()) {
      toast({
        title: "Falta descripción",
        description: "Ingrese el nombre o descripción técnica del producto.",
        variant: "destructive",
      })
      return
    }
    setIsSavingProduct(true)
    try {
      const padCon = Number(productForm.costoLista) || 0
      const padSin = Number(productForm.padSinIva) || (padCon > 0 ? Number((padCon / 1.13).toFixed(2)) : 0)
      const psmCon = Number(productForm.precioPublico) || 0
      const psmSin = Number(productForm.psmSinIva) || (psmCon > 0 ? Number((psmCon / 1.13).toFixed(2)) : 0)

      const payload = {
        brand: productForm.brand.trim(),
        subBrand: productForm.subBrand.trim(),
        code: productForm.code.trim() || "S/C",
        lineType: productForm.lineType.trim() || "LN",
        description: productForm.description.trim(),
        category: productForm.category || "Otros",
        unit: productForm.unit.trim() || "Unidad",
        padSinIva: padSin,
        costoLista: padCon,
        psmSinIva: psmSin,
        precioPublico: psmCon,
        isTightMargin: Boolean(productForm.isTightMargin),
        manualMarginPct:
          productForm.manualMarginPct.trim() !== "" ? clampMargin(Number(productForm.manualMarginPct)) : null,
        notes: productForm.notes.trim(),
      }
      if (editingCatalogProduct) {
        await updateCatalogProduct(db, editingCatalogProduct.id, payload)
        toast({ title: "✅ Producto Actualizado", description: `"${payload.description}" actualizado en tu catálogo.` })
      } else {
        await addCatalogProduct(db, payload)
        toast({ title: "✅ Producto Agregado", description: `"${payload.description}" añadido al Listado de Productos.` })
      }
      setIsProductModalOpen(false)
    } catch (err: any) {
      toast({
        title: "Error al guardar producto",
        description: err.message || "No se pudo guardar en Firestore.",
        variant: "destructive",
      })
    } finally {
      setIsSavingProduct(false)
    }
  }

  const handleDeleteCatalogProd = async (prod: CatalogProduct) => {
    if (!confirm(`¿Eliminar "${prod.description}" del Listado de Productos?`)) return
    try {
      await deleteCatalogProduct(db, prod.id)
      toast({ title: "Producto eliminado", description: `"${prod.description}" fue removido del catálogo.` })
    } catch (err: any) {
      toast({ title: "Error al eliminar", description: err.message, variant: "destructive" })
    }
  }

  const handleClearCatalog = async () => {
    if (catalogProducts.length === 0) return
    if (
      !confirm(
        `¿Seguro que deseas vaciar los ${catalogProducts.length} productos del Listado para subir una lista limpia nueva?`
      )
    ) {
      return
    }
    setIsSyncingCatalog(true)
    try {
      const removed = await clearCatalogProducts(db)
      setCatalogPage(1)
      toast({
        title: "Catálogo vaciado",
        description: `Se eliminaron ${removed} productos. Ya puedes subir tu nuevo Excel de precios.`,
      })
    } catch (err: any) {
      toast({ title: "Error vaciando catálogo", description: err.message, variant: "destructive" })
    } finally {
      setIsSyncingCatalog(false)
    }
  }

  // Descargar plantilla / exportar Excel con la MISMA estructura oficial de Lista de Precios
  const handleDownloadCatalogTemplate = async () => {
    const XLSX = await import("xlsx")
    const rows =
      catalogProducts.length > 0
        ? catalogProducts.map((p) => ({
            Marca: p.brand || "",
            "sub Marca": p.subBrand || "",
            CODIGOS: p.code || "",
            "LN / PE / NUEVO": p.lineType || "LN",
            "DESCRIPCION DEL PRODUCTO": p.description || "",
            LINEA: p.category || "Linea Arquitectonica",
            UNIDAD: p.unit || "Galón",
            "PAD SIN IVA": Number(p.padSinIva ?? (p.costoLista > 0 ? (p.costoLista / 1.13).toFixed(2) : 0)),
            "PAD CON IVA": Number(p.costoLista || 0),
            "PSM SIN IVA": Number(p.psmSinIva ?? (p.precioPublico > 0 ? (p.precioPublico / 1.13).toFixed(2) : 0)),
            "PSM CON IVA": Number(p.precioPublico || 0),
          }))
        : [
            {
              Marca: "Loxon",
              "sub Marca": "Loxon Xp",
              CODIGOS: "A24W451-1",
              "LN / PE / NUEVO": "LN",
              "DESCRIPCION DEL PRODUCTO": "LOXON XP MATE BASE EXTRA WHITE",
              LINEA: "Linea Arquitectonica",
              UNIDAD: "Galón",
              "PAD SIN IVA": 31.54,
              "PAD CON IVA": 35.64,
              "PSM SIN IVA": 48.58,
              "PSM CON IVA": 54.9,
            },
            {
              Marca: "Loxon",
              "sub Marca": "Loxon Xp",
              CODIGOS: "A24W451-5",
              "LN / PE / NUEVO": "LN",
              "DESCRIPCION DEL PRODUCTO": "LOXON XP MATE BASE EXTRA WHITE",
              LINEA: "Linea Arquitectonica",
              UNIDAD: "Cubeta 5 Gal",
              "PAD SIN IVA": 145.95,
              "PAD CON IVA": 164.93,
              "PSM SIN IVA": 225.66,
              "PSM CON IVA": 255.0,
            },
          ]

    const wb = XLSX.utils.book_new()
    const ws = XLSX.utils.json_to_sheet(rows)
    XLSX.utils.book_append_sheet(wb, ws, "Lista de Precios")
    XLSX.writeFile(
      wb,
      catalogProducts.length > 0
        ? `Lista_Precios_Catalogo_Tecnicolor_${new Date().toISOString().split("T")[0]}.xlsx`
        : "Plantilla_Lista_Precios_Pinturas_Tecnicolor.xlsx"
    )
  }

  // Importador nativo para el Excel oficial de Lista de Precios (.xls y .xlsx, multi-hoja)
  // Detecta automáticamente filas de título ("LISTA DE PRECIOS NOVIEMBRE 2026"), columnas dinámicas PAD/PSM con cualquier mes/año,
  // presentación desde el sufijo del código (-5, -1, -1/4) y actualiza precios por CODIGOS sin duplicar.
  const handleImportCatalogExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setIsSyncingCatalog(true)
    try {
      const XLSX = await import("xlsx")
      const buffer = await file.arrayBuffer()
      const wb = XLSX.read(buffer, { type: "array" })

      // Ordenar hojas: primero las hojas por Línea (para conservar su nombre como categoría), y al final "lista completa" solo para rescatar faltantes
      const allSheets = wb.SheetNames || []
      const individualSheets = allSheets.filter((name) => !normalizeHeaderText(name).includes("LISTA COMPLETA"))
      const fullListSheets = allSheets.filter((name) => normalizeHeaderText(name).includes("LISTA COMPLETA"))
      const orderedSheets = individualSheets.length > 0 ? [...individualSheets, ...fullListSheets] : allSheets

      const parsedMap = new Map<string, Omit<CatalogProduct, "id" | "createdAt">>()
      let sheetsWithData = 0

      for (const sheetName of orderedSheets) {
        const ws = wb.Sheets[sheetName]
        if (!ws) continue
        const matrix = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: "" })
        if (!Array.isArray(matrix) || matrix.length < 2) continue

        // Buscar la fila real de encabezados dentro de las primeras 10 filas (saltando banners como "LISTA DE PRECIOS NOVIEMBRE 2026")
        let headerRowIdx = -1
        let colMap = {
          brand: -1,
          subBrand: -1,
          code: -1,
          lineType: -1,
          desc: -1,
          category: -1,
          unit: -1,
          padSinIva: -1,
          padConIva: -1,
          psmSinIva: -1,
          psmConIva: -1,
          tight: -1,
          manualMargin: -1,
        }

        const maxScan = Math.min(10, matrix.length)
        for (let r = 0; r < maxScan; r++) {
          const row = matrix[r]
          if (!Array.isArray(row)) continue
          const normRow = row.map((cell) => normalizeHeaderText(cell))

          const descIdx = normRow.findIndex(
            (h) => h.includes("DESCRIPCION") || h === "PRODUCTO" || h === "NOMBRE DEL PRODUCTO"
          )
          const codeIdx = normRow.findIndex(
            (h) => h.includes("CODIGO") || h === "SKU" || h === "COD"
          )
          const priceIdx = normRow.findIndex(
            (h) => h.includes("PAD") || h.includes("PSM") || h.includes("COSTO") || h.includes("PRECIO")
          )

          if (descIdx >= 0 && (codeIdx >= 0 || priceIdx >= 0)) {
            headerRowIdx = r
            normRow.forEach((h, idx) => {
              if (!h) return
              if (colMap.subBrand === -1 && h.includes("SUB") && h.includes("MARCA")) colMap.subBrand = idx
              else if (colMap.brand === -1 && h.includes("MARCA") && !h.includes("SUB")) colMap.brand = idx
              else if (colMap.code === -1 && (h.includes("CODIGO") || h === "SKU" || h === "COD")) colMap.code = idx
              else if (colMap.lineType === -1 && (h.includes("LN") || h.includes("PE") || h.includes("NUEVO"))) colMap.lineType = idx
              else if (colMap.desc === -1 && (h.includes("DESCRIPCION") || h === "PRODUCTO")) colMap.desc = idx
              else if (colMap.category === -1 && (h.includes("LINEA") || h.includes("CATEGORIA"))) colMap.category = idx
              else if (colMap.unit === -1 && (h.includes("UNIDAD") || h.includes("PRESENTACION"))) colMap.unit = idx
              else if (colMap.padSinIva === -1 && ((h.includes("PAD") && h.includes("SIN")) || (h.includes("COSTO") && h.includes("SIN")))) colMap.padSinIva = idx
              else if (colMap.padConIva === -1 && ((h.includes("PAD") && h.includes("CON")) || h.includes("COSTO LISTA") || h === "COSTO")) colMap.padConIva = idx
              else if (colMap.psmSinIva === -1 && ((h.includes("PSM") && h.includes("SIN")) || (h.includes("PUBLICO") && h.includes("SIN")))) colMap.psmSinIva = idx
              else if (colMap.psmConIva === -1 && ((h.includes("PSM") && h.includes("CON")) || h.includes("PRECIO PUBLICO") || h === "PUBLICO")) colMap.psmConIva = idx
              else if (colMap.tight === -1 && h.includes("AJUSTADO")) colMap.tight = idx
              else if (colMap.manualMargin === -1 && h.includes("MARGEN")) colMap.manualMargin = idx
            })
            break
          }
        }

        if (headerRowIdx === -1 || colMap.desc === -1) continue

        let sheetAddedAny = false
        let lastBrand = ""
        let lastSubBrand = ""
        const isFullListSheet = normalizeHeaderText(sheetName).includes("LISTA COMPLETA")

        for (let r = headerRowIdx + 1; r < matrix.length; r++) {
          const row = matrix[r]
          if (!Array.isArray(row)) continue

          const desc = String(row[colMap.desc] ?? "").trim()
          const code = colMap.code >= 0 ? String(row[colMap.code] ?? "").trim() : ""
          if (!desc || normalizeHeaderText(desc).includes("DESCRIPCION DEL PRODUCTO")) continue

          const rawBrand = colMap.brand >= 0 ? String(row[colMap.brand] ?? "").trim() : ""
          const rawSubBrand = colMap.subBrand >= 0 ? String(row[colMap.subBrand] ?? "").trim() : ""
          if (rawBrand) lastBrand = rawBrand
          if (rawSubBrand) lastSubBrand = rawSubBrand

          const brand = rawBrand || (code ? lastBrand : "")
          const subBrand = rawSubBrand || (code ? lastSubBrand : "")
          const lineType = colMap.lineType >= 0 ? String(row[colMap.lineType] ?? "").trim() : ""
          const rowCat = colMap.category >= 0 ? String(row[colMap.category] ?? "").trim() : ""

          let padSinIva = colMap.padSinIva >= 0 ? parseExcelMoney(row[colMap.padSinIva]) : 0
          let padConIva = colMap.padConIva >= 0 ? parseExcelMoney(row[colMap.padConIva]) : 0
          let psmSinIva = colMap.psmSinIva >= 0 ? parseExcelMoney(row[colMap.psmSinIva]) : 0
          let psmConIva = colMap.psmConIva >= 0 ? parseExcelMoney(row[colMap.psmConIva]) : 0

          // Completar automáticamente par Sin IVA / Con IVA (13% El Salvador) si solo viene uno
          if (padConIva === 0 && padSinIva > 0) padConIva = Number((padSinIva * 1.13).toFixed(2))
          if (padSinIva === 0 && padConIva > 0) padSinIva = Number((padConIva / 1.13).toFixed(2))
          if (psmConIva === 0 && psmSinIva > 0) psmConIva = Number((psmSinIva * 1.13).toFixed(2))
          if (psmSinIva === 0 && psmConIva > 0) psmSinIva = Number((psmConIva / 1.13).toFixed(2))

          // Ignorar filas separadoras sin código ni precio
          if (!code && padConIva === 0 && psmConIva === 0) continue

          const dedupeKey = code
            ? `CODE::${code.toUpperCase()}`
            : `DESC::${desc.toUpperCase()}`

          // Si ya lo leímos desde su hoja específica (ej. "Linea Arquitectonica"), no sobreescribir desde "lista completa"
          if (parsedMap.has(dedupeKey) && isFullListSheet) continue

          const unit =
            colMap.unit >= 0 && String(row[colMap.unit] ?? "").trim()
              ? String(row[colMap.unit]).trim()
              : detectUnitFromCodeAndDesc(code, desc)

          const tightRaw = colMap.tight >= 0 ? normalizeHeaderText(row[colMap.tight]) : ""
          const pubMargin = padConIva > 0 && psmConIva > 0 ? (1 - padConIva / psmConIva) * 100 : null
          const isTightMargin =
            tightRaw === "SI" || tightRaw === "TRUE" || tightRaw === "1"
              ? true
              : pubMargin !== null && pubMargin < tightMarginThresholdPct

          const rawManual = colMap.manualMargin >= 0 ? row[colMap.manualMargin] : ""
          const manualMarginPct =
            rawManual !== undefined && rawManual !== null && String(rawManual).trim() !== ""
              ? clampMargin(parseExcelMoney(rawManual))
              : null

          const category = rowCat || (isFullListSheet ? brand || "Lista Completa" : sheetName.trim())

          parsedMap.set(dedupeKey, {
            brand,
            subBrand,
            code: code || `P-${parsedMap.size + 1}`,
            lineType,
            description: desc,
            category,
            unit,
            padSinIva,
            costoLista: padConIva,
            psmSinIva,
            precioPublico: psmConIva,
            isTightMargin,
            manualMarginPct,
          })
          sheetAddedAny = true
        }

        if (sheetAddedAny) sheetsWithData++
      }

      const finalProducts = Array.from(parsedMap.values())
      if (finalProducts.length === 0) {
        toast({
          title: "No se detectaron productos",
          description:
            "Verifica que el archivo Excel contenga columnas de CODIGOS, DESCRIPCION DEL PRODUCTO y precios PAD / PSM.",
          variant: "destructive",
        })
        return
      }

      const { added, updated } = await upsertCatalogProductsBatch(db, finalProducts)
      setCatalogPage(1)
      toast({
        title: `📦 Lista de Precios cargada (${finalProducts.length} productos de ${sheetsWithData} hoja(s))`,
        description: `${added} nuevos agregados • ${updated} existentes actualizados con los precios más recientes.`,
      })
    } catch (err: any) {
      console.error("Error importando Excel de precios:", err)
      toast({
        title: "Error leyendo el Excel",
        description: err?.message || "Asegúrate de que el archivo sea .xls o .xlsx válido.",
        variant: "destructive",
      })
    } finally {
      setIsSyncingCatalog(false)
      e.target.value = ""
    }
  }

  // Sincronizar productos desde Inventario Global y Proyectos al Catálogo oficial
  const handleImportFromSystemToCatalog = async () => {
    const existingSet = new Set(catalogProducts.map((p) => (p.description || "").trim().toLowerCase()))
    const toAdd: Omit<CatalogProduct, "id" | "createdAt">[] = []

    inventory.forEach((inv) => {
      const desc = (inv.description || "").trim()
      if (!desc || existingSet.has(desc.toLowerCase())) return
      existingSet.add(desc.toLowerCase())
      toAdd.push({
        code: inv.code || "INV",
        description: desc,
        category: "Otros",
        unit: "Unidad",
        costoLista: Number(inv.unitPrice) || 0,
        precioPublico: 0,
        isTightMargin: false,
        manualMarginPct: null,
      })
    })

    projects.forEach((proj) => {
      ;(proj.expectedProducts || []).forEach((ep) => {
        const desc = (ep.description || "").trim()
        if (!desc || existingSet.has(desc.toLowerCase())) return
        existingSet.add(desc.toLowerCase())
        toAdd.push({
          code: ep.code || "OC",
          description: desc,
          category: "Otros",
          unit: ep.unit || "Unidad",
          costoLista: 0,
          precioPublico: Number(ep.unitPrice) || 0,
          isTightMargin: false,
          manualMarginPct: null,
        })
      })
    })

    if (toAdd.length === 0) {
      toast({
        title: "Catálogo al día",
        description: "Todos los productos de Inventario y Proyectos ya están en tu catálogo.",
      })
      return
    }

    setIsSyncingCatalog(true)
    try {
      const added = await addCatalogProductsBatch(db, toAdd.slice(0, 150))
      toast({
        title: `✅ ${added} producto(s) traídos al Catálogo`,
        description: "Ahora puedes editarles su Costo Lista, Precio Público o marcarlos como Margen Ajustado.",
      })
    } catch (err: any) {
      toast({ title: "Error sincronizando", description: err.message, variant: "destructive" })
    } finally {
      setIsSyncingCatalog(false)
    }
  }

  const availableCatalogCategories = React.useMemo(() => {
    const set = new Set<string>()
    catalogProducts.forEach((p) => {
      if (p.category) set.add(p.category)
    })
    return Array.from(set).sort((a, b) => a.localeCompare(b))
  }, [catalogProducts])

  const availableCatalogBrands = React.useMemo(() => {
    const set = new Set<string>()
    catalogProducts.forEach((p) => {
      if (p.brand) set.add(p.brand)
    })
    return Array.from(set).sort((a, b) => a.localeCompare(b))
  }, [catalogProducts])

  const filteredCatalog = React.useMemo(() => {
    const q = catalogSearch.trim().toLowerCase()
    return catalogProducts.filter((p) => {
      if (catalogCategoryFilter !== "all" && (p.category || "Otros") !== catalogCategoryFilter) return false
      if (catalogBrandFilter !== "all" && (p.brand || "") !== catalogBrandFilter) return false
      const pubMargin =
        p.precioPublico > 0 && p.costoLista > 0 ? (1 - p.costoLista / p.precioPublico) * 100 : null
      const isTight =
        Boolean(p.isTightMargin) || (pubMargin !== null && pubMargin < tightMarginThresholdPct)
      if (catalogOnlyTightFilter && !isTight) return false
      if (!q) return true
      return (
        (p.description || "").toLowerCase().includes(q) ||
        (p.code || "").toLowerCase().includes(q) ||
        (p.brand || "").toLowerCase().includes(q) ||
        (p.subBrand || "").toLowerCase().includes(q) ||
        (p.category || "").toLowerCase().includes(q)
      )
    })
  }, [
    catalogProducts,
    catalogSearch,
    catalogCategoryFilter,
    catalogBrandFilter,
    catalogOnlyTightFilter,
    tightMarginThresholdPct,
  ])

  const catalogTotalPages = Math.max(1, Math.ceil(filteredCatalog.length / CATALOG_PAGE_SIZE))
  const safeCatalogPage = Math.min(catalogPage, catalogTotalPages)
  const paginatedCatalog = React.useMemo(() => {
    const start = (safeCatalogPage - 1) * CATALOG_PAGE_SIZE
    return filteredCatalog.slice(start, start + CATALOG_PAGE_SIZE)
  }, [filteredCatalog, safeCatalogPage])

  React.useEffect(() => {
    setCatalogPage(1)
  }, [catalogSearch, catalogCategoryFilter, catalogBrandFilter, catalogOnlyTightFilter])

  const filteredHistory = React.useMemo(() => {
    const q = historySearch.trim().toLowerCase()
    return savedQuotes.filter((sq) => {
      if (historyStatusFilter !== "all" && sq.status !== historyStatusFilter) return false
      if (!q) return true
      return (
        sq.quoteNumber.toLowerCase().includes(q) ||
        sq.institution.toLowerCase().includes(q) ||
        (sq.referenceProcess || "").toLowerCase().includes(q) ||
        (sq.contactName || "").toLowerCase().includes(q)
      )
    })
  }, [savedQuotes, historySearch, historyStatusFilter])

  // Cálculo informativo dentro del modal de crear/editar producto de catálogo
  const formPubMargin =
    productForm.precioPublico > 0 && productForm.costoLista > 0
      ? (1 - productForm.costoLista / productForm.precioPublico) * 100
      : null

  return (
    <AppLayout>
      <div className="space-y-6 max-w-full pb-16 print:pb-0">
        {/* Inputs ocultos de archivos */}
        <input
          type="file"
          ref={aiFileInputRef}
          className="hidden"
          accept=".docx,.doc,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword,.pdf,application/pdf"
          onChange={handleImportWordOrPdfWithAI}
        />
        <input
          type="file"
          ref={excelFileInputRef}
          className="hidden"
          accept=".xlsx,.xls"
          onChange={handleImportExcel}
        />
        <input
          type="file"
          ref={catalogExcelInputRef}
          className="hidden"
          accept=".xlsx,.xls,.csv"
          onChange={handleImportCatalogExcel}
        />

        {/* ENCABEZADO PRINCIPAL SIMPLE Y CLARO */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-border pb-4 print:hidden">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-primary/10 text-primary border border-primary/20 shrink-0">
              <Calculator className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-xl font-bold font-headline tracking-tight text-foreground">
                  Cotizaciones
                </h2>
                <Badge variant="outline" className="font-mono text-xs bg-primary/5 text-primary border-primary/25">
                  {quoteNumber}
                </Badge>
                <Badge
                  variant={
                    quoteStatus === "Aprobada"
                      ? "default"
                      : quoteStatus === "Rechazada"
                      ? "destructive"
                      : "secondary"
                  }
                  className="text-[11px]"
                >
                  {quoteStatus}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                1. Escribe el cliente · 2. Agrega productos de tu catálogo · 3. Descarga tu PDF formal.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <Button variant="outline" size="sm" onClick={resetQuote} className="h-8 gap-1.5 text-xs">
              <RotateCcw className="h-3.5 w-3.5" /> Nueva
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => saveQuote(false)}
              disabled={items.length === 0}
              className="h-8 gap-1.5 text-xs font-semibold"
            >
              <Save className="h-3.5 w-3.5 text-primary" /> Guardar
            </Button>

            <Button
              size="sm"
              onClick={() => handleDownloadPDF()}
              disabled={items.length === 0}
              className="h-8 gap-1.5 text-xs font-bold"
            >
              <FileDown className="h-3.5 w-3.5" /> Descargar PDF
            </Button>

            <Button
              size="sm"
              variant="secondary"
              disabled={isConvertingToProject || items.length === 0}
              onClick={handleConvertToProject}
              className="h-8 gap-1.5 text-xs font-bold border border-emerald-500/30 bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-600/25"
              title="Convertir esta cotización en un Proyecto Institucional"
            >
              {isConvertingToProject ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Briefcase className="h-3.5 w-3.5" />
              )}
              Pasar a Proyecto
            </Button>

            {/* Herramientas secundarias compactas */}
            <div className="flex items-center gap-1 pl-1 border-l border-border">
              <Button
                variant="ghost"
                size="sm"
                onClick={handleExportExcel}
                disabled={items.length === 0}
                className="h-8 px-2 text-xs gap-1 text-muted-foreground hover:text-foreground"
                title="Exportar oferta y análisis interno a Excel"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" /> Excel
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => window.print()}
                disabled={items.length === 0}
                className="h-8 px-2 text-xs gap-1 text-muted-foreground hover:text-foreground"
                title="Imprimir cotización"
              >
                <Printer className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setIsCompanyProfileOpen(true)}
                className="h-8 px-2 text-xs gap-1 text-muted-foreground hover:text-foreground"
                title="Configurar membrete de empresa (NIT, NRC, dirección, firma) para el PDF"
              >
                <Settings2 className="h-3.5 w-3.5" /> Membrete PDF
              </Button>
            </div>
          </div>
        </div>

        {/* NAVEGACIÓN PRINCIPAL EN PESTAÑAS */}
        <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as any)} className="space-y-4">
          <TabsList className="grid w-full max-w-xl grid-cols-3 print:hidden">
            <TabsTrigger value="builder" className="gap-2 text-xs font-semibold">
              <Calculator className="h-4 w-4" />
              Cotizador {items.length > 0 ? `(${items.length})` : ""}
            </TabsTrigger>
            <TabsTrigger value="catalog" className="gap-2 text-xs font-semibold">
              <Package className="h-4 w-4" />
              Listado de Productos ({catalogProducts.length})
            </TabsTrigger>
            <TabsTrigger value="history" className="gap-2 text-xs font-semibold">
              <FolderOpen className="h-4 w-4" />
              Historial ({savedQuotes.length})
            </TabsTrigger>
          </TabsList>

          {/* ================================================================= */}
          {/* PESTAÑA 1: COTIZADOR GUIADO EN 3 PASOS                            */}
          {/* ================================================================= */}
          <TabsContent value="builder" className="space-y-4 mt-0">
            {/* ENCABEZADO SOLO PARA IMPRESIÓN */}
            <div className="hidden print:block mb-6 border-b-2 border-slate-900 pb-4 text-slate-900">
              <div className="flex justify-between items-start">
                <div>
                  <h1 className="text-2xl font-black uppercase tracking-wide">{companyProfile.companyName}</h1>
                  <p className="text-xs text-slate-600 font-semibold">{companyProfile.division}</p>
                  <p className="text-xs text-slate-600">
                    {[companyProfile.nit && `NIT: ${companyProfile.nit}`, companyProfile.nrc && `NRC: ${companyProfile.nrc}`, companyProfile.address]
                      .filter(Boolean)
                      .join(" • ")}
                  </p>
                </div>
                <div className="text-right">
                  <span className="inline-block px-3 py-1 bg-slate-900 text-white font-bold text-sm rounded">
                    COTIZACIÓN FORMAL
                  </span>
                  <p className="text-sm font-black mt-1.5 font-mono">{quoteNumber}</p>
                  <p className="text-xs text-slate-600">Fecha: {new Date(quoteDate).toLocaleDateString("es-SV")}</p>
                </div>
              </div>
            </div>

            {/* PASO 1: DATOS DEL CLIENTE (COMPACTO Y LIMPIO) */}
            <Card className="shadow-sm print:shadow-none print:border-slate-300">
              <CardHeader className="px-4 py-3 border-b flex flex-col sm:flex-row sm:items-center justify-between gap-2 print:hidden">
                <CardTitle className="text-sm font-bold flex items-center gap-2">
                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground text-[11px] font-black">
                    1
                  </span>
                  Datos del Cliente
                </CardTitle>
                <div className="flex items-center gap-2 flex-wrap">
                  {customers.length > 0 && (
                    <Select onValueChange={(val) => setInstitution(val)}>
                      <SelectTrigger className="h-7 text-xs w-[210px]">
                        <SelectValue placeholder="Elegir cliente guardado..." />
                      </SelectTrigger>
                      <SelectContent>
                        {customers.map((c) => (
                          <SelectItem key={c.id} value={c.name} className="text-xs">
                            {c.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                  <Select value={quoteStatus} onValueChange={(v: any) => setQuoteStatus(v)}>
                    <SelectTrigger className="h-7 text-xs w-[125px]">
                      <SelectValue placeholder="Estado" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Borrador" className="text-xs">Borrador</SelectItem>
                      <SelectItem value="Enviada" className="text-xs">Enviada</SelectItem>
                      <SelectItem value="Aprobada" className="text-xs">Aprobada / OC</SelectItem>
                      <SelectItem value="Rechazada" className="text-xs">Rechazada</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowCommercialConditions((prev) => !prev)}
                    className="h-7 text-xs gap-1 text-muted-foreground hover:text-foreground"
                  >
                    {showCommercialConditions ? (
                      <>
                        <ChevronUp className="h-3.5 w-3.5" /> Ocultar condiciones
                      </>
                    ) : (
                      <>
                        <ChevronDown className="h-3.5 w-3.5" /> Condiciones ({validityDays})
                      </>
                    )}
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="p-4 space-y-3 print:p-3">
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  <div className="space-y-1 md:col-span-2">
                    <Label className="text-xs font-semibold text-foreground">Institución o Cliente</Label>
                    <Input
                      value={institution}
                      onChange={(e) => setInstitution(e.target.value)}
                      placeholder="Escribe el nombre del cliente o institución..."
                      className="h-9 text-xs font-medium print:border-none print:p-0"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-semibold text-muted-foreground">Contacto / Atención</Label>
                    <Input
                      value={contactName}
                      onChange={(e) => setContactName(e.target.value)}
                      placeholder="Nombre de quien recibe (opcional)"
                      className="h-9 text-xs print:border-none print:p-0"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-semibold text-muted-foreground">Referencia / Proceso</Label>
                    <Input
                      value={referenceProcess}
                      onChange={(e) => setReferenceProcess(e.target.value)}
                      placeholder="Ej. LG-015/2026 (opcional)"
                      className="h-9 text-xs font-mono print:border-none print:p-0"
                    />
                  </div>
                </div>

                {/* Condiciones comerciales colapsables para no saturar la pantalla */}
                {showCommercialConditions && (
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-3 border-t border-border/60">
                    <div className="space-y-1">
                      <Label className="text-[11px] text-muted-foreground">Fecha y Validez</Label>
                      <div className="flex gap-1.5">
                        <Input
                          type="date"
                          value={quoteDate}
                          onChange={(e) => setQuoteDate(e.target.value)}
                          className="h-8 text-xs w-[125px] print:hidden"
                        />
                        <Input
                          value={validityDays}
                          onChange={(e) => setValidityDays(e.target.value)}
                          placeholder="30 días"
                          className="h-8 text-xs flex-1"
                        />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px] text-muted-foreground">Tiempo de Entrega</Label>
                      <Input
                        value={deliveryTime}
                        onChange={(e) => setDeliveryTime(e.target.value)}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px] text-muted-foreground">Condiciones de Pago</Label>
                      <Input
                        value={paymentTerms}
                        onChange={(e) => setPaymentTerms(e.target.value)}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px] text-muted-foreground">Observaciones / Garantía (PDF)</Label>
                      <Input
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* PASO 2: BUSCAR Y AGREGAR PRODUCTOS + TABLA CLARA */}
            <Card className="shadow-sm overflow-hidden print:border-none print:shadow-none">
              <CardHeader className="p-4 pb-3 border-b space-y-3 print:hidden">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                  <CardTitle className="text-sm font-bold flex items-center gap-2">
                    <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground text-[11px] font-black">
                      2
                    </span>
                    Productos de la Cotización
                  </CardTitle>

                  <div className="flex items-center gap-2 flex-wrap">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={isImportingAI}
                      onClick={() => aiFileInputRef.current?.click()}
                      className="h-8 text-xs gap-1.5 border-primary/30 text-primary hover:bg-primary/10"
                      title="Subir solicitud en Word o PDF para llenar los renglones con IA"
                    >
                      {isImportingAI ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                      Subir Word / PDF (IA)
                    </Button>

                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => excelFileInputRef.current?.click()}
                      className="h-8 text-xs gap-1"
                      title="Cargar productos desde un archivo Excel"
                    >
                      <Upload className="h-3.5 w-3.5" /> Excel
                    </Button>

                    <Button
                      variant="outline"
                      size="sm"
                      onClick={addBlankItem}
                      className="h-8 text-xs font-semibold gap-1"
                    >
                      <Plus className="h-3.5 w-3.5" /> Producto manual
                    </Button>
                  </div>
                </div>

                {/* Buscador protagonista del catálogo (2,491+ productos reales) */}
                <div className="relative">
                  <Search className="absolute left-3.5 top-3 h-4 w-4 text-primary" />
                  <Input
                    value={quickAddQuery}
                    onFocus={() => setIsQuickAddFocused(true)}
                    onBlur={() => setTimeout(() => setIsQuickAddFocused(false), 180)}
                    onChange={(e) => setQuickAddQuery(e.target.value)}
                    placeholder={`Buscar producto por código, marca o nombre en tu catálogo (${catalogProducts.length} productos) y clic para agregar...`}
                    className="pl-10 h-10 text-xs bg-background border-primary/30 focus-visible:ring-primary"
                  />
                  {isQuickAddFocused && (
                    <div className="absolute z-30 left-0 right-0 mt-1 rounded-xl border bg-popover text-popover-foreground shadow-xl overflow-hidden">
                      <div className="px-3 py-1.5 bg-muted/50 border-b flex items-center justify-between text-[10px] font-bold uppercase text-muted-foreground">
                        <span>
                          {quickAddQuery.trim()
                            ? `Coincidencias (${filteredQuickAdd.length})`
                            : `Sugerencias del Catálogo (${catalogProducts.length} disponibles)`}
                        </span>
                        <button
                          type="button"
                          onMouseDown={() => openCreateCatalogModal()}
                          className="text-primary hover:underline flex items-center gap-1"
                        >
                          <Plus className="h-3 w-3" /> Crear producto nuevo
                        </button>
                      </div>
                      <div className="max-h-[280px] overflow-y-auto divide-y">
                        {filteredQuickAdd.length === 0 ? (
                          <div className="p-4 text-center text-xs text-muted-foreground">
                            No encontramos ese producto. Puedes agregarlo manualmente con <strong>+ Producto manual</strong>.
                          </div>
                        ) : (
                          filteredQuickAdd.map((prod, idx) => {
                            const pubMargin =
                              prod.precioPublico > 0 && prod.costoLista > 0
                                ? (1 - prod.costoLista / prod.precioPublico) * 100
                                : null
                            const tight =
                              prod.isTightMargin || (pubMargin !== null && pubMargin < tightMarginThresholdPct)
                            return (
                              <button
                                key={`${prod.code}-${idx}`}
                                type="button"
                                onMouseDown={() => addCatalogProductToQuote(prod)}
                                className="w-full text-left px-3 py-2.5 hover:bg-accent/70 transition-colors flex items-center justify-between gap-3"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <Badge variant="outline" className="text-[10px] font-mono py-0">
                                      {prod.code}
                                    </Badge>
                                    <span className="text-xs font-semibold text-foreground">
                                      {prod.description}
                                    </span>
                                    {tight && (
                                      <Badge
                                        variant="outline"
                                        className="text-[9px] py-0 border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                                      >
                                        Margen Ajustado
                                      </Badge>
                                    )}
                                  </div>
                                  <p className="text-[10px] text-muted-foreground mt-0.5">
                                    {prod.unit} • {prod.sourceLabel}
                                    {pubMargin !== null ? ` • Margen público: ${pubMargin.toFixed(1)}%` : ""}
                                  </p>
                                </div>
                                <div className="text-right font-mono shrink-0">
                                  <div className="text-xs font-bold text-foreground">
                                    PAD: ${prod.costoLista.toFixed(2)}
                                  </div>
                                  {prod.precioPublico > 0 && (
                                    <div className="text-[10px] text-muted-foreground">
                                      Público: ${prod.precioPublico.toFixed(2)}
                                    </div>
                                  )}
                                </div>
                              </button>
                            )
                          })
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Barra compacta de Reglas de Margen (colapsada por defecto para no abrumar) */}
                <div className="rounded-lg border bg-muted/25 px-3 py-2 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
                      <SlidersHorizontal className="h-3.5 w-3.5 text-primary shrink-0" />
                      <span>
                        Regla automática:{" "}
                        <strong className="text-foreground">Normal {autoNormalMarginPct}%</strong> •{" "}
                        <strong className="text-foreground">Especial (-{factoryDiscountPct}% / {autoSpecialMarginPct}%)</strong>
                        {protectTightMargin && (
                          <>
                            {" "}
                            •{" "}
                            <span className="text-amber-600 dark:text-amber-400 font-semibold">
                              Protegidos si margen &lt; {tightMarginThresholdPct}%
                            </span>
                          </>
                        )}
                      </span>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowMarginRulesPanel((prev) => !prev)}
                      className="h-6 px-2 text-[11px] gap-1 text-primary hover:bg-primary/10 font-semibold"
                    >
                      {showMarginRulesPanel ? (
                        <>
                          <ChevronUp className="h-3.5 w-3.5" /> Ocultar reglas
                        </>
                      ) : (
                        <>
                          <ChevronDown className="h-3.5 w-3.5" /> Ajustar reglas
                        </>
                      )}
                    </Button>
                  </div>

                  {showMarginRulesPanel && (
                    <div className="pt-2 border-t border-border/60 space-y-2.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                        <div className="flex items-center justify-between gap-2 p-2 rounded-md border bg-card">
                          <span className="text-[11px] font-medium">Ganancia Normal</span>
                          <div className="flex items-center gap-1">
                            <Input
                              type="number"
                              step="0.5"
                              min="0"
                              max="80"
                              value={autoNormalMarginPct}
                              onChange={(e) => setAutoNormalMarginPct(clampMargin(Number(e.target.value)))}
                              className="h-7 w-14 text-xs text-right font-mono font-bold"
                            />
                            <span className="text-xs font-bold">%</span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 p-2 rounded-md border bg-card">
                          <span className="text-[11px] font-medium">Desc. Fábrica (Esp.)</span>
                          <div className="flex items-center gap-1">
                            <Input
                              type="number"
                              step="0.5"
                              min="0"
                              max="80"
                              value={factoryDiscountPct}
                              onChange={(e) => setFactoryDiscountPct(Math.max(0, Math.min(90, Number(e.target.value) || 0)))}
                              className="h-7 w-14 text-xs text-right font-mono font-bold text-emerald-600 dark:text-emerald-400"
                            />
                            <span className="text-xs font-bold">%</span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 p-2 rounded-md border bg-card">
                          <span className="text-[11px] font-medium">Ganancia Especial</span>
                          <div className="flex items-center gap-1">
                            <Input
                              type="number"
                              step="0.5"
                              min="0"
                              max="80"
                              value={autoSpecialMarginPct}
                              onChange={(e) => setAutoSpecialMarginPct(clampMargin(Number(e.target.value)))}
                              className="h-7 w-14 text-xs text-right font-mono font-bold text-primary"
                            />
                            <span className="text-xs font-bold">%</span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 p-2 rounded-md border bg-amber-500/10 border-amber-500/30">
                          <div className="flex items-center gap-1.5">
                            <Switch
                              checked={protectTightMargin}
                              onCheckedChange={setProtectTightMargin}
                              className="scale-75"
                            />
                            <span className="text-[11px] font-semibold">Proteger &lt;</span>
                          </div>
                          <div className="flex items-center gap-1">
                            <Input
                              type="number"
                              min="1"
                              max="60"
                              value={tightMarginThresholdPct}
                              onChange={(e) => setTightMarginThresholdPct(Number(e.target.value) || 0)}
                              className="h-7 w-14 text-xs text-right font-mono font-bold bg-background"
                            />
                            <span className="text-xs font-bold text-amber-600 dark:text-amber-400">%</span>
                          </div>
                        </div>
                      </div>

                      {items.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <span className="text-[10px] text-muted-foreground font-semibold uppercase">Aplicar a todos:</span>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => toggleAllSpecialQuote(true)}
                            className="h-7 text-[11px] border-emerald-500/30 text-emerald-600 dark:text-emerald-400"
                          >
                            Activar Esp. (-{factoryDiscountPct}%)
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => toggleAllSpecialQuote(false)}
                            className="h-7 text-[11px]"
                          >
                            Poner en Normal
                          </Button>
                          <Select onValueChange={(v) => applyMarginPctToEligible(Number(v))}>
                            <SelectTrigger className="h-7 text-[11px] w-[165px]">
                              <SelectValue placeholder="Fijar % manual a todos..." />
                            </SelectTrigger>
                            <SelectContent>
                              {[10, 12, 15, 18, 20, 21, 25, 30].map((pct) => (
                                <SelectItem key={pct} value={String(pct)} className="text-xs font-mono">
                                  {pct}% ganancia manual
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={resetAllToAuto}
                            className="h-7 text-[11px] text-muted-foreground gap-1"
                          >
                            <RefreshCw className="h-3 w-3" /> Volver todo a Auto
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </CardHeader>

              <CardContent className="p-0">
                {calculatedItems.length === 0 ? (
                  <div className="py-14 px-6 text-center space-y-3 print:hidden">
                    <div className="h-12 w-12 rounded-2xl bg-primary/10 text-primary mx-auto flex items-center justify-center">
                      <Package className="h-6 w-6" />
                    </div>
                    <div className="space-y-1 max-w-md mx-auto">
                      <p className="text-sm font-bold text-foreground">
                        Cotización lista para comenzar
                      </p>
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        Usa el buscador de arriba para elegir productos de tu catálogo ({catalogProducts.length} disponibles),
                        sube un pliego en <strong>Word / PDF</strong> o agrega un producto manual.
                      </p>
                    </div>
                    <div className="flex items-center justify-center gap-2 pt-1 flex-wrap">
                      <Button size="sm" onClick={() => setActiveTab("catalog")} className="h-8 text-xs font-bold gap-1.5">
                        <Package className="h-3.5 w-3.5" /> Explorar Listado de Productos
                      </Button>
                      <Button size="sm" variant="outline" onClick={addBlankItem} className="h-8 text-xs gap-1.5">
                        <Plus className="h-3.5 w-3.5" /> Agregar producto manual
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <Table className="text-xs">
                      <TableHeader className="bg-muted/60 text-[10px] uppercase tracking-wider">
                        <TableRow>
                          <TableHead className="min-w-[290px] font-bold">Producto (Descripción / Código / Unidad)</TableHead>
                          <TableHead className="w-[78px] text-right font-bold">Cant.</TableHead>
                          <TableHead className="w-[140px] text-right font-bold print:hidden">Costo (PAD) / Púb.</TableHead>
                          <TableHead className="w-[95px] text-center font-bold print:hidden">Desc. Fábrica</TableHead>
                          <TableHead className="w-[165px] text-center font-bold print:hidden">% Ganancia</TableHead>
                          <TableHead className="w-[105px] text-right font-bold text-primary print:text-slate-900">
                            Precio Unit.
                          </TableHead>
                          <TableHead className="w-[110px] text-right font-bold text-primary print:text-slate-900">
                            Subtotal
                          </TableHead>
                          <TableHead className="w-[115px] text-right font-bold text-emerald-600 dark:text-emerald-400 print:hidden">
                            Ganancia
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {calculatedItems.map(({ item, calcs }, index) => (
                          <TableRow
                            key={item.id}
                            className={cn(
                              "transition-colors",
                              calcs.isRuleExempt && "bg-amber-500/[0.04] hover:bg-amber-500/[0.08]"
                            )}
                          >
                            {/* 1. PRODUCTO (Descripción amplia + Código y Unidad limpios debajo) */}
                            <TableCell className="p-2 align-top space-y-1.5">
                              <Input
                                value={item.description}
                                onChange={(e) => updateItem(item.id, { description: e.target.value })}
                                placeholder="Nombre o descripción técnica del producto..."
                                className="h-8 text-xs font-semibold print:border-none print:p-0 print:font-bold"
                              />
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <Input
                                  value={item.code || ""}
                                  onChange={(e) => updateItem(item.id, { code: e.target.value })}
                                  placeholder={`R-${index + 1}`}
                                  className="h-6 w-24 text-[10px] font-mono px-1.5 bg-muted/40 print:border-none print:p-0"
                                  title="Código o número de renglón"
                                />
                                <Input
                                  value={item.unit || ""}
                                  onChange={(e) => updateItem(item.id, { unit: e.target.value })}
                                  placeholder="Unidad"
                                  className="h-6 w-28 text-[10px] px-1.5 bg-muted/40 print:border-none print:p-0"
                                  title="Presentación o unidad de medida"
                                />
                                {calcs.isRuleExempt && (
                                  <Badge
                                    variant="outline"
                                    className="text-[9px] py-0 px-1.5 border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300 font-semibold gap-1 print:hidden"
                                    title="Producto con margen ajustado: protegido contra las reglas automáticas"
                                  >
                                    <ShieldAlert className="h-2.5 w-2.5" />
                                    Margen Ajustado
                                  </Badge>
                                )}
                                {calcs.exceedsPublicPrice && (
                                  <Badge
                                    variant="outline"
                                    className="text-[9px] py-0 px-1.5 border-rose-500/50 bg-rose-500/10 text-rose-600 dark:text-rose-400 gap-1 print:hidden"
                                  >
                                    <AlertTriangle className="h-2.5 w-2.5" />
                                    Arriba de P. Público
                                  </Badge>
                                )}
                              </div>
                            </TableCell>

                            {/* 2. CANTIDAD */}
                            <TableCell className="p-2 align-top">
                              <Input
                                type="number"
                                min="1"
                                value={item.quantity || ""}
                                onChange={(e) => updateItem(item.id, { quantity: Math.max(1, Number(e.target.value)) })}
                                className="h-8 text-xs text-right font-mono font-bold print:border-none print:p-0"
                              />
                            </TableCell>

                            {/* 3. COSTO PAD (c/IVA) + PRECIO PÚBLICO Y MARGEN DE REFERENCIA */}
                            <TableCell className="p-2 align-top print:hidden">
                              <div className="relative">
                                <span className="absolute left-2 top-2 text-[10px] text-muted-foreground">$</span>
                                <Input
                                  type="number"
                                  step="0.01"
                                  value={item.costoLista || ""}
                                  onChange={(e) => updateItem(item.id, { costoLista: Number(e.target.value) })}
                                  placeholder="0.00"
                                  className="h-8 pl-5 text-xs text-right font-mono font-semibold"
                                  title="Costo Lista (PAD con IVA)"
                                />
                              </div>
                              <div className="flex items-center justify-between gap-1 mt-1 text-[10px] text-muted-foreground font-mono">
                                <span title="Precio sugerido al público (PSM con IVA)">
                                  Púb:
                                  <input
                                    type="number"
                                    step="0.01"
                                    value={item.precioPublico || ""}
                                    onChange={(e) => updateItem(item.id, { precioPublico: Number(e.target.value) })}
                                    className="w-14 ml-1 bg-transparent border-b border-border/70 text-right text-foreground focus:outline-none focus:border-primary"
                                    placeholder="0.00"
                                  />
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateItem(item.id, { isTightMarginOverride: !item.isTightMarginOverride })
                                  }
                                  className={cn(
                                    "px-1 rounded text-[9px] font-bold",
                                    calcs.isTightMargin
                                      ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                                      : "text-emerald-600 dark:text-emerald-400 hover:bg-muted"
                                  )}
                                  title="Clic para activar o quitar protección de Margen Ajustado en este producto"
                                >
                                  {calcs.margenPublico > 0 ? `${calcs.margenPublico.toFixed(0)}%` : "Normal"}
                                </button>
                              </div>
                            </TableCell>

                            {/* 4. DESCUENTO FÁBRICA */}
                            <TableCell className="p-2 align-top text-center print:hidden">
                              <div className="flex flex-col items-center gap-1 pt-0.5">
                                <Switch
                                  checked={item.isSpecialQuote}
                                  disabled={calcs.isRuleExempt && item.pricingMode === "auto"}
                                  onCheckedChange={(checked) => updateItem(item.id, { isSpecialQuote: checked })}
                                  className="scale-90"
                                />
                                <span
                                  className={cn(
                                    "text-[10px] font-semibold",
                                    calcs.appliesSpecialDiscount
                                      ? "text-emerald-600 dark:text-emerald-400"
                                      : "text-muted-foreground"
                                  )}
                                >
                                  {calcs.isRuleExempt && item.pricingMode === "auto"
                                    ? "Exento"
                                    : item.isSpecialQuote
                                    ? `-${factoryDiscountPct}%`
                                    : "No"}
                                </span>
                              </div>
                            </TableCell>

                            {/* 5. % GANANCIA (AUTO O MANUAL) */}
                            <TableCell className="p-2 align-top print:hidden">
                              <div className="flex items-center gap-1">
                                <Button
                                  type="button"
                                  variant={item.pricingMode === "manual" ? "default" : "outline"}
                                  size="sm"
                                  onClick={() => {
                                    const nextMode = item.pricingMode === "auto" ? "manual" : "auto"
                                    updateItem(item.id, {
                                      pricingMode: nextMode,
                                      manualMarginPct:
                                        nextMode === "manual"
                                          ? Number(calcs.effectiveMarginPct.toFixed(1))
                                          : item.isSpecialQuote
                                          ? autoSpecialMarginPct
                                          : autoNormalMarginPct,
                                    })
                                  }}
                                  className={cn(
                                    "h-8 px-2 text-[10px] font-bold shrink-0 gap-1",
                                    item.pricingMode === "manual"
                                      ? "bg-amber-600 hover:bg-amber-700 text-white"
                                      : "border-primary/30 text-primary hover:bg-primary/10"
                                  )}
                                  title={
                                    item.pricingMode === "auto"
                                      ? `Automático (÷ ${calcs.effectiveDivisor.toFixed(2)}). Clic para editar manual.`
                                      : `Manual (÷ ${calcs.effectiveDivisor.toFixed(2)}). Clic para volver a Automático.`
                                  }
                                >
                                  {item.pricingMode === "auto" ? (
                                    <>
                                      <Wand2 className="h-3 w-3" /> Auto
                                    </>
                                  ) : (
                                    "Manual"
                                  )}
                                </Button>

                                <div className="relative flex-1 min-w-[66px]">
                                  <Input
                                    type="number"
                                    step="0.5"
                                    min="0"
                                    max="95"
                                    value={
                                      item.pricingMode === "manual"
                                        ? item.manualMarginPct
                                        : Number(calcs.effectiveMarginPct.toFixed(1))
                                    }
                                    onChange={(e) => {
                                      const val = clampMargin(Number(e.target.value))
                                      updateItem(item.id, {
                                        pricingMode: "manual",
                                        manualMarginPct: val,
                                      })
                                    }}
                                    className={cn(
                                      "h-8 pr-5 text-xs text-right font-mono font-bold",
                                      item.pricingMode === "manual" && "border-amber-500/60 bg-amber-500/5"
                                    )}
                                    title={`Escribe el porcentaje de ganancia deseado (divisor equivalente: ÷ ${calcs.effectiveDivisor.toFixed(3)})`}
                                  />
                                  <span className="absolute right-2 top-2 text-[10px] font-bold text-muted-foreground">%</span>
                                </div>
                              </div>
                            </TableCell>

                            {/* 6. PRECIO UNITARIO FINAL */}
                            <TableCell className="p-2 align-top text-right font-mono font-bold text-sm text-foreground pt-3">
                              ${calcs.precioUnitarioFinal.toFixed(2)}
                            </TableCell>

                            {/* 7. SUBTOTAL */}
                            <TableCell className="p-2 align-top text-right font-mono font-black text-sm text-primary pt-3 print:text-slate-900">
                              ${calcs.subtotal.toFixed(2)}
                            </TableCell>

                            {/* 8. GANANCIA + ACCIONES COMPACTAS */}
                            <TableCell className="p-2 align-top text-right print:hidden">
                              <div
                                className={cn(
                                  "text-xs font-mono font-bold",
                                  calcs.utilidadItem >= 0
                                    ? "text-emerald-600 dark:text-emerald-400"
                                    : "text-rose-600 dark:text-rose-400"
                                )}
                              >
                                {calcs.utilidadItem >= 0 ? "+" : ""}${calcs.utilidadItem.toFixed(2)}
                              </div>
                              <div className="flex items-center justify-end gap-0.5 mt-1">
                                {!item.catalogProductId && (
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-6 w-6 text-muted-foreground hover:text-primary"
                                    onClick={() => handleSaveRowToCatalog(item)}
                                    title="Guardar en el Listado de Productos"
                                  >
                                    <BookmarkPlus className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-6 w-6 text-muted-foreground hover:text-blue-600"
                                  onClick={() => duplicateItem(item)}
                                  title="Duplicar línea"
                                >
                                  <Copy className="h-3 w-3" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-6 w-6 text-muted-foreground hover:text-destructive"
                                  onClick={() => removeItem(item.id)}
                                  title="Quitar producto"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}

                {/* PASO 3: RESUMEN FINAL Y RENTABILIDAD (SOLO DATOS REALES) */}
                {calculatedItems.length > 0 && (
                  <div className="border-t bg-muted/20 p-4 space-y-3 print:hidden">
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      {/* Izquierda: Retención 1% + Rentabilidad interna */}
                      <div className="space-y-2">
                        <label className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
                          <Switch
                            checked={applyRetention1Pct}
                            onCheckedChange={setApplyRetention1Pct}
                            className="scale-90"
                          />
                          <span>Cliente Gran Contribuyente (aplicar Retención 1% IVA)</span>
                        </label>
                        <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
                          <span className="px-2.5 py-1 rounded-md border bg-card text-muted-foreground">
                            Costo real: <strong className="text-foreground">${totals.costoTotal.toFixed(2)}</strong>
                          </span>
                          <span className="px-2.5 py-1 rounded-md border bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300">
                            Ganancia bruta: <strong>+${totals.utilidadBruta.toFixed(2)}</strong> ({totals.margenRealPct.toFixed(1)}%)
                          </span>
                        </div>
                      </div>

                      {/* Derecha: Totales fiscales El Salvador */}
                      <div className="w-full lg:w-[320px] rounded-xl border bg-card p-3 space-y-1.5 text-xs font-mono">
                        <div className="flex justify-between text-muted-foreground">
                          <span>Subtotal (sin IVA):</span>
                          <span className="text-foreground font-semibold">${totals.subtotalSinIva.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between text-muted-foreground">
                          <span>IVA (13% El Salvador):</span>
                          <span className="text-foreground font-semibold">${totals.iva13.toFixed(2)}</span>
                        </div>
                        {applyRetention1Pct && (
                          <div className="flex justify-between text-amber-600 dark:text-amber-400">
                            <span>(-) Retención 1%:</span>
                            <span className="font-semibold">-${totals.retencion1.toFixed(2)}</span>
                          </div>
                        )}
                        <div className="flex justify-between items-baseline text-base font-black text-primary border-t pt-2 mt-1">
                          <span>TOTAL OFERTA:</span>
                          <span>
                            ${totals.totalCotizado.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="text-[11px] font-semibold text-primary bg-primary/5 border border-primary/15 rounded-lg px-3 py-1.5 flex items-center justify-between gap-2">
                      <span className="truncate">{numberToSpanishDollars(totals.totalCotizado)}</span>
                      <span className="text-[10px] text-muted-foreground shrink-0">Texto oficial en PDF</span>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* RESUMEN IMPRESIÓN NATIVA */}
            <div className="hidden print:block mt-6 pt-4 border-t-2 border-slate-900 text-slate-900">
              <p className="text-xs font-bold mb-3 bg-slate-100 p-2 rounded border border-slate-300">
                {numberToSpanishDollars(totals.totalCotizado)}
              </p>
              <div className="flex justify-between items-start gap-8">
                <div className="w-1/2 space-y-1 text-xs text-slate-700">
                  <p className="font-bold text-slate-900">Condiciones Comerciales:</p>
                  <ul className="list-disc pl-4 space-y-0.5">
                    <li>Validez de la oferta: {validityDays}.</li>
                    <li>Tiempo de entrega: {deliveryTime}.</li>
                    <li>Condiciones de pago: {paymentTerms}.</li>
                    {notes && <li>{notes}</li>}
                  </ul>
                </div>
                <div className="w-1/3 bg-slate-50 p-3 border border-slate-300 rounded font-mono space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span>Subtotal (s/IVA):</span>
                    <span>${totals.subtotalSinIva.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>IVA (13%):</span>
                    <span>${totals.iva13.toFixed(2)}</span>
                  </div>
                  {applyRetention1Pct && (
                    <div className="flex justify-between">
                      <span>(-) Retención 1%:</span>
                      <span>-${totals.retencion1.toFixed(2)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-base font-black border-t border-slate-400 pt-1.5">
                    <span>TOTAL:</span>
                    <span>${totals.totalCotizado.toFixed(2)}</span>
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-12 mt-16 text-center text-xs">
                <div className="border-t border-slate-800 pt-2">
                  <p className="font-bold">{companyProfile.executiveName}</p>
                  <p className="text-[10px] text-slate-600">
                    {companyProfile.executiveRole} • {companyProfile.companyName}
                  </p>
                </div>
                <div className="border-t border-slate-800 pt-2">
                  <p className="font-bold">Aceptación del Cliente / Institución</p>
                  <p className="text-[10px] text-slate-600">Nombre, Cargo, Fecha y Sello</p>
                </div>
              </div>
            </div>
          </TabsContent>

          {/* ================================================================= */}
          {/* PESTAÑA 2: LISTADO DE PRODUCTOS (CATÁLOGO PERMANENTE FIRESTORE)   */}
          {/* ================================================================= */}
          <TabsContent value="catalog" className="space-y-4 mt-0 print:hidden">
            <Card className="shadow-sm">
              <CardHeader className="p-4 pb-3 border-b flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-base font-bold flex items-center gap-2">
                    <Package className="h-5 w-5 text-primary" />
                    Listado de Productos para Cotizaciones ({catalogProducts.length})
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Administra tu lista oficial de productos con Costo Lista, Precio Público y regla de{" "}
                    <strong>Margen Ajustado</strong>. Se sincroniza automáticamente en la nube.
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <Button
                    variant="default"
                    size="sm"
                    disabled={isSyncingCatalog}
                    onClick={() => catalogExcelInputRef.current?.click()}
                    className="h-8 text-xs font-bold gap-1.5"
                    title="Sube directamente tu archivo oficial 'Lista de Precios (...).xls / .xlsx' con todas sus hojas"
                  >
                    {isSyncingCatalog ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                    {isSyncingCatalog ? "Cargando Excel..." : "Subir Lista de Precios (.xls / .xlsx)"}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleDownloadCatalogTemplate}
                    className="h-8 text-xs gap-1.5"
                  >
                    <FileDown className="h-3.5 w-3.5" />
                    {catalogProducts.length > 0 ? "Exportar Excel" : "Plantilla Excel"}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={isSyncingCatalog}
                    onClick={handleImportFromSystemToCatalog}
                    className="h-8 text-xs gap-1.5"
                    title="Traer productos existentes del Inventario Global y Proyectos al Catálogo"
                  >
                    <RefreshCw className="h-3.5 w-3.5" /> Traer de Inventario / OCs
                  </Button>
                  <Button size="sm" variant="outline" onClick={openCreateCatalogModal} className="h-8 text-xs font-bold gap-1.5">
                    <Plus className="h-3.5 w-3.5" /> Nuevo Producto
                  </Button>
                  {catalogProducts.length > 0 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={isSyncingCatalog}
                      onClick={handleClearCatalog}
                      className="h-8 text-xs text-muted-foreground hover:text-destructive gap-1"
                      title="Vaciar el catálogo para cargar una lista nueva desde cero"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Vaciar
                    </Button>
                  )}
                </div>
              </CardHeader>

              <CardContent className="p-4 space-y-4">
                {/* Filtros del Listado */}
                <div className="flex flex-col lg:flex-row gap-2.5 items-stretch lg:items-center justify-between">
                  <div className="relative flex-1 max-w-md">
                    <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                    <Input
                      value={catalogSearch}
                      onChange={(e) => setCatalogSearch(e.target.value)}
                      placeholder="Buscar por código (ej. A24W451-5), marca, sub-marca o descripción..."
                      className="pl-9 h-9 text-xs"
                    />
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <Select value={catalogCategoryFilter} onValueChange={setCatalogCategoryFilter}>
                      <SelectTrigger className="h-9 text-xs w-[185px]">
                        <SelectValue placeholder="Todas las líneas" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all" className="text-xs">Todas las líneas ({catalogProducts.length})</SelectItem>
                        {(availableCatalogCategories.length > 0 ? availableCatalogCategories : CATEGORIAS_COMUNES).map((cat) => (
                          <SelectItem key={cat} value={cat} className="text-xs">
                            {cat}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    {availableCatalogBrands.length > 0 && (
                      <Select value={catalogBrandFilter} onValueChange={setCatalogBrandFilter}>
                        <SelectTrigger className="h-9 text-xs w-[170px]">
                          <SelectValue placeholder="Todas las marcas" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all" className="text-xs">Todas las marcas</SelectItem>
                          {availableCatalogBrands.map((b) => (
                            <SelectItem key={b} value={b} className="text-xs">
                              {b}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}

                    <label className="flex items-center gap-2 px-3 h-9 rounded-md border bg-muted/30 text-xs cursor-pointer select-none">
                      <Switch
                        checked={catalogOnlyTightFilter}
                        onCheckedChange={setCatalogOnlyTightFilter}
                        className="scale-90"
                      />
                      <span className="font-medium">Solo Margen Ajustado</span>
                    </label>
                  </div>
                </div>

                {/* Tabla del Catálogo (misma estructura oficial: Marca / Sub-Marca / Códigos / LN-PE / Descripción / PAD / PSM) */}
                <div className="rounded-lg border overflow-x-auto">
                  <Table className="text-xs">
                    <TableHeader className="bg-muted/60 text-[10px] uppercase">
                      <TableRow>
                        <TableHead className="w-[140px]">Marca / Sub-Marca</TableHead>
                        <TableHead className="w-[115px]">Código</TableHead>
                        <TableHead className="w-[58px] text-center">LN/PE</TableHead>
                        <TableHead className="min-w-[230px]">Descripción del Producto</TableHead>
                        <TableHead className="w-[125px]">Línea / Pres.</TableHead>
                        <TableHead className="w-[88px] text-right">PAD s/IVA</TableHead>
                        <TableHead className="w-[92px] text-right font-bold text-foreground">PAD c/IVA</TableHead>
                        <TableHead className="w-[88px] text-right">PSM s/IVA</TableHead>
                        <TableHead className="w-[92px] text-right font-bold text-foreground">PSM c/IVA</TableHead>
                        <TableHead className="w-[82px] text-center">Margen</TableHead>
                        <TableHead className="w-[120px] text-center">Regla</TableHead>
                        <TableHead className="w-[155px] text-center">Acciones</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {paginatedCatalog.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={12} className="py-12 text-center text-muted-foreground">
                            <Package className="h-10 w-10 mx-auto mb-2 opacity-30" />
                            <p className="font-semibold text-sm text-foreground">
                              {catalogProducts.length === 0
                                ? "Tu Listado de Productos está vacío"
                                : "No se encontraron productos con ese filtro"}
                            </p>
                            <p className="text-xs mt-1">
                              Haz clic en <strong>Subir Lista de Precios (.xls / .xlsx)</strong> para cargar tu Excel oficial con todas sus hojas directamente.
                            </p>
                          </TableCell>
                        </TableRow>
                      ) : (
                        paginatedCatalog.map((prod) => {
                          const padCon = Number(prod.costoLista) || 0
                          const padSin = Number(prod.padSinIva) || (padCon > 0 ? padCon / 1.13 : 0)
                          const psmCon = Number(prod.precioPublico) || 0
                          const psmSin = Number(prod.psmSinIva) || (psmCon > 0 ? psmCon / 1.13 : 0)
                          const pubMargin = psmCon > 0 && padCon > 0 ? (1 - padCon / psmCon) * 100 : null
                          const isTight =
                            Boolean(prod.isTightMargin) ||
                            (pubMargin !== null && pubMargin < tightMarginThresholdPct)

                          return (
                            <TableRow key={prod.id} className={cn(isTight && "bg-amber-500/[0.04]")}>
                              <TableCell className="py-2">
                                <div className="font-semibold text-foreground truncate max-w-[135px]" title={prod.brand || ""}>
                                  {prod.brand || "—"}
                                </div>
                                {prod.subBrand && prod.subBrand !== prod.brand && (
                                  <div className="text-[10px] text-muted-foreground truncate max-w-[135px]" title={prod.subBrand}>
                                    {prod.subBrand}
                                  </div>
                                )}
                              </TableCell>
                              <TableCell className="py-2 font-mono font-bold text-primary whitespace-nowrap">
                                {prod.code || "S/C"}
                              </TableCell>
                              <TableCell className="py-2 text-center">
                                {prod.lineType ? (
                                  <Badge
                                    variant="outline"
                                    className={cn(
                                      "text-[9px] font-mono py-0 px-1.5",
                                      prod.lineType.toUpperCase() === "PE"
                                        ? "border-amber-500/40 text-amber-600 dark:text-amber-400"
                                        : prod.lineType.toUpperCase() === "NUEVO"
                                        ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
                                        : "text-muted-foreground"
                                    )}
                                  >
                                    {prod.lineType}
                                  </Badge>
                                ) : (
                                  <span className="text-muted-foreground">—</span>
                                )}
                              </TableCell>
                              <TableCell className="py-2 font-medium">
                                <div className="text-foreground leading-snug">{prod.description}</div>
                                {prod.notes && (
                                  <div className="text-[10px] text-muted-foreground truncate max-w-[280px]">
                                    {prod.notes}
                                  </div>
                                )}
                              </TableCell>
                              <TableCell className="py-2">
                                <Badge variant="secondary" className="text-[9px] font-normal max-w-[120px] truncate block">
                                  {prod.category || "Otros"}
                                </Badge>
                                <span className="text-[10px] text-muted-foreground">{prod.unit}</span>
                              </TableCell>
                              <TableCell className="py-2 text-right font-mono text-muted-foreground">
                                ${padSin.toFixed(2)}
                              </TableCell>
                              <TableCell className="py-2 text-right font-mono font-bold text-foreground">
                                ${padCon.toFixed(2)}
                              </TableCell>
                              <TableCell className="py-2 text-right font-mono text-muted-foreground">
                                ${psmSin.toFixed(2)}
                              </TableCell>
                              <TableCell className="py-2 text-right font-mono font-bold text-foreground">
                                ${psmCon.toFixed(2)}
                              </TableCell>
                              <TableCell className="py-2 text-center font-mono">
                                {pubMargin !== null ? (
                                  <Badge
                                    variant="outline"
                                    className={cn(
                                      "text-[10px] font-bold",
                                      pubMargin >= 25
                                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                                        : pubMargin >= tightMarginThresholdPct
                                        ? "border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-400"
                                        : "border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                    )}
                                  >
                                    {pubMargin.toFixed(1)}%
                                  </Badge>
                                ) : (
                                  <span className="text-muted-foreground">—</span>
                                )}
                              </TableCell>
                              <TableCell className="py-2 text-center">
                                {isTight ? (
                                  <Badge
                                    variant="outline"
                                    className="text-[9px] border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300 gap-1"
                                  >
                                    <ShieldAlert className="h-3 w-3" />
                                    Ajustado
                                    {prod.manualMarginPct ? ` (${prod.manualMarginPct}%)` : ""}
                                  </Badge>
                                ) : prod.manualMarginPct ? (
                                  <Badge variant="outline" className="text-[9px] font-mono">
                                    Manual {prod.manualMarginPct}%
                                  </Badge>
                                ) : (
                                  <Badge variant="secondary" className="text-[9px]">
                                    Auto
                                  </Badge>
                                )}
                              </TableCell>
                              <TableCell className="py-2 text-center">
                                <div className="flex items-center justify-center gap-1">
                                  <Button
                                    size="sm"
                                    variant="default"
                                    className="h-7 text-[10px] font-bold gap-1 px-2"
                                    onClick={() => {
                                      addCatalogProductToQuote(prod)
                                      setActiveTab("builder")
                                    }}
                                  >
                                    <Plus className="h-3 w-3" /> Cotizar
                                  </Button>
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="h-7 w-7 text-muted-foreground hover:text-primary"
                                    onClick={() => openEditCatalogModal(prod)}
                                    title="Editar producto"
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </Button>
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="h-7 w-7 text-muted-foreground hover:text-destructive"
                                    onClick={() => handleDeleteCatalogProd(prod)}
                                    title="Eliminar producto"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </Button>
                                </div>
                              </TableCell>
                            </TableRow>
                          )
                        })
                      )}
                    </TableBody>
                  </Table>
                </div>

                {/* Paginación instantánea (mantiene la interfaz rapidísima incluso con +2,000 productos) */}
                {filteredCatalog.length > CATALOG_PAGE_SIZE && (
                  <div className="flex items-center justify-between text-xs text-muted-foreground pt-1">
                    <span>
                      Mostrando{" "}
                      <strong className="text-foreground font-mono">
                        {(safeCatalogPage - 1) * CATALOG_PAGE_SIZE + 1}–
                        {Math.min(safeCatalogPage * CATALOG_PAGE_SIZE, filteredCatalog.length)}
                      </strong>{" "}
                      de <strong className="text-foreground font-mono">{filteredCatalog.length}</strong> productos
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs"
                        disabled={safeCatalogPage <= 1}
                        onClick={() => setCatalogPage((p) => Math.max(1, p - 1))}
                      >
                        Anterior
                      </Button>
                      <span className="font-mono text-xs">
                        Pág. {safeCatalogPage} / {catalogTotalPages}
                      </span>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs"
                        disabled={safeCatalogPage >= catalogTotalPages}
                        onClick={() => setCatalogPage((p) => Math.min(catalogTotalPages, p + 1))}
                      >
                        Siguiente
                      </Button>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* ================================================================= */}
          {/* PESTAÑA 3: HISTORIAL DE COTIZACIONES                              */}
          {/* ================================================================= */}
          <TabsContent value="history" className="space-y-4 mt-0 print:hidden">
            <Card className="shadow-sm">
              <CardHeader className="p-4 pb-3 border-b flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-base font-bold flex items-center gap-2">
                    <FolderOpen className="h-5 w-5 text-primary" />
                    Historial de Cotizaciones Guardadas ({savedQuotes.length})
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Reabre, duplica o descarga el PDF formal de cualquier cotización anterior.
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <div className="relative w-[240px]">
                    <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      value={historySearch}
                      onChange={(e) => setHistorySearch(e.target.value)}
                      placeholder="Buscar cotización o cliente..."
                      className="pl-8 h-8 text-xs"
                    />
                  </div>
                  <Select value={historyStatusFilter} onValueChange={setHistoryStatusFilter}>
                    <SelectTrigger className="h-8 text-xs w-[130px]">
                      <SelectValue placeholder="Estado" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all" className="text-xs">Todos</SelectItem>
                      <SelectItem value="Borrador" className="text-xs">Borrador</SelectItem>
                      <SelectItem value="Enviada" className="text-xs">Enviada</SelectItem>
                      <SelectItem value="Aprobada" className="text-xs">Aprobada</SelectItem>
                      <SelectItem value="Rechazada" className="text-xs">Rechazada</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </CardHeader>

              <CardContent className="p-4">
                {filteredHistory.length === 0 ? (
                  <div className="py-12 text-center text-muted-foreground space-y-2">
                    <FolderOpen className="h-10 w-10 mx-auto opacity-30" />
                    <p className="text-sm font-semibold text-foreground">No hay cotizaciones guardadas</p>
                    <p className="text-xs">Usa el botón &quot;Guardar&quot; en el cotizador para almacenar tus ofertas aquí.</p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {filteredHistory.map((sq) => (
                      <div
                        key={sq.quoteNumber}
                        className="p-3.5 rounded-xl border bg-card hover:border-primary/40 transition-all flex flex-col md:flex-row md:items-center justify-between gap-3"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono font-bold text-xs text-primary">{sq.quoteNumber}</span>
                            <Badge
                              variant={
                                sq.status === "Aprobada"
                                  ? "default"
                                  : sq.status === "Rechazada"
                                  ? "destructive"
                                  : "secondary"
                              }
                              className="text-[10px] py-0"
                            >
                              {sq.status}
                            </Badge>
                            {sq.referenceProcess && (
                              <Badge variant="outline" className="text-[10px] font-mono py-0">
                                {sq.referenceProcess}
                              </Badge>
                            )}
                            <span className="text-[11px] text-muted-foreground">
                              • {new Date(sq.savedAt).toLocaleDateString("es-SV")}
                            </span>
                          </div>
                          <p className="font-bold text-sm text-foreground truncate">{sq.institution}</p>
                          <div className="flex items-center gap-3 text-xs text-muted-foreground font-mono flex-wrap">
                            <span>{sq.items?.length || 0} renglones</span>
                            <span>
                              Total: <strong className="text-foreground">${(sq.totals?.totalCotizado || 0).toFixed(2)}</strong>
                            </span>
                            <span>
                              Utilidad:{" "}
                              <strong className="text-emerald-600 dark:text-emerald-400">
                                +${(sq.totals?.utilidadBruta || 0).toFixed(2)}
                              </strong>
                            </span>
                            <span>
                              Margen: <strong>{(sq.totals?.margenRealPct || 0).toFixed(1)}%</strong>
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                          <Button
                            size="sm"
                            onClick={() => handleLoadSavedQuote(sq)}
                            className="h-8 text-xs font-bold gap-1"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" /> Abrir
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleDownloadPDF(sq)}
                            className="h-8 text-xs gap-1"
                          >
                            <FileDown className="h-3.5 w-3.5" /> PDF
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleDuplicateSavedQuote(sq)}
                            className="h-8 text-xs gap-1"
                          >
                            <Copy className="h-3.5 w-3.5" /> Duplicar
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => handleDeleteSavedQuote(sq.quoteNumber)}
                            className="h-8 w-8 text-muted-foreground hover:text-destructive"
                            title="Eliminar cotización"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        {/* MODAL: CREAR / EDITAR PRODUCTO EN EL CATÁLOGO */}
        <Dialog open={isProductModalOpen} onOpenChange={setIsProductModalOpen}>
          <DialogContent className="sm:max-w-[560px]">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Package className="h-5 w-5 text-primary" />
                {editingCatalogProduct ? "Editar Producto del Catálogo" : "Nuevo Producto en el Listado"}
              </DialogTitle>
              <DialogDescription className="text-xs">
                Configura su Costo Lista, Precio Público y si tiene Margen Ajustado para protegerlo automáticamente al cotizar.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-2">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Marca</Label>
                  <Input
                    value={productForm.brand}
                    onChange={(e) => setProductForm({ ...productForm, brand: e.target.value })}
                    placeholder="Ej. Loxon"
                    className="h-9 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Sub-Marca</Label>
                  <Input
                    value={productForm.subBrand}
                    onChange={(e) => setProductForm({ ...productForm, subBrand: e.target.value })}
                    placeholder="Ej. Loxon Xp"
                    className="h-9 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">LN / PE / NUEVO</Label>
                  <Select
                    value={productForm.lineType || "LN"}
                    onValueChange={(v) => setProductForm({ ...productForm, lineType: v })}
                  >
                    <SelectTrigger className="h-9 text-xs font-mono">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="LN" className="text-xs font-mono">LN (Línea Normal)</SelectItem>
                      <SelectItem value="PE" className="text-xs font-mono">PE (Pedido Especial)</SelectItem>
                      <SelectItem value="NUEVO" className="text-xs font-mono">NUEVO</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Código (CODIGOS)</Label>
                  <Input
                    value={productForm.code}
                    onChange={(e) => setProductForm({ ...productForm, code: e.target.value })}
                    placeholder="Ej. A24W451-5"
                    className="h-9 text-xs font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Línea (Hoja)</Label>
                  <Input
                    value={productForm.category}
                    onChange={(e) => setProductForm({ ...productForm, category: e.target.value })}
                    placeholder="Linea Arquitectonica"
                    className="h-9 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Presentación / Unidad</Label>
                  <Select value={productForm.unit} onValueChange={(v) => setProductForm({ ...productForm, unit: v })}>
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {UNIDADES_COMUNES.map((u) => (
                        <SelectItem key={u} value={u} className="text-xs">
                          {u}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Descripción del Producto *</Label>
                <Input
                  value={productForm.description}
                  onChange={(e) => setProductForm({ ...productForm, description: e.target.value })}
                  placeholder="Ej. LOXON XP MATE BASE EXTRA WHITE"
                  className="h-9 text-xs"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="space-y-1">
                  <Label className="text-[11px]">PAD sin IVA ($)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    value={productForm.padSinIva || ""}
                    onChange={(e) => {
                      const sin = Number(e.target.value)
                      setProductForm({
                        ...productForm,
                        padSinIva: sin,
                        costoLista: Number((sin * 1.13).toFixed(2)),
                      })
                    }}
                    placeholder="0.00"
                    className="h-9 text-xs font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] font-bold">PAD con IVA ($)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    value={productForm.costoLista || ""}
                    onChange={(e) => {
                      const con = Number(e.target.value)
                      setProductForm({
                        ...productForm,
                        costoLista: con,
                        padSinIva: Number((con / 1.13).toFixed(2)),
                      })
                    }}
                    placeholder="0.00"
                    className="h-9 text-xs font-mono font-bold"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px]">PSM sin IVA ($)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    value={productForm.psmSinIva || ""}
                    onChange={(e) => {
                      const sin = Number(e.target.value)
                      setProductForm({
                        ...productForm,
                        psmSinIva: sin,
                        precioPublico: Number((sin * 1.13).toFixed(2)),
                      })
                    }}
                    placeholder="0.00"
                    className="h-9 text-xs font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] font-bold">PSM con IVA ($)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    value={productForm.precioPublico || ""}
                    onChange={(e) => {
                      const con = Number(e.target.value)
                      setProductForm({
                        ...productForm,
                        precioPublico: con,
                        psmSinIva: Number((con / 1.13).toFixed(2)),
                      })
                    }}
                    placeholder="0.00"
                    className="h-9 text-xs font-mono font-bold"
                  />
                </div>
              </div>

              {/* Indicador automático de margen público */}
              {formPubMargin !== null && (
                <div
                  className={cn(
                    "p-2.5 rounded-lg border text-xs flex items-center justify-between",
                    formPubMargin < tightMarginThresholdPct
                      ? "bg-amber-500/10 border-amber-500/40 text-amber-700 dark:text-amber-300"
                      : "bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
                  )}
                >
                  <span className="font-semibold">
                    Margen Público Calculado: <strong className="font-mono">{formPubMargin.toFixed(1)}%</strong>
                  </span>
                  <span className="text-[11px]">
                    {formPubMargin < tightMarginThresholdPct
                      ? `⚠️ Menor al umbral (${tightMarginThresholdPct}%): quedará protegido`
                      : "✅ Margen saludable para reglas automáticas"}
                  </span>
                </div>
              )}

              {/* Protección Margen Ajustado + Margen Manual Sugerido */}
              <div className="p-3 rounded-lg border bg-muted/30 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold text-foreground flex items-center gap-1.5">
                      <ShieldAlert className="h-3.5 w-3.5 text-amber-500" />
                      Producto con Margen Ajustado (Exento de Reglas)
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Si se activa, no se le aplicarán descuentos ni divisores estándar al cotizar.
                    </p>
                  </div>
                  <Switch
                    checked={productForm.isTightMargin}
                    onCheckedChange={(v) => setProductForm({ ...productForm, isTightMargin: v })}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t">
                  <div className="space-y-1">
                    <Label className="text-xs">% Margen Manual Fijo (opcional)</Label>
                    <Input
                      type="number"
                      step="0.5"
                      min="0"
                      max="95"
                      value={productForm.manualMarginPct}
                      onChange={(e) => setProductForm({ ...productForm, manualMarginPct: e.target.value })}
                      placeholder="Vacío = usar Automático"
                      className="h-8 text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Nota Interna (opcional)</Label>
                    <Input
                      value={productForm.notes}
                      onChange={(e) => setProductForm({ ...productForm, notes: e.target.value })}
                      placeholder="Ej. Marca / proveedor / presentación"
                      className="h-8 text-xs"
                    />
                  </div>
                </div>
              </div>
            </div>

            <DialogFooter>
              <Button variant="outline" size="sm" onClick={() => setIsProductModalOpen(false)}>
                Cancelar
              </Button>
              <Button size="sm" disabled={isSavingProduct} onClick={handleSaveCatalogProduct} className="gap-1.5 font-bold">
                {isSavingProduct ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                {editingCatalogProduct ? "Guardar Cambios" : "Añadir al Catálogo"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* MODAL: DATOS DE EMPRESA PARA EL PDF FORMAL */}
        <Dialog open={isCompanyProfileOpen} onOpenChange={setIsCompanyProfileOpen}>
          <DialogContent className="sm:max-w-[540px]">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Settings2 className="h-5 w-5 text-primary" />
                Datos Corporativos para el PDF Formal
              </DialogTitle>
              <DialogDescription className="text-xs">
                Esta información aparecerá en el membrete y en el bloque de firma de cada cotización exportada a PDF.
              </DialogDescription>
            </DialogHeader>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-2">
              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs">Nombre Comercial / Razón Social</Label>
                <Input
                  value={companyProfile.companyName}
                  onChange={(e) => setCompanyProfile({ ...companyProfile, companyName: e.target.value })}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs">División / Subtítulo</Label>
                <Input
                  value={companyProfile.division}
                  onChange={(e) => setCompanyProfile({ ...companyProfile, division: e.target.value })}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">NIT (El Salvador)</Label>
                <Input
                  value={companyProfile.nit}
                  onChange={(e) => setCompanyProfile({ ...companyProfile, nit: e.target.value })}
                  placeholder="0614-XXXXXX-XXX-X"
                  className="h-8 text-xs font-mono"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">NRC</Label>
                <Input
                  value={companyProfile.nrc}
                  onChange={(e) => setCompanyProfile({ ...companyProfile, nrc: e.target.value })}
                  placeholder="XXXXXX-X"
                  className="h-8 text-xs font-mono"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs">Giro / Actividad Económica</Label>
                <Input
                  value={companyProfile.giro}
                  onChange={(e) => setCompanyProfile({ ...companyProfile, giro: e.target.value })}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs">Dirección</Label>
                <Input
                  value={companyProfile.address}
                  onChange={(e) => setCompanyProfile({ ...companyProfile, address: e.target.value })}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Teléfono</Label>
                <Input
                  value={companyProfile.phone}
                  onChange={(e) => setCompanyProfile({ ...companyProfile, phone: e.target.value })}
                  placeholder="2222-0000 / 7000-0000"
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Correo Electrónico</Label>
                <Input
                  value={companyProfile.email}
                  onChange={(e) => setCompanyProfile({ ...companyProfile, email: e.target.value })}
                  placeholder="ventas@pinturastecnicolor.com"
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Nombre del Firmante</Label>
                <Input
                  value={companyProfile.executiveName}
                  onChange={(e) => setCompanyProfile({ ...companyProfile, executiveName: e.target.value })}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Cargo del Firmante</Label>
                <Input
                  value={companyProfile.executiveRole}
                  onChange={(e) => setCompanyProfile({ ...companyProfile, executiveRole: e.target.value })}
                  className="h-8 text-xs"
                />
              </div>
            </div>

            <DialogFooter>
              <Button variant="outline" size="sm" onClick={() => setIsCompanyProfileOpen(false)}>
                Cancelar
              </Button>
              <Button size="sm" onClick={saveCompanyProfile} className="gap-1.5 font-bold">
                <Save className="h-3.5 w-3.5" /> Guardar Membrete
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </AppLayout>
  )
}
