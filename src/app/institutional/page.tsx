
"use client"

import * as React from "react"
import { AppLayout } from "@/components/layout/AppLayout"
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { 
  Dialog, 
  DialogContent, 
  DialogHeader, 
  DialogTitle, 
  DialogTrigger,
  DialogFooter
} from "@/components/ui/dialog"
import { useLedgerStore, type ProjectProduct, type TransactionItem, type Project, type ProjectDocument, type Transaction, type ProjectChatMessage, type ProjectChatAction } from "@/lib/store"
import { aiJsonKeyMapper, type AiJsonKeyMapperOutput, type AiActionResponse } from "@/ai/flows/ai-json-key-mapper"
import { aiTenderParser, aiTenderAuditor, aiInvoiceProjectMatcher, type AiTenderParserOutput, type TenderAuditorOutput } from "@/ai/flows/ai-tender-parser"
import { aiProjectChat } from "@/ai/flows/ai-project-chat"
import { calculateProductMatches, matchSingleItemFast } from "@/lib/tender-utils"
import { Loader2, Plus, Briefcase, Calculator, ReceiptText, Trash2, Upload, XCircle, Package, Pencil, CheckCircle, FileText, CheckCircle2, FileDown, Eye, Download, Maximize2, Sliders, Edit2, GitMerge, Layers, TrendingUp, Info, PlayCircle, Archive, Search, Sparkles, Link2, Bot, FileSearch, Check, AlertCircle, HelpCircle, ChevronDown, ChevronUp, ChevronRight, Boxes, MessageSquare, Send, X, CornerDownLeft, RefreshCw, BookmarkCheck, MessageCircle } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Progress } from "@/components/ui/progress"
import { useFirestore, useStorage } from "@/firebase"
import { ref, uploadString, getDownloadURL } from "firebase/storage"
import { jsPDF } from "jspdf"

// Input aislado para que escribir en el Mini-Chat no re-renderice toda la página institucional (0 lag)
const MiniChatInputForm = React.memo(function MiniChatInputForm({
  onSend,
  disabled,
  externalDraft,
  onClearExternalDraft,
}: {
  onSend: (text: string) => void;
  disabled: boolean;
  externalDraft?: string;
  onClearExternalDraft?: () => void;
}) {
  const [value, setValue] = React.useState('')

  React.useEffect(() => {
    if (externalDraft) {
      setValue(externalDraft)
      onClearExternalDraft?.()
    }
  }, [externalDraft, onClearExternalDraft])

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = value.trim()
    if (!clean || disabled) return
    setValue('')
    onSend(clean)
  }

  return (
    <form onSubmit={submit} className="flex items-center gap-1.5">
      <Input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Ej: 'Factura #X: cada caja trae 20 u'..."
        disabled={disabled}
        className="text-xs h-9 bg-muted/40 focus-visible:ring-purple-500"
      />
      <Button
        type="submit"
        size="icon"
        disabled={!value.trim() || disabled}
        className="h-9 w-9 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white shrink-0"
        title="Enviar indicación"
      >
        {disabled ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
      </Button>
    </form>
  )
})

export default function InstitutionalModule() {
  const { 
    entities, projects, transactions, addEntity, addProject, updateProject, deleteProject, mergeProjects,
    addTransaction, updateTransaction, voidTransaction, deleteTransaction, addToInventory, addDocumentToProject, deleteDocumentFromProject 
  } = useLedgerStore()
  const db = useFirestore()
  const storage = useStorage()
  const { toast } = useToast()
  
  const [mounted, setMounted] = React.useState(false)
  const [activeTab, setActiveTab] = React.useState('projects')
  const [purchaseMode, setPurchaseMode] = React.useState<'ai' | 'bulk' | 'manual' | 'internal'>('ai')
  const [selectedProjectId, setSelectedProjectId] = React.useState<string>('')

  // Carga Masiva de JSONs DTE (0 consumo IA al importar; unificación IA en lote después)
  interface BulkJsonEntry {
    id: string;
    fileName: string;
    status: 'ready' | 'credit_note' | 'duplicate' | 'error';
    errorReason?: string;
    selected: boolean;
    invoiceNumber: string;
    numeroControl: string;
    issueDate: string;
    documentType: string;
    isCreditNote: boolean;
    relatedDocumentNumber?: string;
    supplierName: string;
    matchedSupplierId?: string;
    items: TransactionItem[];
    subtotal: number;
    taxAmount: number;
    retentionAmount: number;
    perceptionAmount: number;
    totalAmount: number;
  }
  const [bulkItems, setBulkItems] = React.useState<BulkJsonEntry[]>([])
  const [isBulkDragging, setIsBulkDragging] = React.useState(false)
  const [isSavingBulk, setIsSavingBulk] = React.useState(false)
  const [lastBulkSavedCount, setLastBulkSavedCount] = React.useState(0)
  const bulkFileInputRef = React.useRef<HTMLInputElement>(null)
  const [isProjectDialogOpen, setIsProjectDialogOpen] = React.useState(false)
  const [editingProject, setEditingProject] = React.useState<Project | null>(null)
  const [viewingInvoice, setViewingInvoice] = React.useState<Transaction | null>(null)
  const [editingTransaction, setEditingTransaction] = React.useState<Transaction | null>(null)
  const [keepLineTotalOnQtyEdit, setKeepLineTotalOnQtyEdit] = React.useState<boolean>(true)
  const [boxMultiplierInputs, setBoxMultiplierInputs] = React.useState<Record<number, string>>({})
  const [isProjectInvoicesModalOpen, setIsProjectInvoicesModalOpen] = React.useState(false)
  const [projectInvoicesSearch, setProjectInvoicesSearch] = React.useState('')
  const [editingOcLine, setEditingOcLine] = React.useState<{
    isNew?: boolean;
    originalCode: string;
    code: string;
    description: string;
    unit: string;
    quantity: number;
    unitPrice: number;
  } | null>(null)
  const [isSuppliesDialogOpen, setIsSuppliesDialogOpen] = React.useState(false)
  const [projectFilterTab, setProjectFilterTab] = React.useState<'active' | 'completed' | 'all'>('active')
  const [projectSearchQuery, setProjectSearchQuery] = React.useState<string>('')

  // Kits y Componentes de Bodega
  const [expandedKitCodes, setExpandedKitCodes] = React.useState<Record<string, boolean>>({})
  const [isKitConfigOpen, setIsKitConfigOpen] = React.useState(false)
  const [kitTargetParentCode, setKitTargetParentCode] = React.useState<string>('')
  const [kitSelectedChildCodes, setKitSelectedChildCodes] = React.useState<string[]>([])
  const [selectedCreditNoteTargetTxId, setSelectedCreditNoteTargetTxId] = React.useState<string>('')

  // Mini-Chat IA del Proyecto (panel flotante compacto y rápido)
  const [isProjectChatOpen, setIsProjectChatOpen] = React.useState(false)
  const [chatMessageInput, setChatMessageInput] = React.useState('')
  const [pendingUserChatMsg, setPendingUserChatMsg] = React.useState<ProjectChatMessage | null>(null)
  const [autoApplyChatActions, setAutoApplyChatActions] = React.useState(true)
  const [isSendingChatMessage, setIsSendingChatMessage] = React.useState(false)
  const [isEditingInstructions, setIsEditingInstructions] = React.useState(false)
  const [customInstructionsDraft, setCustomInstructionsDraft] = React.useState('')
  const chatMessagesEndRef = React.useRef<HTMLDivElement>(null)

  const handleUpdateProductProperty = (idx: number, key: keyof ProjectProduct, value: any) => {
    setNewProjectProducts(prev => prev.map((p, i) => i === idx ? { ...p, [key]: value } : p))
  }
  
  const [newProject, setNewProject] = React.useState({
    name: '',
    purchaseOrder: '',
    targetSaleAmount: 0,
    customerId: '',
    warrantyStartDate: '',
    warrantyMonths: 0,
    deliveryDeadline: '',
    deliveryAddress: '',
    paymentTerms: '',
    orderRequirements: ''
  })
  const [newProjectProducts, setNewProjectProducts] = React.useState<ProjectProduct[]>([])
  const [tempProduct, setTempProduct] = React.useState<ProjectProduct>({
    code: '',
    description: '',
    quantity: 1,
    unitPrice: 0
  })

  // Document Upload State
  const [isUploading, setIsUploading] = React.useState(false)
  const docInputRef = React.useRef<HTMLInputElement>(null)

  // Manual Purchase Form State
  const [manualPurchase, setManualPurchase] = React.useState({
    codigoGeneracion: '',
    numeroControl: '',
    issueDate: new Date().toISOString().split('T')[0],
    documentType: '03',
    supplierId: ''
  })
  const [manualItems, setManualItems] = React.useState<TransactionItem[]>([])
  const [tempManualItem, setTempManualItem] = React.useState<TransactionItem>({
    code: '',
    description: '',
    quantity: 1,
    unitPrice: 0,
    lineTotal: 0,
    matchedProductCode: '',
  })
  const [internalOcSearch, setInternalOcSearch] = React.useState('')
  const [detailConvertInputs, setDetailConvertInputs] = React.useState<Record<string, string>>({})
  const [detailSplitInputs, setDetailSplitInputs] = React.useState<Record<string, string>>({})
  const [isLinkingInvoicePanelOpen, setIsLinkingInvoicePanelOpen] = React.useState(false)
  const [linkInvoiceSearch, setLinkInvoiceSearch] = React.useState('')
  const [linkInvoiceTxId, setLinkInvoiceTxId] = React.useState('')
  const [linkItemFilter, setLinkItemFilter] = React.useState('')

  const [jsonInput, setJsonInput] = React.useState('')
  const [isProcessing, setIsProcessing] = React.useState(false)
  const [mappedData, setMappedData] = React.useState<AiJsonKeyMapperOutput | null>(null)
  const [selectedSupplierId, setSelectedSupplierId] = React.useState('')
  const [isDragging, setIsDragging] = React.useState(false)

  const [voidReason, setVoidReason] = React.useState('')
  const [transactionToVoid, setTransactionToVoid] = React.useState<string>('')
  
  const fileInputRef = React.useRef<HTMLInputElement>(null)
  const fileInputEmitRef = React.useRef<HTMLInputElement>(null)
  const fileInputVoidRef = React.useRef<HTMLInputElement>(null)
  const fileInputExcelRef = React.useRef<HTMLInputElement>(null)

  const [viewingProductDetail, setViewingProductDetail] = React.useState<{
    code: string;
    description: string;
    expectedQty: number;
    expectedPrice: number;
  } | null>(null)

  const [isMergeDialogOpen, setIsMergeDialogOpen] = React.useState(false)
  const [sourceProjectToMerge, setSourceProjectToMerge] = React.useState<Project | null>(null)
  const [targetProjectIdToMerge, setTargetProjectIdToMerge] = React.useState<string>('')
  const [isMerging, setIsMerging] = React.useState(false)

  // Mapeo interactivo e interpretación con IA de productos entre Facturas/DTEs y Orden de Compra
  const [itemMappings, setItemMappings] = React.useState<Record<number, string>>({})
  const [isMatchingInvoiceAI, setIsMatchingInvoiceAI] = React.useState(false)
  const [aiMatchReasons, setAiMatchReasons] = React.useState<Record<number, string>>({})
  const [aiUnificationSummary, setAiUnificationSummary] = React.useState<string>('')
  const [isBatchUnifyingProject, setIsBatchUnifyingProject] = React.useState(false)

  // Licitación / Orden de Compra (Word o PDF) con IA
  const [isTenderModalOpen, setIsTenderModalOpen] = React.useState(false)
  const [isAnalyzingTender, setIsAnalyzingTender] = React.useState(false)
  const [isSavingTenderProject, setIsSavingTenderProject] = React.useState(false)
  const [isDraggingTender, setIsDraggingTender] = React.useState(false)
  const [tenderFile, setTenderFile] = React.useState<{ name: string; dataUri: string; size: number } | null>(null)
  const [tenderParsedData, setTenderParsedData] = React.useState<AiTenderParserOutput | null>(null)
  const [tenderTargetProjectId, setTenderTargetProjectId] = React.useState<string>('new')
  const tenderFileInputRef = React.useRef<HTMLInputElement>(null)

  // Auditoría IA de Licitación
  const [isAuditModalOpen, setIsAuditModalOpen] = React.useState(false)
  const [isAuditingTender, setIsAuditingTender] = React.useState(false)
  const [auditResult, setAuditResult] = React.useState<TenderAuditorOutput | null>(null)

  // Vista Rápida 2 Columnas: Pendiente de Ingresar/Enviar vs. Verificado/Ingresado/Facturado
  const [quickBoardSearch, setQuickBoardSearch] = React.useState('')
  const [quickPendingFilter, setQuickPendingFilter] = React.useState<'all' | 'billed_pending' | 'buy' | 'deliver' | 'invoice'>('all')
  const [quickDoneFilter, setQuickDoneFilter] = React.useState<'all' | 'verified' | 'bought' | 'delivered' | 'invoiced'>('all')
  const [isQuickBoardCollapsed, setIsQuickBoardCollapsed] = React.useState(false)

  // Buscadores de facturas de compra ingresadas
  const [purchaseListSearch, setPurchaseListSearch] = React.useState('')
  const [projectInvoicesTypeFilter, setProjectInvoicesTypeFilter] = React.useState<'all' | 'purchase' | 'sale' | 'remission'>('all')
  const [historyModalSearch, setHistoryModalSearch] = React.useState('')

  React.useEffect(() => {
    setMounted(true)
  }, [])

  const customers = React.useMemo(() => entities.filter(e => e.type === 'customer'), [entities])
  const suppliers = React.useMemo(() => entities.filter(e => e.type === 'supplier'), [entities])
  const currentProject = React.useMemo(() => projects.find(p => p.id === selectedProjectId), [projects, selectedProjectId])
  const projectTransactions = React.useMemo(
    () => transactions.filter(t => t.projectId === selectedProjectId && !t.isVoided),
    [transactions, selectedProjectId]
  )
  
  const projectCosts = projectTransactions.filter(t => t.type === 'purchase').reduce((acc, curr) => acc + curr.totalAmount, 0)

  const toggleExpandKit = (code: string) => {
    setExpandedKitCodes(prev => ({ ...prev, [code]: !prev[code] }))
  }

  const handleLinkItemsToParent = async (childCodes: string[], parentCode: string, autoAdjustBudget = false) => {
    if (!currentProject) return
    const updatedProducts = (currentProject.expectedProducts || []).map(p => {
      if (childCodes.includes(p.code) || childCodes.includes(p.description)) {
        return { ...p, parentCode }
      }
      if (p.code === parentCode) {
        return { ...p, isKit: true }
      }
      return p
    })

    const officialTotal = updatedProducts
      .filter(p => !p.parentCode)
      .reduce((acc, curr) => acc + (curr.quantity * curr.unitPrice), 0)

    const updatePayload: any = { expectedProducts: updatedProducts }
    if (autoAdjustBudget && officialTotal > 0) {
      updatePayload.targetSaleAmount = officialTotal
    }

    try {
      await updateProject(db, currentProject.id, updatePayload)
      toast({
        title: "Kits e Insumos Actualizados",
        description: `Se vincularon ${childCodes.length} insumos de bodega al Renglón Principal [${parentCode}].`
      })
      setIsKitConfigOpen(false)
    } catch (err: any) {
      toast({
        title: "Error al actualizar",
        description: err.message || "No se pudo actualizar el proyecto.",
        variant: "destructive"
      })
    }
  }

  const handleUnlinkItem = async (childCodeOrDesc: string) => {
    if (!currentProject) return
    const updatedProducts = (currentProject.expectedProducts || []).map(p => {
      if (p.code === childCodeOrDesc || p.description === childCodeOrDesc) {
        const { parentCode, quantityPerParent, ...rest } = p
        return rest
      }
      return p
    })
    try {
      await updateProject(db, currentProject.id, { expectedProducts: updatedProducts })
      toast({
        title: "Insumo Desvinculado",
        description: "El producto ahora es un renglón independiente de la licitación."
      })
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" })
    }
  }

  // Deshace TODA agrupación de insumos/kits en el proyecto actual y restaura todos los renglones y el Monto OC
  const handleUnlinkAllItems = async () => {
    if (!currentProject) return
    const linkedCount = (currentProject.expectedProducts || []).filter(p => !!p.parentCode).length
    if (linkedCount === 0) return

    if (!confirm(`¿Deseas deshacer la agrupación y separar los ${linkedCount} insumos para que vuelvan a ser Renglones Oficiales independientes?\n\nTambién se recalculará automáticamente el Monto OC con la suma de todos los renglones.`)) {
      return
    }

    const restoredProducts = (currentProject.expectedProducts || []).map(p => {
      const { parentCode, quantityPerParent, isKit, ...rest } = p
      return rest
    })

    const restoredTotal = Number(
      restoredProducts.reduce((acc, curr) => acc + ((Number(curr.quantity) || 0) * (Number(curr.unitPrice) || 0)), 0).toFixed(2)
    )

    const updatePayload: Partial<Project> = {
      expectedProducts: restoredProducts,
    }
    if (restoredTotal > 0) {
      updatePayload.targetSaleAmount = restoredTotal
    }

    try {
      await updateProject(db, currentProject.id, updatePayload)
      setExpandedKitCodes({})
      toast({
        title: "✅ Agrupación deshecha con éxito",
        description: `Se restauraron ${linkedCount} renglones como ítems oficiales${restoredTotal > 0 ? ` y el Monto OC volvió a $${restoredTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : ''}.`,
      })
    } catch (err: any) {
      toast({
        title: "Error al deshacer agrupación",
        description: err.message || "No se pudo restaurar el proyecto.",
        variant: "destructive",
      })
    }
  }

  const cleanString = (str: any) => {
    if (!str) return '';
    return String(str)
      .replace(/[\r\n\t\u200B-\u200D\uFEFF]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  };

  const cleanStringLower = (str: any) => {
    return cleanString(str).toLowerCase();
  };

  const getMatchingExpectedProduct = React.useCallback((i: any, expectedProducts: any[]) => {
    return matchSingleItemFast(i, expectedProducts);
  }, []);

  // Índice memoizado en 1 sola pasada O(N) del avance por proyecto y renglón (evita recalcular en cada tarjeta)
  const progressByProjectMap = React.useMemo(() => {
    const map = new Map<string, number>();
    if (!projects.length) return map;

    const txsByProject = new Map<string, Transaction[]>();
    for (let i = 0; i < transactions.length; i++) {
      const tx = transactions[i];
      if (tx.isVoided || !tx.projectId || (tx.type !== 'remission' && tx.type !== 'sale')) continue;
      let list = txsByProject.get(tx.projectId);
      if (!list) {
        list = [];
        txsByProject.set(tx.projectId, list);
      }
      list.push(tx);
    }

    for (let pIdx = 0; pIdx < projects.length; pIdx++) {
      const p = projects[pIdx];
      const expectedList = p.expectedProducts || [];
      if (expectedList.length === 0) continue;
      const pTxs = txsByProject.get(p.id);
      if (!pTxs || pTxs.length === 0) continue;

      const delivByKey = new Map<string, number>();
      const saleByKey = new Map<string, number>();

      for (let tIdx = 0; tIdx < pTxs.length; tIdx++) {
        const tx = pTxs[tIdx];
        const items = tx.items || [];
        const targetAcc = tx.type === 'remission' ? delivByKey : saleByKey;
        for (let iIdx = 0; iIdx < items.length; iIdx++) {
          const it = items[iIdx];
          if (!it) continue;
          const matched = matchSingleItemFast(it, expectedList);
          if (!matched) continue;
          const key = `${matched.code}||${matched.description}`;
          targetAcc.set(key, (targetAcc.get(key) || 0) + (Number(it.quantity) || 0));
        }
      }

      for (let eIdx = 0; eIdx < expectedList.length; eIdx++) {
        const ep = expectedList[eIdx];
        const key = `${ep.code}||${ep.description}`;
        const eff = Math.max(delivByKey.get(key) || 0, saleByKey.get(key) || 0);
        const pct = Math.min((eff / (ep.quantity || 1)) * 100, 100);
        map.set(`${p.id}::${key}`, pct);
      }
    }

    return map;
  }, [projects, transactions]);

  const getProductProgress = React.useCallback((ep: any, projectId: string) => {
    return progressByProjectMap.get(`${projectId}::${ep.code}||${ep.description}`) || 0;
  }, [progressByProjectMap]);

  // Calcula IVA (13% El Salvador) y Total según normativa oficial de Hacienda (DTE V3):
  // - CCF (03) y Nota de Crédito (05): líneas netas SIN IVA -> se suma +13% IVA.
  // - Factura Consumidor Final (01): líneas YA INCLUYEN el 13% IVA -> IVA informativo = subtotal - subtotal/1.13 (NO se suma al total).
  // - Sujeto Excluido (14), Traslados internos y Remisiones: 0% IVA.
  const computeElSalvadorDteTotals = React.useCallback((
    documentType: string | undefined,
    subtotal: number,
    retention: number = 0,
    perception: number = 0
  ) => {
    const docType = (documentType || '03').trim();
    const cleanSub = Number((Number(subtotal) || 0).toFixed(2));
    const cleanRet = Number((Number(retention) || 0).toFixed(2));
    const cleanPerc = Number((Number(perception) || 0).toFixed(2));

    if (docType === '03' || docType === '05') {
      const taxAmount = Number((cleanSub * 0.13).toFixed(2));
      const totalAmount = Number((cleanSub + taxAmount - cleanRet + cleanPerc).toFixed(2));
      return { subtotal: cleanSub, taxAmount, totalAmount, isTaxIncludedInLines: false };
    }
    if (docType === '01') {
      const taxAmount = Number((cleanSub - cleanSub / 1.13).toFixed(2));
      const totalAmount = Number((cleanSub - cleanRet + cleanPerc).toFixed(2));
      return { subtotal: cleanSub, taxAmount, totalAmount, isTaxIncludedInLines: true };
    }
    const totalAmount = Number((cleanSub - cleanRet + cleanPerc).toFixed(2));
    return { subtotal: cleanSub, taxAmount: 0, totalAmount, isTaxIncludedInLines: false };
  }, []);

  // Factor de IVA (13% El Salvador) para líneas de DTE cuyo cuerpo viene SIN IVA (CCF 03 y NC 05).
  // Facturas Consumidor Final (01) ya incluyen IVA en sus líneas, y Sujeto Excluido (14) es 0%, por lo que devuelven 1.
  const getTxItemTaxMultiplier = React.useCallback((tx: Transaction | undefined | null): number => {
    if (!tx) return 1;
    const absSub = Math.abs(Number(tx.subtotal) || 0);
    const absTax = Math.abs(Number(tx.taxAmount) || 0);
    const absTot = Math.abs(Number(tx.totalAmount) || 0);

    if (tx.documentType === '03' || tx.documentType === '05') {
      if (absSub > 0 && absTax > 0) {
        const rate = absTax / absSub;
        // En El Salvador la tasa legal de IVA es exactamente 13% (puede ser menor si mezcla ítems exentos, nunca > 13%).
        // Si un registro histórico tuviera taxAmount desfasado por ítems excluidos, lo acotamos al 13% legal.
        return 1 + (rate > 0.135 ? 0.13 : rate);
      }
      if (absSub > 0 && absTot > absSub * 1.05) {
        const rate = (absTot - absSub) / absSub;
        return 1 + (rate > 0.135 ? 0.13 : rate);
      }
      return tx.documentType === '03' ? 1.13 : 1;
    }
    if (tx.documentType === 'internal' && absSub > 0 && absTax > 0) {
      const rate = absTax / absSub;
      return 1 + (rate > 0.135 ? 0.13 : rate);
    }
    return 1;
  }, []);

  // Analítica completa del proyecto seleccionado pre-calculada en 1 sola pasada O(N) con useMemo (costos reales CON IVA incluido)
  const currentProjectAnalytics = React.useMemo(() => {
    const allExpectedProducts = currentProject?.expectedProducts || [];
    const officialProducts = allExpectedProducts.filter(ep => !ep.parentCode);
    const allChildComponents = allExpectedProducts.filter(ep => !!ep.parentCode);

    let totalSalesAmount = 0;
    let totalPurchasesAmount = 0;
    let totalRemittedAmount = 0;

    // Agrupar todos los ítems de facturas en 1 sola pasada O(TotalItems), aplicando IVA real a CCF (03) / NC (05)
    type PricedItem = TransactionItem & { realLineTotal: number; realUnitPrice: number };
    const remissionByKey = new Map<string, PricedItem[]>();
    const saleByKey = new Map<string, PricedItem[]>();
    const purchaseByKey = new Map<string, PricedItem[]>();

    const pushToBucket = (bucket: Map<string, PricedItem[]>, ep: ProjectProduct, item: PricedItem) => {
      const k = ep.code || ep.description;
      let arr = bucket.get(k);
      if (!arr) {
        arr = [];
        bucket.set(k, arr);
      }
      arr.push(item);
    };

    for (let tIdx = 0; tIdx < projectTransactions.length; tIdx++) {
      const tx = projectTransactions[tIdx];
      const txAmt = Number(tx.totalAmount) || 0;
      if (tx.type === 'sale') totalSalesAmount += txAmt;
      else if (tx.type === 'purchase') totalPurchasesAmount += txAmt;
      else if (tx.type === 'remission') totalRemittedAmount += txAmt;

      const taxMult = getTxItemTaxMultiplier(tx);
      const items = tx.items || [];
      const targetBucket =
        tx.type === 'remission' ? remissionByKey : tx.type === 'sale' ? saleByKey : purchaseByKey;

      for (let iIdx = 0; iIdx < items.length; iIdx++) {
        const it = items[iIdx];
        if (!it) continue;
        const matched = matchSingleItemFast(it, allExpectedProducts);
        if (matched) {
          const baseTotal = Number(it.lineTotal ?? ((Number(it.quantity) || 0) * (Number(it.unitPrice) || 0))) || 0;
          const baseUnit = Number(it.unitPrice) || 0;
          pushToBucket(targetBucket, matched, {
            ...it,
            realLineTotal: baseTotal * taxMult,
            realUnitPrice: baseUnit * taxMult,
          });
        }
      }
    }

    // Indexar componentes hijos por parentCode en 1 pasada
    const childrenByParent = new Map<string, ProjectProduct[]>();
    for (let cIdx = 0; cIdx < allChildComponents.length; cIdx++) {
      const comp = allChildComponents[cIdx];
      if (!comp.parentCode) continue;
      let arr = childrenByParent.get(comp.parentCode);
      if (!arr) {
        arr = [];
        childrenByParent.set(comp.parentCode, arr);
      }
      arr.push(comp);
    }

    const productRows = officialProducts.map(ep => {
      const epKey = ep.code || ep.description;
      const remissionItems = remissionByKey.get(epKey) || [];
      const deliveredQty = remissionItems.reduce((acc, curr) => acc + (curr?.quantity || 0), 0);

      const saleItems = saleByKey.get(epKey) || [];
      const saleQty = saleItems.reduce((acc, curr) => acc + (curr?.quantity || 0), 0);
      const saleTotal = saleItems.reduce((acc, curr) => acc + (curr?.realLineTotal || 0), 0);
      const saleAvgUnitPrice = saleQty > 0 ? saleTotal / saleQty : ep.unitPrice;

      const directCostItems = purchaseByKey.get(epKey) || [];
      const directCostQty = directCostItems.reduce((acc, curr) => acc + (curr?.quantity || 0), 0);
      const directCostTotal = directCostItems.reduce((acc, curr) => acc + (curr?.realLineTotal || 0), 0);

      const myComponents = childrenByParent.get(ep.code) || [];
      const isKit = !!ep.isKit || myComponents.length > 0;

      const componentsDetail = myComponents.map(comp => {
        const compKey = comp.code || comp.description;
        const compCostItems = purchaseByKey.get(compKey) || [];
        const compCostQty = compCostItems.reduce((acc, curr) => acc + (curr?.quantity || 0), 0);
        const compCostTotal = compCostItems.reduce((acc, curr) => acc + (curr?.realLineTotal || 0), 0);
        const compAvgCost = compCostQty > 0 ? compCostTotal / compCostQty : (comp.unitPrice || 0);
        const qtyPerParent = comp.quantityPerParent || 1;
        const requiredTotal = comp.quantity || (ep.quantity * qtyPerParent);
        const kitsStock = Math.floor(compCostQty / qtyPerParent);
        const missingQty = Math.max(0, requiredTotal - compCostQty);
        const compUnifiedDescs = Array.from(new Set(compCostItems.map(ci => ci.description).filter(Boolean)));

        return {
          comp,
          costQty: compCostQty,
          costTotal: compCostTotal,
          avgCost: compAvgCost,
          qtyPerParent,
          requiredTotal,
          kitsStock,
          missingQty,
          costItemsCount: compCostItems.length,
          unifiedDescriptions: compUnifiedDescs,
        };
      });

      const componentsCostTotal = componentsDetail.reduce((acc, cd) => acc + cd.costTotal, 0);
      const totalCost = directCostTotal + componentsCostTotal;

      let assembledKits = directCostQty;
      if (componentsDetail.length > 0) {
        const minKits = Math.min(...componentsDetail.map(cd => cd.kitsStock));
        assembledKits = Math.max(directCostQty, minKits);
      }

      const costQty = assembledKits;
      const costTotal = totalCost;
      const costAvgUnitPrice = costQty > 0 ? costTotal / costQty : 0;
      const allCostItemsCount = directCostItems.length + componentsDetail.reduce((acc, cd) => acc + cd.costItemsCount, 0);
      const unifiedDescriptions = Array.from(new Set([
        ...directCostItems.map(ci => ci.description).filter(Boolean),
        ...componentsDetail.flatMap(cd => cd.unifiedDescriptions),
      ]));

      const pendingDeliver = ep.quantity - deliveredQty;
      const pendingInvoice = deliveredQty - saleQty;
      const baseSaleValue = saleTotal > 0 ? saleTotal : (ep.quantity * ep.unitPrice);
      const marginAmount = baseSaleValue - costTotal;
      const marginPercent = baseSaleValue > 0 ? (marginAmount / baseSaleValue) * 100 : 0;

      return {
        ep,
        isKit,
        childComponents: componentsDetail,
        deliveredQty,
        saleQty,
        saleTotal,
        saleAvgUnitPrice,
        costQty,
        costTotal,
        directCostTotal,
        componentsCostTotal,
        costAvgUnitPrice,
        costItemsCount: allCostItemsCount,
        unifiedDescriptions,
        pendingDeliver,
        pendingInvoice,
        marginAmount,
        marginPercent,
        assembledKits,
      };
    });

    return {
      totalSalesAmount,
      totalPurchasesAmount,
      totalRemittedAmount,
      allChildComponents,
      productRows,
    };
  }, [currentProject, projectTransactions, getTxItemTaxMultiplier]);

  const handleAddProductToProject = () => {
    const cleanCode = cleanString(tempProduct.code);
    const cleanDesc = cleanString(tempProduct.description);
    if (!cleanCode || !cleanDesc) return;
    setNewProjectProducts([...newProjectProducts, { ...tempProduct, code: cleanCode, description: cleanDesc }]);
    setTempProduct({ code: '', description: '', quantity: 1, unitPrice: 0 })
  }

  const handleCreateOrUpdateProject = async () => {
    if (!newProject.name.trim()) {
      toast({ title: "Falta Nombre del Proyecto", description: "Por favor ingrese el nombre del proyecto.", variant: "destructive" })
      return
    }
    const finalPO = newProject.purchaseOrder.trim() || `OC-${new Date().getFullYear()}`
    const customer = customers.find(c => c.id === newProject.customerId) || customers[0]
    const finalCustomerId = customer?.id || newProject.customerId || 'institucional'
    const finalCustomerName = customer?.name || 'Cliente Institucional'
    
    try {
      if (editingProject) {
        await updateProject(db, editingProject.id, {
          name: newProject.name.trim(),
          purchaseOrder: finalPO,
          targetSaleAmount: Number(newProject.targetSaleAmount) || 0,
          customerId: finalCustomerId,
          customerName: finalCustomerName,
          expectedProducts: newProjectProducts,
          warrantyStartDate: newProject.warrantyStartDate || null,
          warrantyMonths: newProject.warrantyMonths || null,
          deliveryDeadline: newProject.deliveryDeadline || null,
          deliveryAddress: newProject.deliveryAddress || null,
          paymentTerms: newProject.paymentTerms || null,
          orderRequirements: newProject.orderRequirements || null,
        })
        toast({ title: "✅ Proyecto Actualizado", description: "Todos los cambios se guardaron en la base de datos." })
      } else {
        const createdId = await addProject(db, {
          name: newProject.name.trim(),
          purchaseOrder: finalPO,
          targetSaleAmount: Number(newProject.targetSaleAmount) || newProjectProducts.reduce((acc, p) => acc + (p.quantity * p.unitPrice), 0),
          customerId: finalCustomerId,
          customerName: finalCustomerName,
          expectedProducts: newProjectProducts,
          status: 'active',
          warrantyStartDate: newProject.warrantyStartDate || null,
          warrantyMonths: newProject.warrantyMonths || null,
          deliveryDeadline: newProject.deliveryDeadline || null,
          deliveryAddress: newProject.deliveryAddress || null,
          paymentTerms: newProject.paymentTerms || null,
          orderRequirements: newProject.orderRequirements || null,
        })
        if (createdId) {
          setSelectedProjectId(createdId)
          setProjectFilterTab('active')
        }
        toast({ title: "Proyecto Creado", description: "El proyecto se ha registrado exitosamente." })
      }

      setNewProject({ name: '', purchaseOrder: '', targetSaleAmount: 0, customerId: '', warrantyStartDate: '', warrantyMonths: 0, deliveryDeadline: '', deliveryAddress: '', paymentTerms: '', orderRequirements: '' })
      setNewProjectProducts([])
      setEditingProject(null)
      setIsProjectDialogOpen(false)
    } catch (err: any) {
      console.error("Error guardando proyecto:", err)
      toast({ title: "Error al guardar proyecto", description: err.message || "No se pudieron guardar los cambios.", variant: "destructive" })
    }
  }

  // Guardar o eliminar manualmente un renglón de la OC directo desde la tabla de Cumplimiento
  const handleSaveOcLineManual = async (recalcOcTotal: boolean = true) => {
    if (!currentProject || !editingOcLine) return
    const cleanCode = cleanString(editingOcLine.code) || `R-${(currentProject.expectedProducts?.length || 0) + 1}`
    const cleanDesc = cleanString(editingOcLine.description)
    if (!cleanDesc) {
      toast({ title: "Falta descripción", description: "Ingrese la descripción del renglón.", variant: "destructive" })
      return
    }

    const currentList = currentProject.expectedProducts || []
    let updatedProducts: ProjectProduct[]

    if (editingOcLine.isNew) {
      updatedProducts = [
        ...currentList,
        {
          code: cleanCode,
          description: cleanDesc,
          unit: editingOcLine.unit || 'Unidad',
          quantity: Number(editingOcLine.quantity) || 1,
          unitPrice: Number(editingOcLine.unitPrice) || 0,
        },
      ]
    } else {
      updatedProducts = currentList.map(p => {
        if (p.code !== editingOcLine.originalCode) return p
        return {
          ...p,
          code: cleanCode,
          description: cleanDesc,
          unit: editingOcLine.unit || p.unit || 'Unidad',
          quantity: Number(editingOcLine.quantity) || 0,
          unitPrice: Number(editingOcLine.unitPrice) || 0,
        }
      })
    }

    // Si cambió el código del renglón, actualizar también las facturas que apuntaban al código anterior
    if (!editingOcLine.isNew && editingOcLine.originalCode && cleanCode !== editingOcLine.originalCode) {
      const affectedTxs = projectTransactions.filter(tx =>
        (tx.items || []).some(it => it.matchedProductCode === editingOcLine.originalCode)
      )
      for (const tx of affectedTxs) {
        const newItems = (tx.items || []).map(it =>
          it.matchedProductCode === editingOcLine.originalCode ? { ...it, matchedProductCode: cleanCode } : it
        )
        await updateTransaction(db, tx.id, { items: newItems })
      }
    }

    const officialSum = Number(
      updatedProducts
        .filter(p => !p.parentCode)
        .reduce((acc, p) => acc + ((Number(p.quantity) || 0) * (Number(p.unitPrice) || 0)), 0)
        .toFixed(2)
    )

    try {
      await updateProject(db, currentProject.id, {
        expectedProducts: updatedProducts,
        ...(recalcOcTotal && officialSum > 0 ? { targetSaleAmount: officialSum } : {}),
      })
      setEditingOcLine(null)
      toast({
        title: editingOcLine.isNew ? "✅ Renglón añadido" : "✅ Renglón actualizado",
        description: "El cambio quedó guardado en Firestore.",
      })
    } catch (err: any) {
      toast({ title: "Error al guardar renglón", description: err.message, variant: "destructive" })
    }
  }

  const handleDeleteOcLineManual = async (codeToDelete: string) => {
    if (!currentProject) return
    if (!confirm(`¿Seguro que deseas eliminar el renglón [${codeToDelete}] de la Orden de Compra?`)) return

    const updatedProducts = (currentProject.expectedProducts || []).filter(p => p.code !== codeToDelete)
    const officialSum = Number(
      updatedProducts
        .filter(p => !p.parentCode)
        .reduce((acc, p) => acc + ((Number(p.quantity) || 0) * (Number(p.unitPrice) || 0)), 0)
        .toFixed(2)
    )

    try {
      await updateProject(db, currentProject.id, {
        expectedProducts: updatedProducts,
        ...(officialSum > 0 ? { targetSaleAmount: officialSum } : {}),
      })
      setEditingOcLine(null)
      toast({ title: "🗑️ Renglón eliminado", description: `Se eliminó [${codeToDelete}] y se guardó el proyecto.` })
    } catch (err: any) {
      toast({ title: "Error al eliminar", description: err.message, variant: "destructive" })
    }
  }

  const openEditProject = (e: React.MouseEvent, project: Project) => {
    e.stopPropagation()
    setEditingProject(project)
    setNewProject({
      name: project.name,
      purchaseOrder: project.purchaseOrder,
      targetSaleAmount: project.targetSaleAmount,
      customerId: project.customerId,
      warrantyStartDate: project.warrantyStartDate || '',
      warrantyMonths: project.warrantyMonths || 0,
      deliveryDeadline: project.deliveryDeadline || '',
      deliveryAddress: project.deliveryAddress || '',
      paymentTerms: project.paymentTerms || '',
      orderRequirements: project.orderRequirements || '',
    })
    setNewProjectProducts(project.expectedProducts)
    setIsProjectDialogOpen(true)
  }

  const toggleProjectStatus = (e: React.MouseEvent, project: Project) => {
    e.stopPropagation()
    const newStatus = project.status === 'active' ? 'completed' : 'active'
    updateProject(db, project.id, { status: newStatus })
    toast({ 
      title: newStatus === 'completed' ? "Proyecto Entregado" : "Proyecto Reactivado", 
      description: `El estado del proyecto ha sido actualizado.` 
    })
  }

  const handleDeleteProject = (e: React.MouseEvent, id: string) => {
    e.stopPropagation()
    if (confirm("¿Estás seguro de eliminar este proyecto? Se borrarán todas sus transacciones vinculadas.")) {
      deleteProject(db, id)
      if (selectedProjectId === id) setSelectedProjectId('')
      toast({ title: "Proyecto Eliminado", variant: "destructive" })
    }
  }

  const handleExportProject = (e: React.MouseEvent, p: Project) => {
    e.stopPropagation()
    // 1. Obtener todas las compras válidas vinculadas al proyecto (aplicando 13% IVA a líneas de CCF)
    const purchaseTxs = transactions.filter(t => t.projectId === p.id && t.type === 'purchase' && !t.isVoided)
    const allPurchasedItems = purchaseTxs.flatMap(t => {
      const mult = getTxItemTaxMultiplier(t)
      return (t.items || []).map(it => ({ ...it, lineTotal: (it.lineTotal || it.quantity * it.unitPrice) * mult }))
    })

    // 2. Obtener todas las ventas válidas vinculadas al proyecto (aplicando 13% IVA a líneas de CCF)
    const saleTxs = transactions.filter(t => t.projectId === p.id && t.type === 'sale' && !t.isVoided)
    const allSoldItems = saleTxs.flatMap(t => {
      const mult = getTxItemTaxMultiplier(t)
      return (t.items || []).map(it => ({ ...it, lineTotal: (it.lineTotal || it.quantity * it.unitPrice) * mult }))
    })

    let csvContent = "Descripción del producto;Costo de compra (IVA inc.);Precio de venta (IVA inc.)\n"
    
    p.expectedProducts.forEach(ep => {
      // Calcular promedio de costo de compra
      const purchased = allPurchasedItems.filter(i => {
        const match = getMatchingExpectedProduct(i, p.expectedProducts);
        return match && match.code === ep.code && match.description === ep.description;
      })
      const qtyPurchased = purchased.reduce((acc, curr) => acc + curr.quantity, 0)
      const totalCost = purchased.reduce((acc, curr) => acc + curr.lineTotal, 0)
      const avgCost = qtyPurchased > 0 ? totalCost / qtyPurchased : 0
      
      // Calcular precio de venta real a partir de las facturas de venta subidas
      const sold = allSoldItems.filter(i => {
        const match = getMatchingExpectedProduct(i, p.expectedProducts);
        return match && match.code === ep.code && match.description === ep.description;
      })
      const qtySold = sold.reduce((acc, curr) => acc + curr.quantity, 0)
      const totalSalesVal = sold.reduce((acc, curr) => acc + curr.lineTotal, 0)
      
      // Si ya hay facturas de venta subidas, calcula el precio real; si no, usa el precio de venta configurado en el proyecto
      const salePrice = qtySold > 0 ? (totalSalesVal / qtySold) : (ep.unitPrice || 0)
      
      csvContent += `"${ep.description}";${avgCost.toFixed(2).replace('.', ',')};${salePrice.toFixed(2).replace('.', ',')}\n`
    })

    // Procesar ítems que se compraron pero no estaban en la orden de compra original
    const unmatched = allPurchasedItems.filter(i => !getMatchingExpectedProduct(i, p.expectedProducts))
    
    const groupedUnmatched = unmatched.reduce((acc, curr) => {
      const key = curr.code || curr.description || 'unknown'
      if (!acc[key]) acc[key] = { description: curr.description, qty: 0, totalCost: 0, code: curr.code }
      acc[key].qty += curr.quantity
      acc[key].totalCost += curr.lineTotal
      return acc
    }, {} as Record<string, any>)

    Object.values(groupedUnmatched).forEach((u: any) => {
      const avgCost = u.qty > 0 ? u.totalCost / u.qty : 0
      
      // Buscar si este producto extra también se vendió en las facturas de venta
      const sold = allSoldItems.filter(i => 
        (i.code && u.code && i.code === u.code) || 
        (i.description && u.description && (i.description.toLowerCase().includes(u.description.toLowerCase()) || u.description.toLowerCase().includes(i.description.toLowerCase())))
      )
      const qtySold = sold.reduce((acc, curr) => acc + curr.quantity, 0)
      const totalSalesVal = sold.reduce((acc, curr) => acc + curr.lineTotal, 0)
      const salePrice = qtySold > 0 ? (totalSalesVal / qtySold) : 0
      
      csvContent += `"${u.description} (Extra)";${avgCost.toFixed(2).replace('.', ',')};${salePrice.toFixed(2).replace('.', ',')}\n`
    })

    const BOM = "\uFEFF"
    const blob = new Blob([BOM + csvContent], { type: 'text/csv;charset=utf-8;' })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = `rentabilidad_${p.name.replace(/\s+/g, '_')}.csv`
    link.click()
    toast({ title: "Excel Exportado", description: "El reporte simplificado de rentabilidad se ha descargado." })
  }

  // Document Management
  const handleDocUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !editingProject) return

    const fileNameLower = file.name.toLowerCase();
    const isWordDoc = fileNameLower.endsWith('.docx') || fileNameLower.endsWith('.doc') ||
      file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      file.type === 'application/msword';

    if (!file.type.startsWith('image/') && file.type !== 'application/pdf' && !isWordDoc) {
      toast({ title: "Formato no válido", description: "Solo se permiten documentos Word (.docx/.doc), PDF e imágenes.", variant: "destructive" })
      return
    }

    setIsUploading(true)

    try {
      let finalDataUrl = "";
      let finalName = file.name;
      let finalMimeType = isWordDoc
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'application/pdf';

      if (file.type.startsWith('image/')) {
        // Comprimir y convertir a PDF
        finalName = file.name.replace(/\.[^/.]+$/, "") + ".pdf";
        const imageBase64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = (e) => resolve(e.target?.result as string);
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });

        const img = new window.Image();
        img.src = imageBase64;
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = () => reject(new Error("No se pudo leer la imagen. Verifique que el formato sea válido (JPG/PNG). Formatos como HEIC de iPhone podrían no estar soportados directamente en el navegador."));
        });

        // Reducir la resolución (max 1200px)
        const maxDim = 1200;
        let width = img.width;
        let height = img.height;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Could not get canvas context");
        ctx.drawImage(img, 0, 0, width, height);
        
        // Calidad 0.7 para JPEG compresión
        const compressedDataUrl = canvas.toDataURL("image/jpeg", 0.7);

        // Crear PDF
        const pdf = new jsPDF({
          orientation: width > height ? "landscape" : "portrait",
          unit: "px",
          format: [width, height]
        });
        pdf.addImage(compressedDataUrl, "JPEG", 0, 0, width, height);
        finalDataUrl = pdf.output("datauristring");
      } else {
        // Es un Word o PDF, leerlo tal cual
        finalDataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = (e) => resolve(e.target?.result as string);
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
      }

      // Subir a Firebase Storage
      const storageRef = ref(storage, `projects/${editingProject.id}/documents/${Date.now()}_${finalName}`);
      await uploadString(storageRef, finalDataUrl, 'data_url');
      const downloadURL = await getDownloadURL(storageRef);

      // Guardar en Firestore con la URL (NO el base64 gigante)
      addDocumentToProject(db, editingProject.id, {
        name: finalName,
        type: finalMimeType,
        size: file.size, 
        data: downloadURL
      })
      
      toast({ title: "Documento Guardado", description: `${finalName} ha sido subido y optimizado.` })
    } catch (err: any) {
      console.error(err);
      toast({ 
        title: "Error al procesar", 
        description: err.message || "No se pudo procesar o subir el archivo.", 
        variant: "destructive" 
      })
    } finally {
      setIsUploading(false)
      // Resetear el input para permitir subir el mismo archivo de nuevo si es necesario
      e.target.value = '';
    }
  }

  const handleDownloadDoc = (doc: ProjectDocument) => {
    if (doc.data.startsWith('http')) {
      window.open(doc.data, '_blank')
    } else {
      const link = document.createElement('a')
      link.href = doc.data
      link.download = doc.name
      link.click()
    }
  }

  const handleDownloadTemplate = async (e: React.MouseEvent) => {
    e.preventDefault();
    try {
      const XLSX = await import('xlsx');
      const ws = XLSX.utils.json_to_sheet([
        { CODIGO: "PT-001", CANTIDAD: 10, "PRECIO VENTA": 15.50, "DESCRIPCION DEL PRODUCTO": "Pintura Acrílica Blanca" }
      ]);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Plantilla");
      XLSX.writeFile(wb, "Plantilla_Carga_Productos.xlsx");
      toast({ title: "Plantilla descargada", description: "Llena el archivo Excel y súbelo para cargar los productos." });
    } catch (err) {
      console.error(err);
      toast({ title: "Error", description: "No se pudo generar la plantilla.", variant: "destructive" });
    }
  };

  const handleImportExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const lowerName = file.name.toLowerCase();
    if (lowerName.endsWith('.docx') || lowerName.endsWith('.doc') || lowerName.endsWith('.pdf')) {
      e.target.value = '';
      await processTenderFile(file, true);
      return;
    }
    
    try {
      const XLSX = await import('xlsx');
      const reader = new FileReader();
      reader.onload = (evt) => {
        try {
          const bstr = evt.target?.result;
          const wb = XLSX.read(bstr, { type: 'binary' });
          const wsname = wb.SheetNames[0];
          const ws = wb.Sheets[wsname];
          const data = XLSX.utils.sheet_to_json(ws);
          
          let importedCount = 0;
          const newProducts = [...newProjectProducts];
          
          data.forEach((row: any) => {
            const rawCode = row['CODIGO'] || row['codigo'] || row['Codigo'] || '';
            const qty = Number(row['CANTIDAD'] || row['cantidad'] || row['Cantidad']) || 0;
            const price = Number(row['PRECIO VENTA'] || row['precio'] || row['Precio'] || row['PRECIO']) || 0;
            const rawDesc = row['DESCRIPCION DEL PRODUCTO'] || row['descripcion'] || row['Descripcion'] || row['DESCRIPCION'] || '';
            
            const code = cleanString(rawCode);
            const desc = cleanString(rawDesc);

            if (desc && qty > 0) {
              newProducts.push({
                code: String(code),
                description: String(desc),
                quantity: qty,
                unitPrice: price,
              });
              importedCount++;
            }
          });
          
          setNewProjectProducts(newProducts);
          toast({ title: "Importación exitosa", description: `Se importaron ${importedCount} productos del archivo Excel.` });
        } catch (err) {
           toast({ title: "Error de lectura", description: "El archivo Excel no tiene el formato correcto.", variant: "destructive" });
        }
      };
      reader.readAsBinaryString(file);
    } catch (err) {
      console.error(err);
      toast({ title: "Error", description: "No se pudo procesar el archivo Excel.", variant: "destructive" });
    }
    e.target.value = '';
  };

  const handleConfirmMerge = async () => {
    if (!sourceProjectToMerge || !targetProjectIdToMerge) return;
    const targetProject = projects.find(p => p.id === targetProjectIdToMerge);
    if (!targetProject) return;

    setIsMerging(true);
    try {
      await mergeProjects(db, sourceProjectToMerge.id, targetProjectIdToMerge, sourceProjectToMerge, targetProject, transactions);
      toast({
        title: "Proyectos Unificados",
        description: `El proyecto "${sourceProjectToMerge.name}" se fusionó exitosamente con "${targetProject.name}".`
      });
      setIsMergeDialogOpen(false);
      const newSelectedId = targetProjectIdToMerge;
      setSourceProjectToMerge(null);
      setTargetProjectIdToMerge('');
      if (selectedProjectId === sourceProjectToMerge.id) {
        setSelectedProjectId(newSelectedId);
      }
    } catch (err: any) {
      console.error(err);
      toast({
        title: "Error al unificar",
        description: err.message || "No se pudieron fusionar los proyectos.",
        variant: "destructive"
      });
    } finally {
      setIsMerging(false);
    }
  };

  const getDuplicateTransactionsForProject = (projectId?: string) => {
    if (!projectId) return [];
    const projectTxs = transactions.filter(t => t.projectId === projectId && !t.isVoided);
    const seen = new Set<string>();
    const duplicates: typeof transactions = [];

    projectTxs.forEach(tx => {
      const numKey = (tx.numeroControl || tx.invoiceNumber || '').trim().toLowerCase();
      if (!numKey) return;
      const key = `${tx.type}:${numKey}`;
      
      if (seen.has(key)) {
        duplicates.push(tx);
      } else {
        seen.add(key);
      }
    });

    return duplicates;
  };

  const handlePurgeDuplicates = (projectId?: string) => {
    if (!projectId) return;
    const projectTxs = transactions.filter(t => t.projectId === projectId && !t.isVoided);
    
    // Group transactions by type and invoiceNumber
    const groups = new Map<string, Transaction[]>();

    projectTxs.forEach(tx => {
      const numKey = (tx.numeroControl || tx.invoiceNumber || '').trim().toLowerCase();
      if (!numKey) return;
      const key = `${tx.type}:${numKey}`;
      if (!groups.has(key)) {
        groups.set(key, []);
      }
      groups.get(key)!.push(tx);
    });

    const duplicateGroups = Array.from(groups.values()).filter(g => g.length > 1);

    if (duplicateGroups.length === 0) {
      toast({ title: "Sin Facturas Repetidas", description: "No se encontraron facturas duplicadas en este proyecto." });
      return;
    }

    const totalDuplicatesCount = duplicateGroups.reduce((acc, g) => acc + (g.length - 1), 0);

    if (confirm(`Se encontraron ${duplicateGroups.length} factura(s) con registros divididos/repetidos (${totalDuplicatesCount} duplicados).\n\n¿Desea UNIFICAR todos los productos y montos en la factura principal y eliminar los registros repetidos?`)) {
      duplicateGroups.forEach(group => {
        // Sort: main entity first (not global_inventory transfer), oldest date first
        group.sort((a, b) => {
          const aIsTransfer = a.entityId === 'global_inventory' || a.entityName?.toLowerCase().includes('traslado');
          const bIsTransfer = b.entityId === 'global_inventory' || b.entityName?.toLowerCase().includes('traslado');
          if (aIsTransfer && !bIsTransfer) return 1;
          if (!aIsTransfer && bIsTransfer) return -1;
          return new Date(a.issueDate).getTime() - new Date(b.issueDate).getTime();
        });

        const primaryTx = group[0];
        const extraTxs = group.slice(1);

        let mergedItems = [...(primaryTx.items || [])];

        extraTxs.forEach(tx => {
          (tx.items || []).forEach(item => {
            const cleanCode = (item.code || '').trim().toLowerCase();
            const cleanDesc = (item.description || '').trim().toLowerCase();

            const existingIdx = mergedItems.findIndex(mi => 
              (cleanCode && cleanCode !== 's/c' && (mi.code || '').trim().toLowerCase() === cleanCode) ||
              ((mi.description || '').trim().toLowerCase() === cleanDesc)
            );

            if (existingIdx >= 0) {
              const old = mergedItems[existingIdx];
              const newQty = (old.quantity || 0) + (item.quantity || 0);
              mergedItems[existingIdx] = {
                ...old,
                quantity: newQty,
                lineTotal: newQty * (old.unitPrice || item.unitPrice || 0)
              };
            } else {
              mergedItems.push({ ...item });
            }
          });
        });

        const newSubtotal = Number(mergedItems.reduce((sum, i) => sum + (i.lineTotal || 0), 0).toFixed(2));
        const mergedTotals = computeElSalvadorDteTotals(
          primaryTx.documentType,
          newSubtotal,
          primaryTx.retentionAmount || 0,
          primaryTx.perceptionAmount || 0
        );

        updateTransaction(db, primaryTx.id, {
          items: mergedItems,
          subtotal: mergedTotals.subtotal,
          taxAmount: mergedTotals.taxAmount,
          totalAmount: mergedTotals.totalAmount,
          costBasis: mergedTotals.totalAmount
        });

        extraTxs.forEach(tx => {
          deleteTransaction(db, tx.id);
        });
      });

      toast({
        title: "Facturas Unificadas Exitosamente",
        description: `Los productos y montos fueron integrados en la factura principal y se eliminaron ${totalDuplicatesCount} registro(s) repetidos.`,
      });
    }
  };

  // Licitación / Orden de Compra (Word o PDF) con IA - Handlers
  const populateFormFromTenderData = async (data: AiTenderParserOutput) => {
    const tenderItems: ProjectProduct[] = (data.items || []).map((it, idx) => {
      const qty = Number(it.quantity) || 1
      let up = Number(it.unitPrice) || 0
      if (up === 0 && Number(it.lineTotal) > 0) {
        up = Number((Number(it.lineTotal) / qty).toFixed(4))
      }
      return {
        code: cleanString(it.code) || `Renglón ${idx + 1}`,
        description: cleanString(it.description) || `Producto Renglón ${idx + 1}`,
        quantity: qty,
        unitPrice: up,
        unit: it.unit || 'Unidad',
      }
    })

    const itemsSum = Number(tenderItems.reduce((acc, it) => acc + (it.quantity * it.unitPrice), 0).toFixed(2))
    const calculatedBudget = Number(data.totalBudget) > 0 ? Number(data.totalBudget) : itemsSum

    let matchedCustId = newProject.customerId || ''
    if (data.customerName) {
      const cust = entities.find(e => e.type === 'customer' && 
        (cleanStringLower(e.name).includes(cleanStringLower(data.customerName)) ||
         cleanStringLower(data.customerName).includes(cleanStringLower(e.name)))
      )
      if (cust) {
        matchedCustId = cust.id
      } else {
        try {
          matchedCustId = await addEntity(db, {
            name: data.customerName.trim(),
            type: 'customer',
            isGranContribuyente: true,
          })
        } catch (err) {
          console.warn('No se pudo crear cliente automáticamente:', err)
        }
      }
    }
    if (!matchedCustId) {
      const fallbackCust = entities.find(e => e.type === 'customer')
      if (fallbackCust) matchedCustId = fallbackCust.id
    }

    setNewProject(prev => ({
      ...prev,
      name: data.projectName || prev.name || `Orden de Compra ${data.purchaseOrder || ''}`.trim() || 'Nuevo Proyecto OC',
      purchaseOrder: data.purchaseOrder || prev.purchaseOrder || `OC-${new Date().getFullYear()}`,
      targetSaleAmount: calculatedBudget || prev.targetSaleAmount || 0,
      customerId: matchedCustId,
      warrantyStartDate: prev.warrantyStartDate || new Date().toISOString().split('T')[0],
      warrantyMonths: Number(data.warrantyMonths) || prev.warrantyMonths || 12,
      deliveryDeadline: data.deliveryDeadline || prev.deliveryDeadline || '',
      deliveryAddress: data.deliveryAddress || prev.deliveryAddress || '',
      paymentTerms: data.paymentTerms || prev.paymentTerms || '',
      orderRequirements: data.orderRequirements || data.summary || prev.orderRequirements || '',
    }))
    if (tenderItems.length > 0) {
      setNewProjectProducts(tenderItems)
    }
  }

  const processTenderFile = async (file: File, autoFillForm = false) => {
    const fileNameLower = file.name.toLowerCase()
    const isWord = fileNameLower.endsWith('.docx') || fileNameLower.endsWith('.doc') ||
      file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      file.type === 'application/msword'
    const isPdf = file.type === 'application/pdf' || fileNameLower.endsWith('.pdf')

    if (!isWord && !isPdf) {
      toast({
        title: 'Formato no válido',
        description: 'Por favor suba un archivo en formato Word (.docx / .doc) [Prioridad] o PDF.',
        variant: 'destructive',
      })
      return
    }

    try {
      setIsAnalyzingTender(true)
      let dataUri = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = (ev) => resolve(ev.target?.result as string)
        reader.onerror = reject
        reader.readAsDataURL(file)
      })

      // Normalizar el encabezado MIME si Windows devuelve application/octet-stream o vacío para .docx/.doc
      if (isWord && dataUri.includes('base64,')) {
        const base64Part = dataUri.split('base64,')[1]
        const mime = fileNameLower.endsWith('.doc')
          ? 'application/msword'
          : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        dataUri = `data:${mime};base64,${base64Part}`
      } else if (isPdf && dataUri.includes('base64,')) {
        const base64Part = dataUri.split('base64,')[1]
        dataUri = `data:application/pdf;base64,${base64Part}`
      }

      setTenderFile({ name: file.name, dataUri, size: file.size })

      const resp = await aiTenderParser({
        pdfDataUri: dataUri,
        documentName: file.name,
      })

      if (!resp.success || !resp.data) {
        throw new Error(resp.error || 'No se pudieron extraer los datos de la Orden de Compra.')
      }

      setTenderParsedData(resp.data)

      // Si el modal de Nuevo Proyecto está abierto o se pidió autoFillForm, sincronizar el formulario de inmediato
      if (isProjectDialogOpen || autoFillForm) {
        await populateFormFromTenderData(resp.data)
      }

      toast({
        title: isWord ? 'Orden de Compra (Word) Analizada con Éxito' : 'Orden de Compra (PDF) Analizada con Éxito',
        description: `Se extrajeron ${resp.data.items?.length || 0} renglones y los requisitos de "${resp.data.projectName || file.name}".`,
      })
    } catch (err: any) {
      console.error('Error analizando licitación/OC:', err)
      toast({
        title: 'Error al Procesar el Archivo Word / PDF',
        description: err.message || 'No se pudo leer el archivo Word o PDF de la Orden de Compra.',
        variant: 'destructive',
      })
    } finally {
      setIsAnalyzingTender(false)
    }
  }

  const handleTenderPdfUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    await processTenderFile(file)
    if (e.target) e.target.value = ''
  }

  const handleTenderDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDraggingTender(false)
    const file = e.dataTransfer.files?.[0]
    if (!file) return
    await processTenderFile(file)
  }

  const uploadTenderDocInBackground = (projectId: string, fileObj: { name: string; dataUri: string; size: number }) => {
    if (!storage || !projectId || !fileObj) return
    ;(async () => {
      try {
        const finalName = fileObj.name || `Orden_Compra_${Date.now()}.docx`
        const isWordFile = finalName.toLowerCase().endsWith('.docx') || finalName.toLowerCase().endsWith('.doc')
        const storageRef = ref(storage, `projects/${projectId}/documents/${Date.now()}_${finalName}`)
        await uploadString(storageRef, fileObj.dataUri, 'data_url')
        const downloadURL = await getDownloadURL(storageRef)
        addDocumentToProject(db, projectId, {
          name: finalName,
          type: isWordFile ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/pdf',
          size: fileObj.size,
          data: downloadURL,
        })
      } catch (stErr) {
        console.warn('No se pudo subir documento adjunto en segundo plano:', stErr)
      }
    })()
  }

  const handleApplyTenderToProject = async (mode: 'direct' | 'form' = 'direct') => {
    if (!tenderParsedData) return

    const tenderItems: ProjectProduct[] = (tenderParsedData.items || []).map((it, idx) => {
      const qty = Number(it.quantity) || 1
      let up = Number(it.unitPrice) || 0
      if (up === 0 && Number(it.lineTotal) > 0) {
        up = Number((Number(it.lineTotal) / qty).toFixed(4))
      }
      return {
        code: cleanString(it.code) || `Renglón ${idx + 1}`,
        description: cleanString(it.description) || `Producto Renglón ${idx + 1}`,
        quantity: qty,
        unitPrice: up,
        unit: it.unit || 'Unidad',
      }
    })

    const itemsSum = Number(tenderItems.reduce((acc, it) => acc + (it.quantity * it.unitPrice), 0).toFixed(2))
    const calculatedBudget = Number(tenderParsedData.totalBudget) > 0 ? Number(tenderParsedData.totalBudget) : itemsSum

    if (mode === 'form') {
      setIsSavingTenderProject(true)
      try {
        await populateFormFromTenderData(tenderParsedData)
        setEditingProject(null)
        setIsTenderModalOpen(false)
        setIsProjectDialogOpen(true)
        toast({
          title: 'Requisitos cargados en el formulario',
          description: 'Revise los datos extraídos del Word/PDF y presione "Crear Proyecto".',
        })
      } finally {
        setIsSavingTenderProject(false)
      }
      return
    }

    setIsSavingTenderProject(true)
    try {
      if (tenderTargetProjectId === 'new' || !tenderTargetProjectId) {
        let matchedCustId = ''
        let matchedCustName = tenderParsedData.customerName?.trim() || 'Institución / Cliente OC'

        if (tenderParsedData.customerName) {
          const cust = entities.find(e => e.type === 'customer' && 
            (cleanStringLower(e.name).includes(cleanStringLower(tenderParsedData.customerName)) ||
             cleanStringLower(tenderParsedData.customerName).includes(cleanStringLower(e.name)))
          )
          if (cust) {
            matchedCustId = cust.id
            matchedCustName = cust.name
          } else {
            try {
              matchedCustId = await addEntity(db, {
                name: matchedCustName,
                type: 'customer',
                isGranContribuyente: true,
              })
            } catch (e) {
              console.warn('No se pudo crear entidad cliente automáticamente:', e)
            }
          }
        }

        if (!matchedCustId) {
          const fallbackCust = entities.find(e => e.type === 'customer')
          if (fallbackCust) {
            matchedCustId = fallbackCust.id
            matchedCustName = fallbackCust.name
          }
        }

        const projectTitle = (tenderParsedData.projectName || `Orden de Compra ${tenderParsedData.purchaseOrder || ''}`).trim() || 'Nuevo Proyecto OC'
        const poNumber = (tenderParsedData.purchaseOrder || `OC-${new Date().getFullYear()}`).trim()

        const createdProjectId = await addProject(db, {
          name: projectTitle,
          purchaseOrder: poNumber,
          targetSaleAmount: Number(calculatedBudget) || 0,
          customerId: matchedCustId || 'institucional',
          customerName: matchedCustName,
          expectedProducts: tenderItems,
          status: 'active',
          warrantyStartDate: new Date().toISOString().split('T')[0],
          warrantyMonths: Number(tenderParsedData.warrantyMonths) || 12,
          deliveryDeadline: tenderParsedData.deliveryDeadline || null,
          deliveryAddress: tenderParsedData.deliveryAddress || null,
          paymentTerms: tenderParsedData.paymentTerms || null,
          orderRequirements: tenderParsedData.orderRequirements || tenderParsedData.summary || null,
        })

        // Cerrar ambos modales de inmediato y seleccionar el proyecto recién creado (sin bloquear por Storage)
        if (createdProjectId) {
          setSelectedProjectId(createdProjectId)
          setProjectFilterTab('active')
          if (tenderFile) {
            uploadTenderDocInBackground(createdProjectId, tenderFile)
          }
        }

        setNewProject({ name: '', purchaseOrder: '', targetSaleAmount: 0, customerId: '', warrantyStartDate: '', warrantyMonths: 0, deliveryDeadline: '', deliveryAddress: '', paymentTerms: '', orderRequirements: '' })
        setNewProjectProducts([])
        setEditingProject(null)
        setIsTenderModalOpen(false)
        setIsProjectDialogOpen(false)

        toast({
          title: '✅ Proyecto Creado Exitosamente',
          description: `Se creó "${projectTitle}" (${poNumber}) con ${tenderItems.length} renglones y sus requisitos de la OC.`,
        })
      } else {
        const targetProj = projects.find(p => p.id === tenderTargetProjectId)
        if (!targetProj) return

        const updatedProducts = [...(targetProj.expectedProducts || [])]
        tenderItems.forEach(newItem => {
          const existingIdx = updatedProducts.findIndex(ep => cleanStringLower(ep.code) === cleanStringLower(newItem.code))
          if (existingIdx >= 0) {
            updatedProducts[existingIdx] = newItem
          } else {
            updatedProducts.push(newItem)
          }
        })

        updateProject(db, targetProj.id, {
          expectedProducts: updatedProducts,
          targetSaleAmount: Number(tenderParsedData.totalBudget) || targetProj.targetSaleAmount,
          deliveryDeadline: tenderParsedData.deliveryDeadline || targetProj.deliveryDeadline || null,
          deliveryAddress: tenderParsedData.deliveryAddress || targetProj.deliveryAddress || null,
          paymentTerms: tenderParsedData.paymentTerms || targetProj.paymentTerms || null,
          orderRequirements: tenderParsedData.orderRequirements || targetProj.orderRequirements || null,
        })

        if (tenderFile) {
          uploadTenderDocInBackground(targetProj.id, tenderFile)
        }

        setSelectedProjectId(targetProj.id)
        setIsTenderModalOpen(false)
        setIsProjectDialogOpen(false)
        toast({
          title: 'Orden de Compra vinculada al proyecto',
          description: `Se actualizaron ${updatedProducts.length} renglones y requisitos en ${targetProj.name}.`,
        })
      }
    } catch (err: any) {
      console.error('Error aplicando Orden de Compra al proyecto:', err)
      toast({
        title: 'Error al crear o actualizar proyecto',
        description: err.message || 'No se pudo guardar el proyecto en la base de datos.',
        variant: 'destructive',
      })
    } finally {
      setIsSavingTenderProject(false)
    }
  }

  const handleRunTenderAudit = async () => {
    if (!currentProject) return

    try {
      setIsAuditingTender(true)
      setIsAuditModalOpen(true)
      setAuditResult(null)

      const projectTxs = transactions.filter(t => t.projectId === currentProject.id && !t.isVoided)
      
      const summaryProgress = (currentProject.expectedProducts || []).map(ep => {
        const remissionItems = projectTxs.filter(t => t.type === 'remission').flatMap(t => t.items || []).filter(i => {
          const match = getMatchingExpectedProduct(i, currentProject.expectedProducts)
          return match && (match.code === ep.code || match.description === ep.description)
        })
        const deliveredQty = remissionItems.reduce((acc, curr) => acc + (curr?.quantity || 0), 0)

        const saleItems = projectTxs.filter(t => t.type === 'sale').flatMap(t => t.items || []).filter(i => {
          const match = getMatchingExpectedProduct(i, currentProject.expectedProducts)
          return match && (match.code === ep.code || match.description === ep.description)
        })
        const invoicedQty = saleItems.reduce((acc, curr) => acc + (curr?.quantity || 0), 0)

        const purchaseItems = projectTxs.filter(t => t.type === 'purchase').flatMap(t => t.items || []).filter(i => {
          const match = getMatchingExpectedProduct(i, currentProject.expectedProducts)
          return match && (match.code === ep.code || match.description === ep.description)
        })
        const purchasedQty = purchaseItems.reduce((acc, curr) => acc + (curr?.quantity || 0), 0)

        return {
          code: ep.code,
          description: ep.description,
          contractQty: ep.quantity,
          purchasedQty,
          deliveredQty,
          invoicedQty,
          pendingDeliverQty: Math.max(0, ep.quantity - deliveredQty),
        }
      })

      const resp = await aiTenderAuditor({
        projectName: currentProject.name,
        purchaseOrder: currentProject.purchaseOrder,
        customerName: currentProject.customerName,
        expectedProducts: currentProject.expectedProducts,
        summaryProgress,
      })

      if (!resp.success || !resp.data) {
        throw new Error(resp.error || 'No se pudo generar la auditoría.')
      }

      setAuditResult(resp.data)
    } catch (err: any) {
      console.error('Error al auditar licitación:', err)
      toast({
        title: 'Error en Auditoría IA',
        description: err.message || 'No se pudo procesar la auditoría.',
        variant: 'destructive',
      })
    } finally {
      setIsAuditingTender(false)
    }
  }

  // Interpretación semántica de facturas de proveedor contra ítems de la Orden de Compra con IA (Gemini)
  const runAiInvoiceInterpretation = async (rawItems: any[], proj: Project | undefined) => {
    if (!proj || !proj.expectedProducts || proj.expectedProducts.length === 0 || !rawItems || rawItems.length === 0) return

    try {
      setIsMatchingInvoiceAI(true)
      const resp = await aiInvoiceProjectMatcher({
        projectName: proj.name,
        purchaseOrder: proj.purchaseOrder,
        customInstructions: proj.aiInstructions || undefined,
        expectedProducts: proj.expectedProducts.map(ep => ({
          code: ep.code,
          description: ep.description,
          quantity: ep.quantity,
          unitPrice: ep.unitPrice,
          unit: ep.unit,
        })),
        invoiceItems: rawItems.map((it, idx) => ({
          index: idx,
          code: it.code || '',
          description: it.description || '',
          quantity: Number(it.quantity) || 1,
          unitPrice: Number(it.unitPrice) || 0,
          lineTotal: Number(it.lineTotal) || 0,
        })),
      })

      if (resp.success && resp.data) {
        const newMappings: Record<number, string> = {}
        const newReasons: Record<number, string> = {}
        const quantityCorrections: Record<number, { qty: number; unitPrice: number; desc?: string }> = {}

        resp.data.matches.forEach(m => {
          newMappings[m.invoiceItemIndex] = m.matchedProjectCode
          newReasons[m.invoiceItemIndex] = m.reason
          if (m.correctedQuantity && m.correctedQuantity > 0) {
            const origItem = rawItems[m.invoiceItemIndex]
            const origTotal = Number(origItem?.lineTotal) || (Number(origItem?.quantity || 1) * Number(origItem?.unitPrice || 0))
            const calcUnitPrice = m.correctedUnitPrice && m.correctedUnitPrice > 0
              ? Number(m.correctedUnitPrice.toFixed(4))
              : Number((origTotal / m.correctedQuantity).toFixed(4))
            quantityCorrections[m.invoiceItemIndex] = {
              qty: m.correctedQuantity,
              unitPrice: calcUnitPrice,
              desc: m.correctedDescription || undefined,
            }
          }
        })

        // Si las reglas del proyecto indicaron conversión de cajas/empaques a unidades, aplicarlo en la vista previa
        if (Object.keys(quantityCorrections).length > 0) {
          setMappedData(prev => {
            if (!prev || !prev.items) return prev
            const updatedItems = prev.items.map((it, idx) => {
              const corr = quantityCorrections[idx]
              if (!corr) return it
              return {
                ...it,
                quantity: corr.qty,
                unitPrice: corr.unitPrice,
                description: corr.desc || it.description,
              }
            })
            return { ...prev, items: updatedItems }
          })
          toast({
            title: "📦 Conversión de empaque aplicada por IA",
            description: `Se ajustaron ${Object.keys(quantityCorrections).length} línea(s) a unidades reales según las reglas del proyecto (conservando el total exacto).`,
          })
        }

        // Rellenar cualquier índice faltante con el primer renglón de la OC
        rawItems.forEach((_, idx) => {
          if (!newMappings[idx]) {
            newMappings[idx] = proj.expectedProducts[0].code
          }
        })

        setItemMappings(newMappings)
        setAiMatchReasons(newReasons)
        setAiUnificationSummary(resp.data.unificationSummary || '')
      }
    } catch (e) {
      console.warn('No se pudo completar la interpretación IA de ítems:', e)
    } finally {
      setIsMatchingInvoiceAI(false)
    }
  }

  // Fusionar múltiples productos de la factura del proveedor en 1 sola línea del ítem de la Orden de Compra
  const handleMergeUnifiedInvoiceRows = () => {
    if (!mappedData || !mappedData.items || !currentProject) return

    const grouped = new Map<string, { items: any[]; indices: number[] }>()
    const unmappedRows: any[] = []

    mappedData.items.forEach((it, idx) => {
      const code = itemMappings[idx] || getMatchingExpectedProduct(it, currentProject.expectedProducts)?.code || '__UNMATCHED__'
      if (code === '__UNMATCHED__') {
        unmappedRows.push(it)
      } else {
        if (!grouped.has(code)) {
          grouped.set(code, { items: [], indices: [] })
        }
        grouped.get(code)!.items.push(it)
        grouped.get(code)!.indices.push(idx)
      }
    })

    const mergedItems: any[] = []
    const newMappings: Record<number, string> = {}
    const newReasons: Record<number, string> = {}

    grouped.forEach((group, ocCode) => {
      const ep = currentProject.expectedProducts.find(p => cleanStringLower(p.code) === cleanStringLower(ocCode))
      if (group.items.length === 1 && currentProject.expectedProducts.length > 1) {
        const single = group.items[0]
        const newIdx = mergedItems.length
        mergedItems.push(single)
        newMappings[newIdx] = ocCode
        newReasons[newIdx] = `Vinculado a ${ocCode}`
      } else {
        // Unificar todos los productos de este grupo en 1 sola línea del ítem de la OC
        const totalCost = Number(
          group.items.reduce((sum, it) => sum + (Number(it.lineTotal) || (Number(it.quantity) || 1) * (Number(it.unitPrice) || 0)), 0).toFixed(2)
        )
        const targetQty = ep?.quantity || 1
        const subDescriptions = group.items
          .map(it => `${it.quantity || 1}x ${cleanString(it.description)}`)
          .join(' + ')
        const unifiedDesc = ep
          ? `${ep.description} [Unificado (${group.items.length} prods): ${subDescriptions}]`
          : `Lote Unificado (${group.items.length} prods): ${subDescriptions}`

        const newIdx = mergedItems.length
        mergedItems.push({
          code: ep?.code || ocCode,
          description: unifiedDesc,
          quantity: targetQty,
          unitPrice: Number((totalCost / targetQty).toFixed(4)),
          lineTotal: totalCost,
        })
        newMappings[newIdx] = ep?.code || ocCode
        newReasons[newIdx] = `Unificados ${group.items.length} productos de proveedor en ${ep?.code || ocCode} (Costo total: $${totalCost.toFixed(2)})`
      }
    })

    unmappedRows.forEach(ur => {
      const newIdx = mergedItems.length
      mergedItems.push(ur)
      newMappings[newIdx] = '__UNMATCHED__'
    })

    setMappedData({
      ...mappedData,
      items: mergedItems,
    })
    setItemMappings(newMappings)
    setAiMatchReasons(newReasons)
    toast({
      title: '🔗 Productos Unificados en el Ítem de la OC',
      description: `Los productos del proveedor se consolidaron bajo el renglón de la Orden de Compra conservando el costo exacto.`,
    })
  }

  const stripAccents = (str: string) =>
    (str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

  const resolveProjectProductCode = (rawRef: string | undefined, expectedProducts: ProjectProduct[]): string | undefined => {
    if (!rawRef) return undefined
    const trimmed = rawRef.trim()
    if (!trimmed) return undefined
    if (trimmed === '__UNMATCHED__') return '__UNMATCHED__'

    const norm = stripAccents(trimmed)
    // 1. Código exacto
    const exact = expectedProducts.find(p => stripAccents(p.code) === norm)
    if (exact) return exact.code

    // 2. Referencia numérica de renglón (#1, renglon 1, item 1, "1")
    const numMatch = norm.match(/^(?:#|renglon\s*|item\s*|r-)?(\d+)$/)
    if (numMatch) {
      const oneBasedIdx = parseInt(numMatch[1], 10) - 1
      if (oneBasedIdx >= 0 && oneBasedIdx < expectedProducts.length) {
        return expectedProducts[oneBasedIdx].code
      }
    }

    // 3. Coincidencia parcial en descripción
    if (norm.length >= 4) {
      const byDesc = expectedProducts.find(p => stripAccents(p.description).includes(norm))
      if (byDesc) return byDesc.code
    }

    return trimmed
  }

  // Unificar con IA todas las facturas de compra ya registradas en el proyecto actual contra la OC
  const handleBatchUnifyProjectInvoicesWithAI = async (overrideInstructions?: any) => {
    if (!currentProject || !currentProject.expectedProducts || currentProject.expectedProducts.length === 0) return

    const purchaseTxs = transactions.filter(t => t.projectId === currentProject.id && !t.isVoided && t.type === 'purchase')
    if (purchaseTxs.length === 0) {
      toast({ title: 'Sin facturas de compra', description: 'Este proyecto aún no tiene facturas de compra registradas.' })
      return
    }

    const effectiveInstructions =
      typeof overrideInstructions === 'string' && overrideInstructions.trim()
        ? overrideInstructions.trim()
        : (currentProject.aiInstructions || undefined)

    setIsBatchUnifyingProject(true)
    try {
      const flatKeyToIdx = new Map<string, number>()
      const flatItems: { txId: string; itemIdx: number; code?: string; description: string; quantity: number; unitPrice: number; lineTotal: number }[] = []
      purchaseTxs.forEach(tx => {
        ;(tx.items || []).forEach((it, itemIdx) => {
          flatKeyToIdx.set(`${tx.id}:${itemIdx}`, flatItems.length)
          flatItems.push({
            txId: tx.id,
            itemIdx,
            code: it.code,
            description: it.description,
            quantity: it.quantity,
            unitPrice: it.unitPrice,
            lineTotal: it.lineTotal,
          })
        })
      })

      if (flatItems.length === 0) return

      const matchMap = new Map<number, { code: string; qty?: number | null; unitPrice?: number | null; desc?: string | null }>()

      if (currentProject.expectedProducts.length === 1 && !effectiveInstructions) {
        const singleCode = currentProject.expectedProducts[0].code
        flatItems.forEach((_, idx) => matchMap.set(idx, { code: singleCode }))
      } else {
        // Procesar en bloques de hasta 60 ítems para evitar timeouts o recortes en proyectos con muchos JSONs
        const CHUNK_SIZE = 60
        for (let offset = 0; offset < flatItems.length; offset += CHUNK_SIZE) {
          const chunk = flatItems.slice(offset, offset + CHUNK_SIZE)
          const resp = await aiInvoiceProjectMatcher({
            projectName: currentProject.name,
            purchaseOrder: currentProject.purchaseOrder,
            customInstructions: effectiveInstructions,
            expectedProducts: currentProject.expectedProducts,
            invoiceItems: chunk.map((fi, localIdx) => ({
              index: offset + localIdx,
              code: fi.code || '',
              description: fi.description,
              quantity: fi.quantity,
              unitPrice: fi.unitPrice,
              lineTotal: fi.lineTotal,
            })),
          })

          if (resp.success && resp.data) {
            resp.data.matches.forEach(m => {
              matchMap.set(m.invoiceItemIndex, {
                code: m.matchedProjectCode,
                qty: m.correctedQuantity,
                unitPrice: m.correctedUnitPrice,
                desc: m.correctedDescription,
              })
            })
          } else if (!resp.success) {
            throw new Error(resp.error || 'No se pudo completar la interpretación IA.')
          }
        }
      }

      // Guardar cada factura actualizada en Firestore esperando las promesas reales
      await Promise.all(
        purchaseTxs.map(tx => {
          const updatedTxItems = (tx.items || []).map((it, itemIdx) => {
            const flatIdx = flatKeyToIdx.get(`${tx.id}:${itemIdx}`) ?? -1
            const matchInfo = flatIdx >= 0 ? matchMap.get(flatIdx) : undefined
            const hasQtyFix = matchInfo?.qty && matchInfo.qty > 0
            const finalQty = hasQtyFix ? Number(matchInfo.qty) : it.quantity
            const finalUnitPrice = hasQtyFix
              ? (matchInfo.unitPrice && matchInfo.unitPrice > 0
                  ? Number(matchInfo.unitPrice.toFixed(4))
                  : Number((Number(it.lineTotal) / finalQty).toFixed(4)))
              : it.unitPrice
            return {
              ...it,
              quantity: finalQty,
              unitPrice: finalUnitPrice,
              description: matchInfo?.desc ? matchInfo.desc : it.description,
              matchedProductCode: matchInfo?.code || it.matchedProductCode || currentProject.expectedProducts[0].code,
            }
          })
          return updateTransaction(db, tx.id, { items: updatedTxItems })
        })
      )

      toast({
        title: '✅ Facturas Unificadas y Guardadas en Firestore',
        description: `Se actualizaron ${flatItems.length} productos en ${purchaseTxs.length} factura(s) de proveedor.`,
      })
    } catch (err: any) {
      console.error('Error unificando facturas del proyecto:', err)
      toast({
        title: 'Error en Unificación IA',
        description: err.message || 'No se pudieron unificar las facturas.',
        variant: 'destructive',
      })
    } finally {
      setIsBatchUnifyingProject(false)
    }
  }

  // Auto-scroll chat to bottom
  React.useEffect(() => {
    if (isProjectChatOpen) {
      setTimeout(() => {
        chatMessagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
      }, 60)
    }
  }, [isProjectChatOpen, currentProject?.aiChatHistory, pendingUserChatMsg, isSendingChatMessage])

  // Ejecuta una acción de corrección propuesta por el Copiloto IA sobre Firestore
  const applySingleChatAction = async (action: ProjectChatAction): Promise<{ ok: boolean; affectedCount: number }> => {
    const freshProject = useLedgerStore.getState().projects.find(p => p.id === selectedProjectId) || currentProject
    const freshTxs = useLedgerStore.getState().transactions.filter(t => t.projectId === selectedProjectId && !t.isVoided)
    if (!freshProject || action.applied) return { ok: false, affectedCount: 0 }

    const expectedProds = freshProject.expectedProducts || []

    // 1. Corregir un ítem específico de una factura
    if (action.type === 'update_invoice_item') {
      let targetTx = action.transactionId ? freshTxs.find(t => t.id === action.transactionId) : undefined
      if (!targetTx && action.invoiceNumber) {
        const needle = stripAccents(action.invoiceNumber)
        targetTx = freshTxs.find(t =>
          (t.invoiceNumber && stripAccents(t.invoiceNumber).includes(needle)) ||
          (t.numeroControl && stripAccents(t.numeroControl).includes(needle))
        )
      }
      if (!targetTx && action.entityName) {
        const supNeedle = stripAccents(action.entityName)
        targetTx = freshTxs.find(t => stripAccents(t.entityName || '').includes(supNeedle))
      }
      if (!targetTx || !targetTx.items || targetTx.items.length === 0) {
        return { ok: false, affectedCount: 0 }
      }

      let targetIdx = action.itemIndex ?? 0
      if (!targetTx.items[targetIdx] && action.originalDescription) {
        const descNeedle = stripAccents(action.originalDescription).slice(0, 20)
        const foundIdx = targetTx.items.findIndex(it => stripAccents(it.description || '').includes(descNeedle))
        if (foundIdx >= 0) targetIdx = foundIdx
      }
      if (!targetTx.items[targetIdx]) {
        return { ok: false, affectedCount: 0 }
      }

      const resolvedMatchCode = resolveProjectProductCode(action.newMatchedProductCode, expectedProds)

      const updatedItems = targetTx.items.map((it, idx) => {
        if (idx !== targetIdx) return it
        const finalLineTotal = action.newLineTotal !== undefined && action.newLineTotal !== null && action.newLineTotal > 0
          ? Number(action.newLineTotal)
          : Number(it.lineTotal)
        const finalQty = action.newQuantity !== undefined && action.newQuantity !== null && action.newQuantity > 0
          ? Number(action.newQuantity)
          : (action.quantityMultiplier && action.quantityMultiplier > 0
              ? Number((Number(it.quantity) * Number(action.quantityMultiplier)).toFixed(4))
              : Number(it.quantity))
        const finalUnitPrice = action.newUnitPrice !== undefined && action.newUnitPrice !== null && action.newUnitPrice > 0
          ? Number(action.newUnitPrice)
          : (finalQty > 0 ? Number((finalLineTotal / finalQty).toFixed(4)) : Number(it.unitPrice))

        return {
          ...it,
          description: action.newDescription ? action.newDescription : it.description,
          quantity: finalQty,
          unitPrice: finalUnitPrice,
          lineTotal: finalLineTotal,
          matchedProductCode: resolvedMatchCode ? resolvedMatchCode : (it.matchedProductCode || undefined),
        }
      })

      await updateTransaction(db, targetTx.id, { items: updatedItems })
      return { ok: true, affectedCount: 1 }
    }

    // 2. Corrección/Vinculación en lote sobre TODAS las facturas coincidentes (insensible a tildes y soporta comas)
    if (action.type === 'bulk_update_invoices') {
      const keywords = (action.keywordFilter || '')
        .split(/[,;|]+/)
        .map(k => stripAccents(k))
        .filter(Boolean)
      const supKw = stripAccents(action.supplierFilter || '')
      const mult = action.quantityMultiplier && action.quantityMultiplier > 0 ? Number(action.quantityMultiplier) : null
      const resolvedTargetCode = resolveProjectProductCode(action.newMatchedProductCode, expectedProds)

      if (keywords.length === 0 && !supKw) return { ok: false, affectedCount: 0 }

      let totalModifiedItems = 0
      const purchaseTxs = freshTxs.filter(t => t.type === 'purchase')

      for (const tx of purchaseTxs) {
        if (supKw && !stripAccents(tx.entityName || '').includes(supKw)) continue
        let txChanged = false
        const updatedItems = (tx.items || []).map(it => {
          const descNorm = stripAccents(it.description || '')
          const codeNorm = stripAccents(it.code || '')
          const matchesKw =
            keywords.length === 0 ||
            keywords.some(kw => descNorm.includes(kw) || codeNorm.includes(kw))
          if (!matchesKw) return it

          txChanged = true
          totalModifiedItems++
          let newQty = Number(it.quantity) || 1
          let newUnitPrice = Number(it.unitPrice) || 0
          let newDesc = it.description
          const lineTotal = Number(it.lineTotal) || Number((newQty * newUnitPrice).toFixed(2))

          if (mult && mult !== 1) {
            const origQty = newQty
            newQty = Number((origQty * mult).toFixed(4))
            newUnitPrice = newQty > 0 ? Number((lineTotal / newQty).toFixed(4)) : newUnitPrice
            if (!newDesc.includes('[Corregido:')) {
              newDesc = `${newDesc} [Corregido: ${origQty} x ${mult} = ${newQty} u]`
            }
          }

          return {
            ...it,
            quantity: newQty,
            unitPrice: newUnitPrice,
            lineTotal,
            description: newDesc,
            matchedProductCode: resolvedTargetCode ? resolvedTargetCode : (it.matchedProductCode || undefined),
          }
        })

        if (txChanged) {
          await updateTransaction(db, tx.id, { items: updatedItems })
        }
      }

      return { ok: totalModifiedItems > 0, affectedCount: totalModifiedItems }
    }

    // 3. Modificar o eliminar un renglón oficial de la OC (expectedProducts)
    if (action.type === 'update_expected_product' && action.productCode) {
      const resolvedCode = resolveProjectProductCode(action.productCode, expectedProds) || action.productCode
      const targetCodeNorm = stripAccents(resolvedCode)
      const exists = expectedProds.some(p => stripAccents(p.code) === targetCodeNorm)
      if (!exists) return { ok: false, affectedCount: 0 }

      let updatedProducts: ProjectProduct[]
      if (action.deleteProduct) {
        updatedProducts = expectedProds.filter(p => stripAccents(p.code) !== targetCodeNorm)
      } else {
        updatedProducts = expectedProds.map(p => {
          if (stripAccents(p.code) !== targetCodeNorm) return p
          return {
            ...p,
            description: action.newDescription ? action.newDescription : p.description,
            quantity: action.newQuantity !== undefined && action.newQuantity !== null ? Number(action.newQuantity) : p.quantity,
            unitPrice: action.newUnitPrice !== undefined && action.newUnitPrice !== null ? Number(action.newUnitPrice) : p.unitPrice,
          }
        })
      }

      const newTotal = Number(
        updatedProducts
          .filter(p => !p.parentCode)
          .reduce((acc, p) => acc + ((Number(p.quantity) || 0) * (Number(p.unitPrice) || 0)), 0)
          .toFixed(2)
      )

      await updateProject(db, freshProject.id, {
        expectedProducts: updatedProducts,
        ...(newTotal > 0 ? { targetSaleAmount: newTotal } : {}),
      })
      return { ok: true, affectedCount: 1 }
    }

    // 4. Vincular insumos de bodega específicos a un renglón padre
    if (action.type === 'link_kit_components' && action.parentCode && action.childCodes && action.childCodes.length > 0) {
      const resolvedParent = resolveProjectProductCode(action.parentCode, expectedProds) || action.parentCode
      const resolvedChildren = action.childCodes
        .map(c => resolveProjectProductCode(c, expectedProds) || c)
        .filter(c => c && c !== resolvedParent)
      if (resolvedChildren.length === 0) return { ok: false, affectedCount: 0 }
      await handleLinkItemsToParent(resolvedChildren, resolvedParent, false)
      return { ok: true, affectedCount: resolvedChildren.length }
    }

    return { ok: false, affectedCount: 0 }
  }

  const handleSendProjectChatMessage = async (textToSend?: string) => {
    const text = (textToSend || chatMessageInput).trim()
    if (!text || !currentProject || isSendingChatMessage) return

    const userMsg: ProjectChatMessage = {
      id: `msg-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
      sender: 'user',
      text,
      timestamp: new Date().toISOString(),
    }

    const currentHistory = currentProject.aiChatHistory || []
    setPendingUserChatMsg(userMsg)
    setChatMessageInput('')
    setIsSendingChatMessage(true)

    try {
      const projectTxsContext = projectTransactions.map(tx => ({
        transactionId: tx.id,
        invoiceNumber: tx.invoiceNumber || 'S/N',
        numeroControl: tx.numeroControl || '',
        issueDate: tx.issueDate || '',
        type: tx.type,
        entityName: tx.entityName || 'Sin nombre',
        totalAmount: Number(tx.totalAmount) || 0,
        items: (tx.items || []).map((it, idx) => ({
          itemIndex: idx,
          code: it.code || '',
          description: it.description || '',
          quantity: Number(it.quantity) || 0,
          unitPrice: Number(it.unitPrice) || 0,
          lineTotal: Number(it.lineTotal) || 0,
          matchedProductCode: it.matchedProductCode || '',
        })),
      }))

      const res = await aiProjectChat({
        projectName: currentProject.name,
        purchaseOrder: currentProject.purchaseOrder,
        customerName: currentProject.customerName,
        targetSaleAmount: currentProject.targetSaleAmount,
        existingInstructions: currentProject.aiInstructions || '',
        expectedProducts: (currentProject.expectedProducts || []).map(ep => ({
          code: ep.code,
          description: ep.description,
          quantity: ep.quantity,
          unitPrice: ep.unitPrice,
          unit: ep.unit,
          parentCode: ep.parentCode,
        })),
        transactions: projectTxsContext,
        chatHistory: currentHistory.slice(-6).map(m => ({
          sender: m.sender,
          text: m.text,
        })),
        userMessage: text,
      })

      if (res.success && res.data) {
        let mappedActions: ProjectChatAction[] | undefined =
          res.data.proposedActions && res.data.proposedActions.length > 0
            ? res.data.proposedActions.map((act, idx) => ({
                id: `act-${Date.now()}-${idx}-${Math.random().toString(36).substr(2, 4)}`,
                type: act.type,
                summary: act.summary,
                transactionId: act.transactionId,
                invoiceNumber: act.invoiceNumber,
                entityName: act.entityName,
                itemIndex: act.itemIndex,
                originalDescription: act.originalDescription,
                originalQuantity: act.originalQuantity,
                originalUnitPrice: act.originalUnitPrice,
                originalLineTotal: act.originalLineTotal,
                originalMatchedProductCode: act.originalMatchedProductCode,
                newDescription: act.newDescription,
                newQuantity: act.newQuantity,
                newUnitPrice: act.newUnitPrice,
                newLineTotal: act.newLineTotal,
                newMatchedProductCode: act.newMatchedProductCode,
                keywordFilter: act.keywordFilter,
                supplierFilter: act.supplierFilter,
                quantityMultiplier: act.quantityMultiplier,
                productCode: act.productCode,
                deleteProduct: act.deleteProduct,
                parentCode: act.parentCode,
                childCodes: act.childCodes,
                applied: false,
              }))
            : undefined

        // Auto-ejecutar acciones inmediatamente si está activado el modo automático
        let totalAutoApplied = 0
        if (autoApplyChatActions && mappedActions && mappedActions.length > 0) {
          const executedActions: ProjectChatAction[] = []
          for (const act of mappedActions) {
            const execRes = await applySingleChatAction(act)
            if (execRes.ok) {
              totalAutoApplied += execRes.affectedCount || 1
              executedActions.push({
                ...act,
                applied: true,
                appliedAt: new Date().toISOString(),
                affectedCount: execRes.affectedCount,
              })
            } else {
              executedActions.push(act)
            }
          }
          mappedActions = executedActions
        }

        const assistantMsg: ProjectChatMessage = {
          id: `msg-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
          sender: 'assistant',
          text: res.data.reply,
          timestamp: new Date().toISOString(),
          isInstruction: res.data.isInstruction,
          actions: mappedActions,
        }

        const finalHistory = [...currentHistory, userMsg, assistantMsg]
        const updates: Partial<Project> = {
          aiChatHistory: finalHistory,
        }

        if (res.data.isInstruction && res.data.updatedInstructions) {
          updates.aiInstructions = res.data.updatedInstructions
          setCustomInstructionsDraft(res.data.updatedInstructions)
        }

        await updateProject(db, currentProject.id, updates)

        if (totalAutoApplied > 0) {
          toast({
            title: `✅ ${totalAutoApplied} cambio(s) aplicados en el proyecto`,
            description: mappedActions?.find(a => a.applied)?.summary || 'El tablero se actualizó en tiempo real.',
          })
        } else if (res.data.isInstruction) {
          const hasPurchases = projectTransactions.some(t => t.type === 'purchase')
          if (autoApplyChatActions && hasPurchases && res.data.updatedInstructions) {
            toast({
              title: "✨ Regla guardada — Aplicando a facturas existentes...",
              description: res.data.detectedRuleSummary || "Actualizando las facturas del proyecto con tu nueva indicación.",
            })
            handleBatchUnifyProjectInvoicesWithAI(res.data.updatedInstructions)
          } else {
            toast({
              title: "✨ Regla guardada en el proyecto",
              description: res.data.detectedRuleSummary || "La IA aplicará esta regla a tus facturas.",
            })
          }
        }
      } else {
        toast({
          title: "Error al consultar con la IA",
          description: res.error || "No se pudo obtener respuesta del copiloto.",
          variant: "destructive",
        })
      }
    } catch (err: any) {
      console.error("Error al enviar mensaje al chat del proyecto:", err)
      toast({
        title: "Error en el chat",
        description: err.message || "Ocurrió un error inesperado al consultar la IA.",
        variant: "destructive",
      })
    } finally {
      setPendingUserChatMsg(null)
      setIsSendingChatMessage(false)
    }
  }

  const handleExecuteChatAction = async (messageId: string, actionId: string) => {
    if (!currentProject || !currentProject.aiChatHistory) return
    const targetMsg = currentProject.aiChatHistory.find(m => m.id === messageId)
    const targetAction = targetMsg?.actions?.find(a => a.id === actionId)
    if (!targetAction || targetAction.applied) return

    const execRes = await applySingleChatAction(targetAction)
    if (!execRes.ok) {
      toast({
        title: "No se encontraron coincidencias",
        description: "No se hallaron facturas o ítems que coincidan con ese criterio.",
        variant: "destructive",
      })
      return
    }

    const updatedHistory = currentProject.aiChatHistory.map(m => {
      if (m.id !== messageId || !m.actions) return m
      return {
        ...m,
        actions: m.actions.map(a =>
          a.id === actionId
            ? { ...a, applied: true, appliedAt: new Date().toISOString(), affectedCount: execRes.affectedCount }
            : a
        ),
      }
    })

    await updateProject(db, currentProject.id, { aiChatHistory: updatedHistory })
    toast({
      title: `✅ Corrección aplicada (${execRes.affectedCount} ítem/s)`,
      description: targetAction.summary,
    })
  }

  const handleExecuteAllChatActions = async (messageId: string) => {
    if (!currentProject || !currentProject.aiChatHistory) return
    const targetMsg = currentProject.aiChatHistory.find(m => m.id === messageId)
    const pendingActions = (targetMsg?.actions || []).filter(a => !a.applied)
    if (pendingActions.length === 0) return

    const appliedMap = new Map<string, number>()
    for (const act of pendingActions) {
      const execRes = await applySingleChatAction(act)
      if (execRes.ok) appliedMap.set(act.id, execRes.affectedCount)
    }

    if (appliedMap.size === 0) return

    const updatedHistory = currentProject.aiChatHistory.map(m => {
      if (m.id !== messageId || !m.actions) return m
      return {
        ...m,
        actions: m.actions.map(a =>
          appliedMap.has(a.id)
            ? { ...a, applied: true, appliedAt: new Date().toISOString(), affectedCount: appliedMap.get(a.id) }
            : a
        ),
      }
    })

    await updateProject(db, currentProject.id, { aiChatHistory: updatedHistory })
    toast({
      title: `✅ ${appliedMap.size} corrección(es) aplicadas`,
      description: "Las facturas y el tablero de cumplimiento se actualizaron al instante.",
    })
  }

  const handleSaveCustomInstructions = async () => {
    if (!currentProject) return
    try {
      await updateProject(db, currentProject.id, {
        aiInstructions: customInstructionsDraft.trim() || undefined,
      })
      setIsEditingInstructions(false)
      toast({
        title: "Reglas actualizadas",
        description: "Se guardaron las indicaciones personalizadas para este proyecto.",
      })
    } catch (e: any) {
      toast({
        title: "Error al guardar reglas",
        description: e.message,
        variant: "destructive",
      })
    }
  }

  const handleClearProjectChat = async () => {
    if (!currentProject) return
    if (!confirm("¿Deseas vaciar el historial de este chat? Las reglas e indicaciones aprendidas se conservarán.")) return
    await updateProject(db, currentProject.id, {
      aiChatHistory: [],
    })
    toast({ title: "Historial de chat vaciado" })
  }

  // AI & Manual Processing Logic...
  const handleProcessData = async (content?: string) => {
    const rawData = content || jsonInput
    if (!rawData.trim()) {
       toast({ title: "Sin datos", description: "Por favor cargue un archivo JSON válido.", variant: "destructive" })
       return
    }
    try {
      setIsProcessing(true)
      setAiMatchReasons({})
      setAiUnificationSummary('')
      const response: AiActionResponse = await aiJsonKeyMapper({ invoiceJsonString: rawData })
      
      if (!response.success) {
        throw new Error(response.error || "Error desconocido en el servicio de IA.");
      }
      
      const result = response.data!;
      
      const docNum = result.invoiceNumber?.trim()
      const ctrlNum = (result as any).numeroControl?.trim()

      if (activeTab === 'purchases' && (docNum || ctrlNum)) {
        const existingTx = transactions.find(t => 
          !t.isVoided && t.type === 'purchase' && (
            (docNum && t.invoiceNumber && t.invoiceNumber.trim().toLowerCase() === docNum.toLowerCase()) ||
            (ctrlNum && t.numeroControl && t.numeroControl.trim().toLowerCase() === ctrlNum.toLowerCase())
          )
        );

        if (existingTx) {
          toast({
            title: "⚠️ Factura de Compra Ya Registrada",
            description: `La factura N° ${docNum || ctrlNum} ya fue ingresada previamente (Proveedor: ${existingTx.entityName || 'Registrado'}). Se ha impedido la carga duplicada.`,
            variant: "destructive"
          });
          setMappedData(null);
          setJsonInput('');
          return;
        }
      }

      setMappedData(result)

      // 1. Sugerir vinculación inicial inmediata y 2. Ejecutar interpretación semántica con IA (Gemini)
      if (currentProject && currentProject.expectedProducts && currentProject.expectedProducts.length > 0 && result.items) {
        const autoMatches = calculateProductMatches(result.items as any, currentProject.expectedProducts)
        setItemMappings(autoMatches)
        // Llamar a la IA en segundo plano para interpretar descripciones de proveedores y unificar con la OC
        runAiInvoiceInterpretation(result.items as any, currentProject)
      } else {
        setItemMappings({})
      }
      
      const isNC = result.documentType === '05' || (result as any).isCreditNote
      const targetRelDoc = result.relatedDocumentNumber?.trim().toLowerCase() || result.invoiceNumber?.trim().toLowerCase()

      if (activeTab === 'voided' || isNC) {
        const found = transactions.find(t => 
          !t.isVoided && (
            (targetRelDoc && t.invoiceNumber && t.invoiceNumber.trim().toLowerCase() === targetRelDoc) ||
            (targetRelDoc && t.numeroControl && t.numeroControl.trim().toLowerCase() === targetRelDoc) ||
            t.id === targetRelDoc
          )
        )
        if (found) {
          setTransactionToVoid(found.id)
          setSelectedCreditNoteTargetTxId(found.id)
          setVoidReason(`Anulación por Nota de Crédito ${result.invoiceNumber || ''}`)
        }
      }

      toast({ 
        title: isNC ? "Nota de Crédito Detectada (Tipo 05)" : "Documento Analizado", 
        description: isNC 
          ? `Nota de Crédito por $${result.totalAmount?.toFixed(2) || '0.00'}${result.relatedDocumentNumber ? `. Modifica al DTE: ${result.relatedDocumentNumber}` : ''}`
          : `Tipo de DTE: ${result.documentType === '03' ? 'Crédito Fiscal (CCF)' : result.documentType === '01' ? 'Factura' : result.documentType || 'Detectado'}` 
      })
    } catch (error: any) {
      console.error("Client Process Error:", error)
      toast({ 
        title: "Error de IA", 
        description: error.message || "Error al procesar el DTE. Verifique su API Key.", 
        variant: "destructive" 
      })
    } finally {
      setIsProcessing(false)
    }
  }

  // Parseo local e instantáneo (0 consumo IA) de múltiples archivos JSON DTE V3 de Hacienda El Salvador
  const parseBulkJsonFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).filter(
      f => f.type === 'application/json' || f.name.toLowerCase().endsWith('.json')
    )
    if (files.length === 0) {
      toast({ title: 'Sin archivos JSON', description: 'Seleccione uno o más archivos .json de DTE.', variant: 'destructive' })
      return
    }

    const seenInBatch = new Set<string>()
    const parsedEntries: BulkJsonEntry[] = []

    for (const file of files) {
      try {
        const text = await file.text()
        const raw = JSON.parse(text)

        const id = raw?.identificacion || {}
        const res = raw?.resumen || {}
        const cuerpo = Array.isArray(raw?.cuerpoDocumento) ? raw.cuerpoDocumento : []

        if (!id || cuerpo.length === 0) {
          parsedEntries.push({
            id: `bulk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            fileName: file.name,
            status: 'error',
            errorReason: 'No tiene estructura DTE V3 (falta identificacion o cuerpoDocumento).',
            selected: false,
            invoiceNumber: '',
            numeroControl: '',
            issueDate: new Date().toISOString().split('T')[0],
            documentType: '03',
            isCreditNote: false,
            supplierName: '',
            items: [],
            subtotal: 0,
            taxAmount: 0,
            retentionAmount: 0,
            perceptionAmount: 0,
            totalAmount: 0,
          })
          continue
        }

        const docNum = String(id.codigoGeneracion || id.numeroControl || '').trim()
        const ctrlNum = String(id.numeroControl || '').trim()
        const docType = String(id.tipoDte || '03').trim()
        const isCreditNote = docType === '05'
        const docRel = Array.isArray(raw?.documentoRelacionado) ? raw.documentoRelacionado[0] : null
        const relatedDocNum = docRel?.codigoGeneracion || docRel?.numeroDocumento
          ? String(docRel.codigoGeneracion || docRel.numeroDocumento).trim()
          : undefined

        const supplierName = String(raw?.emisor?.nombre || 'Proveedor DTE').trim()
        const normSupplier = supplierName.toLowerCase().replace(/\s+/g, ' ').trim()
        const matchedSup = suppliers.find(s => {
          const sn = s.name.toLowerCase().replace(/\s+/g, ' ').trim()
          return sn === normSupplier || sn.includes(normSupplier) || normSupplier.includes(sn)
        })

        const items: TransactionItem[] = cuerpo.map((it: any) => {
          const qty = Number(it?.cantidad) || 1
          const unitPrice = Number(it?.precioUni) || 0
          const vg = Number(it?.ventaGravada)
          const ve = Number(it?.ventaExenta) || 0
          const vns = Number(it?.ventaNoSuj) || 0
          const lineTotal = !Number.isNaN(vg) && vg > 0
            ? vg
            : (ve > 0 ? ve : (vns > 0 ? vns : Number((qty * unitPrice).toFixed(2))))
          return {
            code: it?.codigo != null ? String(it.codigo).trim() : 'S/C',
            description: it?.descripcion != null ? cleanString(String(it.descripcion)) : 'Producto DTE',
            quantity: qty,
            unitPrice,
            lineTotal,
          }
        })

        const ivaTributo = Array.isArray(res.tributos)
          ? res.tributos.find((t: any) => String(t?.codigo) === '20')
          : null

        const sumItems = Number(items.reduce((a, b) => a + b.lineTotal, 0).toFixed(2))
        const totalGravada = Number(res.totalGravada ?? 0) || 0
        const totalExenta = Number(res.totalExenta ?? 0) || 0
        const totalNoSuj = Number(res.totalNoSuj ?? 0) || 0
        const sumResumenParts = Number((totalGravada + totalExenta + totalNoSuj).toFixed(2))

        const subtotal = Number(
          (sumResumenParts > 0 ? sumResumenParts : (res.subTotalVentas ?? res.subTotal ?? sumItems)) || 0
        )
        const rawTax = ivaTributo?.valor ?? res.totalIva
        const taxAmount = rawTax !== undefined && rawTax !== null
          ? (Number(rawTax) || 0)
          : (docType === '03' || docType === '05'
            ? Number((totalGravada > 0 ? totalGravada * 0.13 : subtotal * 0.13).toFixed(2))
            : (docType === '01' ? Number((subtotal - subtotal / 1.13).toFixed(2)) : 0))
        const retentionAmount = Number(res.ivaRete1 ?? 0) || 0
        const perceptionAmount = Number(res.ivaPerci1 ?? 0) || 0
        // En El Salvador: FCF (01) ya incluye 13% IVA en sus líneas (NO se vuelve a sumar taxAmount al total)
        const fallbackTotal = (docType === '03' || docType === '05')
          ? Number((subtotal + taxAmount - retentionAmount + perceptionAmount).toFixed(2))
          : Number((subtotal - retentionAmount + perceptionAmount).toFixed(2))
        const totalAmount = Number(res.totalPagar ?? res.montoTotalOperacion ?? fallbackTotal) || 0

        // Verificar duplicados contra transacciones existentes o dentro del mismo lote
        const docKey = (docNum || ctrlNum).toLowerCase()
        const existsInSystem = transactions.some(t =>
          !t.isVoided && t.type === 'purchase' && (
            (docNum && t.invoiceNumber && t.invoiceNumber.trim().toLowerCase() === docNum.toLowerCase()) ||
            (ctrlNum && t.numeroControl && t.numeroControl.trim().toLowerCase() === ctrlNum.toLowerCase())
          )
        )
        const existsInBatch = docKey ? seenInBatch.has(docKey) : false
        if (docKey) seenInBatch.add(docKey)

        const isDuplicate = existsInSystem || existsInBatch
        const status: BulkJsonEntry['status'] = isDuplicate
          ? 'duplicate'
          : (isCreditNote ? 'credit_note' : 'ready')

        parsedEntries.push({
          id: `bulk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          fileName: file.name,
          status,
          errorReason: existsInSystem
            ? 'Ya existe registrada en el sistema'
            : (existsInBatch ? 'Archivo repetido en este lote' : undefined),
          selected: status === 'ready',
          invoiceNumber: docNum || `DTE-${Date.now()}`,
          numeroControl: ctrlNum,
          issueDate: id.fecEmi ? String(id.fecEmi).trim() : new Date().toISOString().split('T')[0],
          documentType: docType,
          isCreditNote,
          relatedDocumentNumber: relatedDocNum,
          supplierName,
          matchedSupplierId: matchedSup?.id,
          items,
          subtotal,
          taxAmount,
          retentionAmount,
          perceptionAmount,
          totalAmount,
        })
      } catch (err: any) {
        parsedEntries.push({
          id: `bulk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          fileName: file.name,
          status: 'error',
          errorReason: 'Archivo JSON corrupto o ilegible.',
          selected: false,
          invoiceNumber: '',
          numeroControl: '',
          issueDate: new Date().toISOString().split('T')[0],
          documentType: '03',
          isCreditNote: false,
          supplierName: '',
          items: [],
          subtotal: 0,
          taxAmount: 0,
          retentionAmount: 0,
          perceptionAmount: 0,
          totalAmount: 0,
        })
      }
    }

    setBulkItems(prev => [...prev, ...parsedEntries])
    setLastBulkSavedCount(0)
    const readyCount = parsedEntries.filter(p => p.status === 'ready').length
    const dupCount = parsedEntries.filter(p => p.status === 'duplicate').length
    const ncCount = parsedEntries.filter(p => p.status === 'credit_note').length
    toast({
      title: `📦 ${parsedEntries.length} archivo(s) JSON leídos al instante`,
      description: `${readyCount} listos para cargar${ncCount > 0 ? `, ${ncCount} Nota(s) de Crédito` : ''}${dupCount > 0 ? `, ${dupCount} duplicado(s) omitidos` : ''}. (0 cuota IA usada)`,
    })
  }

  const handleBulkFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      parseBulkJsonFiles(e.target.files)
      e.target.value = ''
    }
  }

  const handleBulkDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setIsBulkDragging(false)
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      parseBulkJsonFiles(e.dataTransfer.files)
    }
  }

  const handleSaveBulkPurchases = async (runAiAfter: boolean = false) => {
    if (!selectedProjectId || !currentProject) return
    const toSave = bulkItems.filter(it => it.selected && (it.status === 'ready' || it.status === 'credit_note'))
    if (toSave.length === 0) {
      toast({ title: 'Nada seleccionado', description: 'Marca al menos una factura válida para guardar.', variant: 'destructive' })
      return
    }

    setIsSavingBulk(true)
    try {
      // Mapa para crear proveedores nuevos una sola vez aunque vengan varias facturas del mismo
      const createdSupplierMap = new Map<string, { id: string; name: string }>()
      let savedCount = 0

      for (const entry of toSave) {
        let entityId = entry.matchedSupplierId || ''
        let entityName = entry.supplierName

        if (!entityId) {
          const normKey = entry.supplierName.toLowerCase().replace(/\s+/g, ' ').trim()
          const cached = createdSupplierMap.get(normKey)
          if (cached) {
            entityId = cached.id
            entityName = cached.name
          } else {
            const newId = await addEntity(db, {
              name: entry.supplierName,
              type: 'supplier',
            })
            entityId = newId
            createdSupplierMap.set(normKey, { id: newId, name: entry.supplierName })
          }
        } else {
          const sup = suppliers.find(s => s.id === entityId)
          if (sup) entityName = sup.name
        }

        const sign = entry.isCreditNote ? -1 : 1
        const txItems: TransactionItem[] = entry.items.map(it => ({
          ...it,
          quantity: entry.isCreditNote ? -Math.abs(it.quantity) : it.quantity,
          lineTotal: entry.isCreditNote ? -Math.abs(it.lineTotal) : it.lineTotal,
        }))

        const subtotal = Number((entry.subtotal * sign).toFixed(2))
        const taxAmount = Number((entry.taxAmount * sign).toFixed(2))
        const retentionAmount = Number((entry.retentionAmount * sign).toFixed(2))
        const perceptionAmount = Number((entry.perceptionAmount * sign).toFixed(2))
        const totalAmount = Number((entry.totalAmount * sign).toFixed(2))

        addTransaction(db, {
          invoiceNumber: entry.invoiceNumber,
          numeroControl: entry.numeroControl,
          issueDate: entry.issueDate,
          entityId,
          entityName,
          projectId: selectedProjectId,
          type: 'purchase',
          documentType: entry.documentType || '03',
          items: txItems,
          subtotal,
          taxAmount,
          retentionAmount,
          perceptionAmount,
          totalAmount,
          costBasis: totalAmount,
          gain: 0,
          ...(entry.relatedDocumentNumber ? { relatedDocumentNumber: entry.relatedDocumentNumber } : {}),
        })
        savedCount++
      }

      // Dejar solo los que no fueron guardados (si había alguno desmarcado) o limpiar si se guardaron todos
      setBulkItems(prev => prev.filter(it => !toSave.some(s => s.id === it.id)))
      setLastBulkSavedCount(savedCount)

      toast({
        title: `✅ ${savedCount} factura(s) guardadas en el proyecto`,
        description: runAiAfter
          ? 'Iniciando interpretación y unificación con IA en 1 sola consulta...'
          : 'Ya están registradas. Cuando quieras, presiona "Unificar Facturas con OC (IA)" para interpretarlas todas juntas.',
      })

      if (runAiAfter) {
        // Esperar brevemente a que Firestore sincronice el snapshot local antes de correr la unificación en lote
        setTimeout(() => {
          handleBatchUnifyProjectInvoicesWithAI()
        }, 900)
      }
    } catch (err: any) {
      console.error('Error guardando lote masivo:', err)
      toast({
        title: 'Error en carga masiva',
        description: err.message || 'Ocurrió un error al guardar las facturas.',
        variant: 'destructive',
      })
    } finally {
      setIsSavingBulk(false)
    }
  }

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (!files || files.length === 0) return
    if (files.length > 1) {
      setPurchaseMode('bulk')
      parseBulkJsonFiles(files)
      e.target.value = ''
      return
    }
    const file = files[0]
    if (file) {
      if (file.type !== "application/json" && !file.name.endsWith('.json')) {
        toast({ title: "Formato no válido", description: "Solo se permiten archivos JSON.", variant: "destructive" })
        return
      }
      const reader = new FileReader()
      reader.onload = (event) => {
        const content = event.target?.result as string
        setJsonInput(content)
        handleProcessData(content)
      }
      reader.readAsText(file)
    }
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
    const files = e.dataTransfer.files
    if (!files || files.length === 0) return
    if (files.length > 1) {
      setPurchaseMode('bulk')
      parseBulkJsonFiles(files)
      return
    }
    const file = files[0]
    if (!file) return
    if (file.type !== "application/json" && !file.name.endsWith('.json')) {
      toast({ title: "Formato no válido", description: "Solo se permiten archivos JSON.", variant: "destructive" })
      return
    }
    const reader = new FileReader()
    reader.onload = (event) => {
      const content = event.target?.result as string
      setJsonInput(content)
      handleProcessData(content)
    }
    reader.readAsText(file)
  }

  const handleSavePurchase = () => {
    if (!mappedData || !selectedProjectId || !currentProject) return
    if (!selectedSupplierId) {
      toast({ title: "Falta proveedor", description: "Por favor, seleccione el proveedor antes de confirmar el ingreso.", variant: "destructive" })
      return
    }

    const docNum = mappedData.invoiceNumber?.trim()
    const ctrlNum = (mappedData as any).numeroControl?.trim()

    const existingTx = transactions.find(t => 
      !t.isVoided && t.type === 'purchase' && (
        (docNum && t.invoiceNumber && t.invoiceNumber.trim().toLowerCase() === docNum.toLowerCase()) ||
        (ctrlNum && t.numeroControl && t.numeroControl.trim().toLowerCase() === ctrlNum.toLowerCase())
      )
    );

    if (existingTx) {
      toast({
        title: "⚠️ Factura de Compra Ya Existe",
        description: `La factura de compra N° ${docNum || ctrlNum} ya se encuentra registrada en el sistema.`,
        variant: "destructive"
      });
      return;
    }

    const supplier = suppliers.find(s => s.id === selectedSupplierId)
    const rawItems = mappedData.items || []
    const validItems: TransactionItem[] = []
    const orphanItems: TransactionItem[] = []
    
    rawItems.forEach((item, idx) => {
      const explicitCode = itemMappings[idx];
      let ep: any = null;
      const isExplicitUnmatched = explicitCode === '__UNMATCHED__';

      if (explicitCode && !isExplicitUnmatched) {
        ep = currentProject.expectedProducts.find(p => cleanStringLower(p.code) === cleanStringLower(explicitCode));
      }

      if (!ep && !isExplicitUnmatched) {
        ep = getMatchingExpectedProduct(item, currentProject.expectedProducts);
      }
      const isExpected = !!ep && !isExplicitUnmatched;
      const unitPrice = item.unitPrice || (ep?.unitPrice || 0);
      const txItem = {
        description: item.description ? cleanString(item.description) : (ep?.description || 'Gasto proveedor'),
        quantity: item.quantity || 1,
        unitPrice: unitPrice,
        lineTotal: item.lineTotal || ((item.quantity || 1) * unitPrice),
        code: item.code ? cleanString(item.code) : (ep?.code || 'S/C'),
        matchedProductCode: ep ? ep.code : undefined
      };
      if (isExpected) validItems.push(txItem);
      else orphanItems.push(txItem);
    });

    if (orphanItems.length > 0) {
      addToInventory(db, orphanItems.map(oi => ({
        code: oi.code || 'S/C',
        description: oi.description,
        quantity: oi.quantity,
        unitPrice: oi.unitPrice,
        sourceInvoice: mappedData.invoiceNumber || 'Manual'
      })))
      toast({ title: "Excedentes detectados", description: "Se enviaron productos al Inventario Global.", variant: "destructive" })
    }

    if (validItems.length > 0) {
      const docType = (mappedData.documentType || '03').trim()
      const subtotal = Number(validItems.reduce((acc, curr) => acc + curr.lineTotal, 0).toFixed(2))
      const rawSubtotalAll = Number(rawItems.reduce((acc, curr) => acc + (curr.lineTotal || ((curr.quantity || 1) * (curr.unitPrice || 0))), 0).toFixed(2))
      const isPartialSplit = orphanItems.length > 0 && rawSubtotalAll > 0
      const ratio = isPartialSplit ? subtotal / rawSubtotalAll : 1

      const retention = Number(((mappedData.retentionAmount || 0) * ratio).toFixed(2))
      const perception = Number(((mappedData.perceptionAmount || 0) * ratio).toFixed(2))

      let tax: number
      let total: number
      if (isPartialSplit) {
        // Si parte de la factura se envió a Inventario Global, recalculamos IVA 13% y Total solo sobre los ítems del proyecto
        const calc = computeElSalvadorDteTotals(docType, subtotal, retention, perception)
        tax = calc.taxAmount
        total = calc.totalAmount
      } else {
        // Factura íntegra: respetamos los montos oficiales del DTE de Hacienda (con respaldo normativo El Salvador 13%)
        const calc = computeElSalvadorDteTotals(docType, subtotal, retention, perception)
        tax = mappedData.taxAmount !== undefined && mappedData.taxAmount !== null
          ? Number(mappedData.taxAmount)
          : calc.taxAmount
        if (mappedData.totalAmount && mappedData.totalAmount > 0) {
          total = Number(mappedData.totalAmount)
        } else if (docType === '03' || docType === '05') {
          total = Number((subtotal + tax - retention + perception).toFixed(2))
        } else {
          // En FCF (01) el subtotal ya incluye el 13% IVA; en Sujeto Excluido (14) el IVA es 0%
          total = Number((subtotal - retention + perception).toFixed(2))
        }
      }

      addTransaction(db, {
        invoiceNumber: mappedData.invoiceNumber || `DTE-${Date.now()}`,
        numeroControl: (mappedData as any).numeroControl || '',
        issueDate: mappedData.issueDate || new Date().toISOString(),
        entityId: selectedSupplierId,
        entityName: supplier?.name || '',
        projectId: selectedProjectId,
        type: 'purchase',
        documentType: docType,
        items: validItems,
        subtotal,
        taxAmount: tax,
        retentionAmount: retention,
        perceptionAmount: perception,
        totalAmount: total,
        costBasis: total,
        gain: 0
      })
      toast({ title: "Compra Guardada", description: "Movimiento registrado con éxito." })
    }
    setMappedData(null)
    setJsonInput('')
  }

  const handleCreditNoteVoid = (targetTxId?: string) => {
    if (!mappedData) return
    const idToVoid = targetTxId || selectedCreditNoteTargetTxId || transactionToVoid
    if (!idToVoid) {
      toast({
        title: "Seleccione transacción",
        description: "Por favor seleccione cuál factura o Crédito Fiscal anula esta Nota de Crédito.",
        variant: "destructive"
      })
      return
    }

    const targetTx = transactions.find(t => t.id === idToVoid)
    const reason = `Anulado mediante Nota de Crédito ${mappedData.invoiceNumber || 'S/N'}${mappedData.creditNoteReason ? ` (${mappedData.creditNoteReason})` : ''}`
    
    voidTransaction(db, idToVoid, reason, mappedData.invoiceNumber)

    toast({
      title: "✅ Transacción Anulada con Nota de Crédito",
      description: `El documento ${targetTx?.invoiceNumber || idToVoid} fue anulado correctamente.`
    })

    setMappedData(null)
    setJsonInput('')
    setSelectedCreditNoteTargetTxId('')
  }

  const handleApplyCreditNoteDiscount = () => {
    if (!mappedData || !selectedProjectId || !currentProject) return
    const supplier = suppliers.find(s => s.id === selectedSupplierId) || { name: mappedData.supplierName || 'Proveedor', id: selectedSupplierId || '' }
    const rawItems = mappedData.items || []

    const negSubtotal = -Math.abs(mappedData.subtotal || 0)
    const negTax = -Math.abs(mappedData.taxAmount || 0)
    const negTotal = -Math.abs(mappedData.totalAmount || 0)

    const negativeItems: TransactionItem[] = rawItems.map((item, idx) => {
      const explicitCode = itemMappings[idx]
      let ep = explicitCode ? currentProject.expectedProducts.find(p => cleanStringLower(p.code) === cleanStringLower(explicitCode)) : null
      if (!ep) ep = getMatchingExpectedProduct(item, currentProject.expectedProducts)
      
      const qty = -Math.abs(item.quantity || 1)
      const unitPrice = item.unitPrice || (ep?.unitPrice || 0)
      const lineTotal = -Math.abs(item.lineTotal || (Math.abs(qty) * unitPrice))

      return {
        code: item.code ? cleanString(item.code) : (ep?.code || 'S/C'),
        description: `(NC) ${item.description ? cleanString(item.description) : (ep?.description || 'Ajuste de Compra')}`,
        quantity: qty,
        unitPrice: unitPrice,
        lineTotal: lineTotal,
        matchedProductCode: ep?.code
      }
    })

    addTransaction(db, {
      invoiceNumber: mappedData.invoiceNumber || `NC-${Date.now()}`,
      numeroControl: (mappedData as any).numeroControl || '',
      issueDate: mappedData.issueDate || new Date().toISOString(),
      entityId: selectedSupplierId || supplier?.id || '',
      entityName: supplier?.name || mappedData.supplierName || 'Proveedor',
      projectId: selectedProjectId,
      type: 'purchase',
      documentType: '05',
      items: negativeItems,
      subtotal: negSubtotal,
      taxAmount: negTax,
      retentionAmount: 0,
      perceptionAmount: 0,
      totalAmount: negTotal,
      costBasis: negTotal,
      gain: 0,
      relatedDocumentNumber: mappedData.relatedDocumentNumber || ''
    })

    toast({
      title: "📉 Nota de Crédito Aplicada",
      description: `Se descontaron $${Math.abs(negTotal).toFixed(2)} de las compras del proyecto.`
    })

    setMappedData(null)
    setJsonInput('')
    setSelectedCreditNoteTargetTxId('')
  }

  const handleDeleteUploadedItem = (idx: number) => {
    if (!mappedData || !mappedData.items) return
    const updatedItems = mappedData.items.filter((_, i) => i !== idx)
    
    // Recalculate totals respecting El Salvador DTE rules (03/05 +13% IVA, 01 IVA incluido, 14 exento)
    const subtotal = updatedItems.reduce((acc, curr) => acc + (curr.lineTotal || 0), 0)
    const calc = computeElSalvadorDteTotals(
      mappedData.documentType,
      subtotal,
      mappedData.retentionAmount || 0,
      mappedData.perceptionAmount || 0
    )

    setMappedData({
      ...mappedData,
      items: updatedItems,
      subtotal: calc.subtotal,
      taxAmount: calc.taxAmount,
      totalAmount: calc.totalAmount
    })
    
    toast({
      title: "Producto Descartado",
      description: "El producto ha sido removido del ingreso de esta factura y no afectará el inventario ni los costos.",
    })
  }

  const handleUpdateUploadedItemQty = (idx: number, newQty: number) => {
    if (!mappedData || !mappedData.items) return
    if (newQty < 0) return

    const updatedItems = mappedData.items.map((it, i) => {
      if (i !== idx) return it
      const qty = newQty
      const price = it.unitPrice || 0
      const total = Number((qty * price).toFixed(2))
      return {
        ...it,
        quantity: qty,
        lineTotal: total
      }
    })

    // Recalculate totals respecting El Salvador DTE rules (03/05 +13% IVA, 01 IVA incluido, 14 exento)
    const subtotal = updatedItems.reduce((acc, curr) => acc + (curr.lineTotal || 0), 0)
    const calc = computeElSalvadorDteTotals(
      mappedData.documentType,
      subtotal,
      mappedData.retentionAmount || 0,
      mappedData.perceptionAmount || 0
    )

    setMappedData({
      ...mappedData,
      items: updatedItems,
      subtotal: calc.subtotal,
      taxAmount: calc.taxAmount,
      totalAmount: calc.totalAmount
    })
  }

  const handleAddManualItem = () => {
    if (!tempManualItem.description || tempManualItem.quantity <= 0) return
    const lineTotal = Number((tempManualItem.quantity * tempManualItem.unitPrice).toFixed(2))
    const newItem: TransactionItem = {
      code: tempManualItem.code || '',
      description: tempManualItem.description,
      quantity: Number(tempManualItem.quantity),
      unitPrice: Number(tempManualItem.unitPrice) || 0,
      lineTotal,
      ...(tempManualItem.matchedProductCode ? { matchedProductCode: tempManualItem.matchedProductCode } : {}),
    }
    setManualItems([...manualItems, newItem])
    setTempManualItem({ code: '', description: '', quantity: 1, unitPrice: 0, lineTotal: 0, matchedProductCode: '' })
  }

  // Conversión manual instantánea de unidades (cientos ×100, docenas ×12, cajas o cantidad libre) conservando el monto exacto
  const handleQuickConvertPurchaseItem = async (
    tx: Transaction,
    itemIndex: number,
    mode: 'multiply' | 'set',
    value: number
  ) => {
    if (!tx || !tx.items || !tx.items[itemIndex] || !Number.isFinite(value) || value <= 0) return

    const origItem = tx.items[itemIndex]
    const origQty = Number(origItem.quantity) || 1
    const fixedTotal = Number(
      origItem.lineTotal !== undefined && origItem.lineTotal !== null
        ? origItem.lineTotal
        : origQty * (Number(origItem.unitPrice) || 0)
    )
    const newQty = mode === 'multiply' ? Number((origQty * value).toFixed(4)) : Number(value)
    if (newQty <= 0) return

    const newUnitPrice = Number((fixedTotal / newQty).toFixed(6))
    const baseDesc = (origItem.description || '').replace(/\s*\[(Convertido|Corregido):.*?\]$/i, '').trim()
    const tag = mode === 'multiply'
      ? `[Convertido: ${origQty} x ${value} = ${newQty} u]`
      : `[Convertido: ${origQty} → ${newQty} u]`

    const updatedItems = tx.items.map((it, idx) => {
      if (idx !== itemIndex) return it
      return {
        ...it,
        quantity: newQty,
        unitPrice: newUnitPrice,
        lineTotal: fixedTotal,
        description: `${baseDesc} ${tag}`,
      }
    })

    try {
      await updateTransaction(db, tx.id, { items: updatedItems })
      const taxMult = getTxItemTaxMultiplier(tx)
      const displayTotal = fixedTotal * taxMult
      const displayUnit = newUnitPrice * taxMult
      toast({
        title: `✅ Set/Caja convertido: ${origQty} → ${newQty} u.`,
        description: `Total conservado exacto ($${displayTotal.toFixed(2)}${taxMult > 1.001 ? ' IVA inc.' : ''}) • Nuevo P.U.: $${displayUnit.toFixed(displayUnit < 0.1 ? 4 : 2)} c/u`,
      })
    } catch (err: any) {
      toast({
        title: "Error al convertir unidades",
        description: err.message || "No se pudo guardar la conversión.",
        variant: "destructive",
      })
    }
  }

  // Dividir una línea de compra para asignar solo las unidades que necesita este renglón y separar el sobrante (sin alterar el total fiscal de la factura)
  const handleSplitPurchaseItemForOc = async (
    tx: Transaction,
    itemIndex: number,
    keepQtyForOc: number,
    targetOcCode: string
  ) => {
    if (!tx || !tx.items || !tx.items[itemIndex]) return
    const origItem = tx.items[itemIndex]
    const origQty = Number(origItem.quantity) || 0
    if (!Number.isFinite(keepQtyForOc) || keepQtyForOc <= 0 || keepQtyForOc >= origQty) {
      toast({
        title: "Cantidad inválida para separar",
        description: `Ingresa una cantidad mayor a 0 y menor que las ${origQty} unidades actuales.`,
        variant: "destructive",
      })
      return
    }

    const origLineTotal = Number(
      origItem.lineTotal !== undefined && origItem.lineTotal !== null
        ? origItem.lineTotal
        : origQty * (Number(origItem.unitPrice) || 0)
    )
    const keepLineTotal = Number(((origLineTotal * keepQtyForOc) / origQty).toFixed(2))
    const remQty = Number((origQty - keepQtyForOc).toFixed(4))
    const remLineTotal = Number((origLineTotal - keepLineTotal).toFixed(2))
    const keepUnitPrice = Number((keepLineTotal / keepQtyForOc).toFixed(6))
    const remUnitPrice = Number((remLineTotal / remQty).toFixed(6))
    const baseDesc = (origItem.description || '').replace(/\s*\[(Asignado|Sobrante):.*?\]$/i, '').trim()

    const assignedItem: TransactionItem = {
      ...origItem,
      quantity: keepQtyForOc,
      unitPrice: keepUnitPrice,
      lineTotal: keepLineTotal,
      description: `${baseDesc} [Asignado: ${keepQtyForOc} de ${origQty} u]`,
      matchedProductCode: targetOcCode,
    }
    const remainderItem: TransactionItem = {
      ...origItem,
      quantity: remQty,
      unitPrice: remUnitPrice,
      lineTotal: remLineTotal,
      description: `${baseDesc} [Sobrante: ${remQty} u]`,
      matchedProductCode: '__UNMATCHED__',
    }

    const updatedItems = [...tx.items]
    updatedItems.splice(itemIndex, 1, assignedItem, remainderItem)

    try {
      await updateTransaction(db, tx.id, { items: updatedItems })
      const taxMult = getTxItemTaxMultiplier(tx)
      toast({
        title: `✂️ Separado: ${keepQtyForOc} u. al renglón y ${remQty} u. como sobrante`,
        description: `Costo asignado aquí: $${(keepLineTotal * taxMult).toFixed(2)} • Sobrante sin cargar a este renglón: $${(remLineTotal * taxMult).toFixed(2)} (factura fiscal intacta).`,
      })
    } catch (err: any) {
      toast({
        title: "Error al separar sobrante",
        description: err.message || "No se pudo actualizar la factura.",
        variant: "destructive",
      })
    }
  }

  // Vincular o desvincular manualmente uno o varios ítems de cualquier factura de compra a un renglón de la OC
  const handleLinkInvoiceItemsToOc = async (
    tx: Transaction,
    itemIndices: number[],
    targetOcCode: string
  ) => {
    if (!tx || !tx.items || itemIndices.length === 0) return
    const indexSet = new Set(itemIndices)
    const updatedItems = tx.items.map((it, idx) => {
      if (!indexSet.has(idx)) return it
      return {
        ...it,
        matchedProductCode: targetOcCode,
      }
    })
    try {
      await updateTransaction(db, tx.id, { items: updatedItems })
      const isUnlink = targetOcCode === '__UNMATCHED__'
      toast({
        title: isUnlink
          ? `🔓 ${itemIndices.length} ítem(s) desvinculado(s)`
          : `🔗 ${itemIndices.length} ítem(s) vinculado(s) al Renglón [${targetOcCode}]`,
        description: `Factura ${tx.invoiceNumber || 'S/N'} (${tx.entityName}) actualizada en Firestore.`,
      })
    } catch (err: any) {
      toast({
        title: "Error al actualizar vínculo",
        description: err.message || "No se pudo guardar el cambio en la factura.",
        variant: "destructive",
      })
    }
  }

  const handleSaveManualPurchase = () => {
    if (!selectedProjectId || !manualPurchase.supplierId) return
    if (manualItems.length === 0) {
      toast({ title: "Sin productos", description: "Agregue al menos un producto a la compra.", variant: "destructive" })
      return
    }

    const docNum = manualPurchase.codigoGeneracion?.trim()
    const ctrlNum = manualPurchase.numeroControl?.trim()

    if (docNum || ctrlNum) {
      const existingTx = transactions.find(t => 
        !t.isVoided && t.type === 'purchase' && (
          (docNum && t.invoiceNumber && t.invoiceNumber.trim().toLowerCase() === docNum.toLowerCase()) ||
          (ctrlNum && t.numeroControl && t.numeroControl.trim().toLowerCase() === ctrlNum.toLowerCase())
        )
      );

      if (existingTx) {
        toast({
          title: "⚠️ Factura de Compra Ya Existe",
          description: `La factura de compra N° ${docNum || ctrlNum} ya fue registrada previamente en el sistema.`,
          variant: "destructive"
        });
        return;
      }
    }

    const supplier = suppliers.find(s => s.id === manualPurchase.supplierId)
    const isGC = supplier?.isGranContribuyente || false
    const docType = (manualPurchase.documentType || '03').trim()
    const isCCF = docType === '03'
    const isNC = docType === '05'
    const rawSubtotal = Number(manualItems.reduce((acc, curr) => acc + curr.lineTotal, 0).toFixed(2))
    const perception = isGC && isCCF && rawSubtotal >= 100 ? Number((rawSubtotal * 0.01).toFixed(2)) : 0
    const calc = computeElSalvadorDteTotals(docType, rawSubtotal, 0, perception)
    const sign = isNC ? -1 : 1
    const finalItems = isNC
      ? manualItems.map(it => ({
          ...it,
          quantity: -Math.abs(it.quantity),
          lineTotal: -Math.abs(it.lineTotal),
        }))
      : manualItems

    addTransaction(db, {
      invoiceNumber: manualPurchase.codigoGeneracion,
      numeroControl: manualPurchase.numeroControl,
      issueDate: manualPurchase.issueDate,
      entityId: manualPurchase.supplierId,
      entityName: supplier?.name || '',
      projectId: selectedProjectId,
      type: 'purchase',
      documentType: docType,
      items: finalItems,
      subtotal: Number((calc.subtotal * sign).toFixed(2)),
      taxAmount: Number((calc.taxAmount * sign).toFixed(2)),
      retentionAmount: 0,
      perceptionAmount: Number((perception * sign).toFixed(2)),
      totalAmount: Number((calc.totalAmount * sign).toFixed(2)),
      costBasis: Number((calc.totalAmount * sign).toFixed(2)),
      gain: 0
    })
    setManualItems([])
    toast({ title: isNC ? "Nota de Crédito Manual Guardada" : "Compra Manual Guardada" })
  }

  const handleSaveInternalTransfer = async () => {
    if (!selectedProjectId || manualItems.length === 0) return
    const subtotal = Number(manualItems.reduce((acc, curr) => acc + curr.lineTotal, 0).toFixed(2))
    const total = subtotal

    try {
      await addTransaction(db, {
        invoiceNumber: `TRASLADO-${Date.now()}`,
        numeroControl: '',
        issueDate: new Date().toISOString(),
        entityId: 'internal_transfer',
        entityName: 'Traslado Tienda Matriz',
        projectId: selectedProjectId,
        type: 'purchase',
        documentType: 'internal',
        items: manualItems,
        subtotal,
        taxAmount: 0,
        totalAmount: total,
        costBasis: total,
        gain: 0
      })
      setManualItems([])
      setInternalOcSearch('')
      toast({ title: "✅ Traslado Interno Guardado", description: "Los productos ya se sumaron a sus renglones en el proyecto." })
    } catch (err: any) {
      toast({ title: "Error al guardar traslado", description: err.message || "No se pudo guardar en Firestore.", variant: "destructive" })
    }
  }

  const handleSaveRemission = () => {
    if (!selectedProjectId) return
    const subtotal = manualItems.reduce((acc, curr) => acc + curr.lineTotal, 0)
    addTransaction(db, {
      invoiceNumber: manualPurchase.codigoGeneracion || `REM-${Date.now()}`,
      numeroControl: '',
      issueDate: manualPurchase.issueDate || new Date().toISOString(),
      entityId: 'remission',
      entityName: 'Nota de Remisión',
      projectId: selectedProjectId,
      type: 'remission',
      documentType: 'remission',
      items: manualItems,
      subtotal,
      taxAmount: 0,
      totalAmount: subtotal,
      costBasis: subtotal,
      gain: 0
    })
    setManualItems([])
    setManualPurchase({ supplierId: '', documentType: '01', issueDate: new Date().toISOString(), codigoGeneracion: '', numeroControl: '' })
    toast({ title: "Nota de Remisión Guardada", description: "La mercadería se ha marcado como entregada." })
  }

  const handleSaveInvoice = (closeProject: boolean) => {
    if (!mappedData || !selectedProjectId || !currentProject) return

    const docNum = mappedData.invoiceNumber?.trim()
    const ctrlNum = (mappedData as any).numeroControl?.trim()
    if (docNum || ctrlNum) {
      const existingSale = transactions.find(t =>
        !t.isVoided && t.type === 'sale' && (
          (docNum && t.invoiceNumber && t.invoiceNumber.trim().toLowerCase() === docNum.toLowerCase()) ||
          (ctrlNum && t.numeroControl && t.numeroControl.trim().toLowerCase() === ctrlNum.toLowerCase())
        )
      )
      if (existingSale) {
        toast({
          title: "⚠️ Factura de Venta Ya Registrada",
          description: `La factura N° ${docNum || ctrlNum} ya se encuentra ingresada en el sistema.`,
          variant: "destructive"
        })
        return
      }
    }

    const customer = entities.find(e => e.id === currentProject.customerId)
    const isGC = customer?.isGranContribuyente || false
    const docType = (mappedData.documentType || '01').trim()
    const isCCF = docType === '03' || docType === '05'
    const subtotal = mappedData.subtotal || 0
    const defaultCalc = computeElSalvadorDteTotals(docType, subtotal)
    const tax = mappedData.taxAmount !== undefined && mappedData.taxAmount !== null
      ? Number(mappedData.taxAmount)
      : defaultCalc.taxAmount
    const parsedRetention = mappedData.retentionAmount || 0
    const calculatedRetention = parsedRetention > 0 
      ? parsedRetention 
      : (isGC && docType === '03' && subtotal >= 100 ? Number((subtotal * 0.01).toFixed(2)) : 0)
    const perception = mappedData.perceptionAmount || 0
    const adjustedTotal = mappedData.totalAmount && parsedRetention === calculatedRetention
      ? mappedData.totalAmount 
      : Number(((isCCF ? subtotal + tax : subtotal) - calculatedRetention + perception).toFixed(2))

    addTransaction(db, {
      invoiceNumber: mappedData.invoiceNumber || `INV-${Date.now()}`,
      numeroControl: (mappedData as any).numeroControl || '',
      issueDate: mappedData.issueDate || new Date().toISOString(),
      entityId: currentProject.customerId,
      entityName: currentProject.customerName,
      projectId: selectedProjectId,
      type: 'sale',
      documentType: mappedData.documentType || '01',
      items: (mappedData.items || []).map((i, idx) => ({ ...i, description: i.description || '', quantity: i.quantity || 1, unitPrice: i.unitPrice || 0, lineTotal: i.lineTotal || 0, matchedProductCode: itemMappings[idx] || (getMatchingExpectedProduct(i, currentProject.expectedProducts)?.code) })),
      subtotal,
      taxAmount: tax,
      retentionAmount: calculatedRetention,
      perceptionAmount: perception,
      totalAmount: adjustedTotal,
      costBasis: 0,
      gain: adjustedTotal
    })
    
    if (closeProject) {
      updateProject(db, selectedProjectId, { status: 'completed' })
    }
    
    setMappedData(null)
    setJsonInput('')
    toast({
      title: closeProject ? "✅ Proyecto Cerrado y Factura Registrada" : "✅ Factura Registrada (Seguimiento Abierto)",
      description: closeProject
        ? "La venta quedó registrada y el proyecto se marcó como completado."
        : "Ya puedes comparar lo facturado contra lo pendiente de comprar y entregar en la Vista Rápida; los renglones completos quedan como Verificados."
    })
  }

  const handleVoidTransaction = () => {
    if (!transactionToVoid) return
    voidTransaction(db, transactionToVoid, voidReason, mappedData?.invoiceNumber)
    setTransactionToVoid(''); setVoidReason(''); setMappedData(null)
    toast({ title: "Anulación Registrada" })
  }

  const handleEditTransactionSave = async () => {
    if (!editingTransaction) return

    try {
      const rawItems = editingTransaction.items || []
      const cleanedItems: TransactionItem[] = rawItems.map(it => {
        const qty = Number(it.quantity) || 0
        const up = Number(it.unitPrice) || 0
        const lt = it.lineTotal !== undefined && it.lineTotal !== null && !Number.isNaN(Number(it.lineTotal))
          ? Number(Number(it.lineTotal).toFixed(2))
          : Number((qty * up).toFixed(2))
        return {
          code: it.code || '',
          description: it.description || '',
          quantity: qty,
          unitPrice: up,
          lineTotal: lt,
          ...(it.matchedProductCode ? { matchedProductCode: it.matchedProductCode } : {}),
        }
      })

      const subtotal = Number(cleanedItems.reduce((acc, item) => acc + item.lineTotal, 0).toFixed(2))
      const retentionAmount = Number(editingTransaction.retentionAmount) || 0
      const perceptionAmount = Number(editingTransaction.perceptionAmount) || 0
      const calc = computeElSalvadorDteTotals(
        editingTransaction.documentType,
        subtotal,
        retentionAmount,
        perceptionAmount
      )
      const taxAmount = calc.taxAmount
      const totalAmount = calc.totalAmount

      const updatedTx: Partial<Transaction> = {
        ...editingTransaction,
        items: cleanedItems,
        subtotal,
        taxAmount,
        totalAmount,
        retentionAmount,
        perceptionAmount,
        ...(editingTransaction.type === 'purchase' ? { costBasis: totalAmount } : {}),
      }

      await updateTransaction(db, editingTransaction.id, updatedTx)
      setEditingTransaction(null)
      setBoxMultiplierInputs({})
      toast({
        title: "✅ Factura guardada en la base de datos",
        description: "Los cambios manuales se guardaron y el tablero ya está actualizado.",
      })
    } catch (err: any) {
      console.error("Error guardando factura editada:", err)
      toast({
        title: "Error al guardar factura",
        description: err.message || "No se pudieron guardar los cambios en Firestore.",
        variant: "destructive",
      })
    }
  }

  const exportKardexExcel = async () => {
    if (!currentProject) return

    const projectTxs = transactions.filter(t => t.projectId === currentProject.id && !t.isVoided);

    // 1. Sheet 1: Summary of Margins & Profitability per Product (con IVA 13% incluido en CCF)
    const summaryRows = (currentProject.expectedProducts || []).map(ep => {
      const remissionItems = projectTxs.filter(t => t.type === 'remission').flatMap(t => t.items || []).filter(i => {
        if (!i) return false;
        const match = getMatchingExpectedProduct(i, currentProject.expectedProducts);
        return match && (match.code === ep.code || match.description === ep.description);
      });
      const deliveredQty = remissionItems.reduce((acc, curr) => acc + (curr?.quantity || 0), 0);

      const saleItems = projectTxs.filter(t => t.type === 'sale').flatMap(t => {
        const mult = getTxItemTaxMultiplier(t);
        return (t.items || []).map(it => ({ ...it, realTotal: (it.lineTotal || (it.quantity * it.unitPrice) || 0) * mult }));
      }).filter(i => {
        if (!i) return false;
        const match = getMatchingExpectedProduct(i, currentProject.expectedProducts);
        return match && (match.code === ep.code || match.description === ep.description);
      });
      const saleQty = saleItems.reduce((acc, curr) => acc + (curr?.quantity || 0), 0);
      const saleTotal = saleItems.reduce((acc, curr) => acc + (curr?.realTotal || 0), 0);
      const saleAvgUnitPrice = saleQty > 0 ? saleTotal / saleQty : ep.unitPrice;

      const costItems = projectTxs.filter(t => t.type === 'purchase').flatMap(t => {
        const mult = getTxItemTaxMultiplier(t);
        return (t.items || []).map(it => ({ ...it, realTotal: (it.lineTotal || (it.quantity * it.unitPrice) || 0) * mult }));
      }).filter(i => {
        if (!i) return false;
        const match = getMatchingExpectedProduct(i, currentProject.expectedProducts);
        return match && (match.code === ep.code || match.description === ep.description);
      });
      const costQty = costItems.reduce((acc, curr) => acc + (curr?.quantity || 0), 0);
      const costTotal = costItems.reduce((acc, curr) => acc + (curr?.realTotal || 0), 0);
      const costAvgUnitPrice = costQty > 0 ? costTotal / costQty : 0;

      const baseSale = saleTotal > 0 ? saleTotal : (ep.quantity * ep.unitPrice);
      const marginAmount = baseSale - costTotal;
      const marginPercent = baseSale > 0 ? (marginAmount / baseSale) * 100 : 0;

      return {
        "Código": ep.code || 'S/C',
        "Producto": ep.description,
        "Cant. Cotizada (OC)": ep.quantity,
        "Cant. Entregada (Remisión)": deliveredQty,
        "Cant. Facturada (Venta)": saleQty,
        "Precio Venta Unit. Prom. IVA Inc. ($)": Number(saleAvgUnitPrice.toFixed(2)),
        "Venta Total IVA Inc. ($)": Number(saleTotal.toFixed(2)),
        "Cant. Comprada (Costo)": costQty,
        "Costo Unit. Prom. IVA Inc. ($)": Number(costAvgUnitPrice.toFixed(4)),
        "Costo Total IVA Inc. ($)": Number(costTotal.toFixed(2)),
        "Margen ($)": Number(marginAmount.toFixed(2)),
        "Margen (%)": `${marginPercent.toFixed(1)}%`
      };
    });

    // 2. Sheet 2: Detailed Movements with Purchase Cost (IVA Inc.) vs Selling Price (IVA Inc.)
    const detailedRows = projectTxs.flatMap(tx => {
      const txTaxMult = getTxItemTaxMultiplier(tx);
      return (tx.items || []).map(item => {
        const isSale = tx.type === 'sale';
        const isPurchase = tx.type === 'purchase';
        const isRemission = tx.type === 'remission';

        let unitCost = isPurchase ? item.unitPrice * txTaxMult : 0;
        let unitSale = isSale ? item.unitPrice * txTaxMult : (isRemission ? item.unitPrice : 0);

        if (isSale) {
          const matchingCostItems = projectTxs.filter(t => t.type === 'purchase').flatMap(t => {
            const mult = getTxItemTaxMultiplier(t);
            return (t.items || []).map(it => ({ ...it, realTotal: (it.lineTotal || it.quantity * it.unitPrice) * mult }));
          }).filter(i => 
            (i.code && item.code && i.code.trim().toLowerCase() === item.code.trim().toLowerCase()) ||
            (i.description && item.description && i.description.trim().toLowerCase() === item.description.trim().toLowerCase())
          );
          const totalCostQty = matchingCostItems.reduce((acc, curr) => acc + curr.quantity, 0);
          const totalCostVal = matchingCostItems.reduce((acc, curr) => acc + curr.realTotal, 0);
          unitCost = totalCostQty > 0 ? totalCostVal / totalCostQty : 0;
        }

        const lineSaleTotal = isSale ? (item.lineTotal || item.quantity * item.unitPrice) * txTaxMult : 0;
        const lineCostTotal = isPurchase ? (item.lineTotal || item.quantity * item.unitPrice) * txTaxMult : (item.quantity * unitCost);
        const lineMargin = lineSaleTotal - lineCostTotal;

        return {
          "Tipo Movimiento": isPurchase ? 'Compra / Insumo' : isSale ? 'Venta (DTE)' : 'Remisión (Envío)',
          "Número Comprobante": tx.invoiceNumber || tx.numeroControl || 'S/N',
          "Fecha": new Date(tx.issueDate).toLocaleDateString(),
          "Entidad (Cliente/Prov)": tx.entityName,
          "Proyecto": currentProject.name,
          "Código": item.code || '',
          "Producto": item.description,
          "Cantidad": item.quantity,
          "Costo Unit. IVA Inc. ($)": Number(unitCost.toFixed(4)),
          "Precio Venta Unit. IVA Inc. ($)": Number(unitSale.toFixed(2)),
          "Total Costo IVA Inc. ($)": Number(lineCostTotal.toFixed(2)),
          "Total Venta IVA Inc. ($)": Number(lineSaleTotal.toFixed(2)),
          "Margen Fila ($)": Number(lineMargin.toFixed(2))
        };
      });
    });

    const XLSX = await import('xlsx')
    const wb = XLSX.utils.book_new()

    // Add Sheet 1 (Summary Margins)
    const wsSummary = XLSX.utils.json_to_sheet(summaryRows)
    XLSX.utils.book_append_sheet(wb, wsSummary, "Resumen Rentabilidad")

    // Add Sheet 2 (Detailed Movements)
    const wsDetailed = XLSX.utils.json_to_sheet(detailedRows)
    XLSX.utils.book_append_sheet(wb, wsDetailed, "Movimientos Kardex")

    XLSX.writeFile(wb, `Kardex_Rentabilidad_${currentProject.name}_${new Date().toISOString().split('T')[0]}.xlsx`)
  }

  if (!mounted) return null

  return (
    <AppLayout>
      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
        <div className="overflow-x-auto pb-2 -mx-4 px-4 scrollbar-hide">
          <TabsList className="bg-secondary p-1 inline-flex w-auto min-w-full">
            <TabsTrigger value="projects" className="gap-2 whitespace-nowrap"><Briefcase className="h-4 w-4" /> Proyectos</TabsTrigger>
            <TabsTrigger value="purchases" className="gap-2 whitespace-nowrap"><Upload className="h-4 w-4" /> Compras DTE V3</TabsTrigger>
            <TabsTrigger value="voided" className="gap-2 whitespace-nowrap"><XCircle className="h-4 w-4" /> Anulaciones</TabsTrigger>
            <TabsTrigger value="comparison" className="gap-2 whitespace-nowrap"><Calculator className="h-4 w-4" /> Conciliación</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="projects">
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-xl font-bold font-headline text-foreground">Control de Proyectos</h3>
                <p className="text-sm text-muted-foreground">Gestione presupuestos y suministros autorizados.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button 
                  className="gap-2 bg-gradient-to-r from-blue-600 to-emerald-600 hover:from-blue-700 hover:to-emerald-700 text-white shadow-sm font-bold text-xs h-9 w-full sm:w-auto"
                  onClick={() => {
                    setTenderParsedData(null);
                    setTenderFile(null);
                    setTenderTargetProjectId('new');
                    setIsTenderModalOpen(true);
                  }}
                >
                  <Sparkles className="h-4 w-4" /> Cargar Orden de Compra (Word / PDF con IA)
                </Button>
                <Dialog open={isProjectDialogOpen} onOpenChange={(open) => {
                setIsProjectDialogOpen(open)
                if (!open) {
                  setEditingProject(null)
                  setNewProject({ name: '', purchaseOrder: '', targetSaleAmount: 0, customerId: '', warrantyStartDate: '', warrantyMonths: 0, deliveryDeadline: '', deliveryAddress: '', paymentTerms: '', orderRequirements: '' })
                  setNewProjectProducts([])
                }
              }}>
                <DialogTrigger asChild>
                  <Button className="gap-2 bg-primary hover:bg-primary/90 w-full sm:w-auto">
                    <Plus className="h-4 w-4" /> Nuevo Proyecto
                  </Button>
                </DialogTrigger>
                <DialogContent className="sm:max-w-[800px] w-[95vw] max-h-[90vh] overflow-y-auto">
                  <DialogHeader>
                    <DialogTitle>{editingProject ? 'Configuración de Proyecto' : 'Nuevo Proyecto'}</DialogTitle>
                    <CardDescription>Defina los parámetros generales y documentos de respaldo.</CardDescription>
                  </DialogHeader>
                  
                  <Tabs defaultValue="general" className="w-full">
                    <TabsList className="grid w-full grid-cols-3 mb-4">
                      <TabsTrigger value="general" className="text-xs">General</TabsTrigger>
                      <TabsTrigger value="history" className="text-xs">Historial DTE</TabsTrigger>
                      <TabsTrigger value="documents" className="text-xs">Docs (Word / PDF)</TabsTrigger>
                    </TabsList>

                    <TabsContent value="general" className="space-y-6">
                      <div className="p-3 rounded-xl border border-blue-500/30 bg-blue-500/5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <div className="h-8 w-8 rounded-lg bg-blue-500/15 text-blue-500 flex items-center justify-center shrink-0">
                            {isAnalyzingTender ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                          </div>
                          <div>
                            <p className="text-xs font-bold text-foreground">
                              {isAnalyzingTender ? 'Analizando archivo Word / PDF con IA...' : 'Autocompletar Proyecto desde Orden de Compra (Word .docx o PDF)'}
                            </p>
                            <p className="text-[10px] text-muted-foreground">
                              Sube tu archivo Word o PDF para rellenar automáticamente el nombre, OC, cliente, requisitos y productos.
                            </p>
                          </div>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          disabled={isAnalyzingTender}
                          className="h-8 text-xs font-bold gap-1.5 bg-blue-600 hover:bg-blue-700 text-white shrink-0"
                          onClick={(e) => {
                            e.preventDefault();
                            fileInputExcelRef.current?.click();
                          }}
                        >
                          {isAnalyzingTender ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                          Subir Word / PDF
                        </Button>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div className="space-y-4 md:border-r md:pr-6">
                          <div className="space-y-2">
                            <Label>Nombre del Proyecto</Label>
                            <Input value={newProject.name} onChange={e => setNewProject({...newProject, name: e.target.value})} placeholder="ej. Hospital El Salvador" />
                          </div>
                          <div className="space-y-2">
                            <Label>Orden de Compra</Label>
                            <Input value={newProject.purchaseOrder} onChange={e => setNewProject({...newProject, purchaseOrder: e.target.value})} placeholder="OC-2024-SV" />
                          </div>
                          <div className="space-y-2">
                            <Label>Cliente</Label>
                            <Select value={newProject.customerId} onValueChange={val => setNewProject({...newProject, customerId: val})}>
                              <SelectTrigger><SelectValue placeholder="Seleccionar cliente" /></SelectTrigger>
                              <SelectContent>{customers.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
                            </Select>
                          </div>
                          <div className="space-y-2">
                            <Label>Monto Venta Objetivo ($)</Label>
                            <Input type="number" step="0.01" value={newProject.targetSaleAmount || ''} onChange={e => setNewProject({...newProject, targetSaleAmount: Number(e.target.value)})} placeholder="Ej. 24320.50" />
                            <p className="text-[10px] text-muted-foreground mt-1 leading-tight">
                              Ingresa el monto sin separador de miles. Usa el punto solo para decimales (Ej: 24320.50).
                            </p>
                          </div>
                          
                          <div className="pt-4 border-t space-y-4">
                            <h4 className="font-bold text-xs uppercase text-muted-foreground">Garantía y Requisitos de la OC</h4>
                            <div className="grid grid-cols-2 gap-4">
                              <div className="space-y-2">
                                <Label>Inicio de Garantía</Label>
                                <Input type="date" value={newProject.warrantyStartDate || ''} onChange={e => setNewProject({...newProject, warrantyStartDate: e.target.value})} />
                              </div>
                              <div className="space-y-2">
                                <Label>Duración (Meses)</Label>
                                <Input type="number" placeholder="Ej. 12" value={newProject.warrantyMonths || ''} onChange={e => setNewProject({...newProject, warrantyMonths: Number(e.target.value)})} />
                              </div>
                              <div className="space-y-2">
                                <Label className="text-xs">Plazo de Entrega OC</Label>
                                <Input className="h-8 text-xs" placeholder="Ej. 15 días hábiles" value={newProject.deliveryDeadline || ''} onChange={e => setNewProject({...newProject, deliveryDeadline: e.target.value})} />
                              </div>
                              <div className="space-y-2">
                                <Label className="text-xs">Condición de Pago</Label>
                                <Input className="h-8 text-xs" placeholder="Ej. Crédito 30 días" value={newProject.paymentTerms || ''} onChange={e => setNewProject({...newProject, paymentTerms: e.target.value})} />
                              </div>
                            </div>
                            <div className="space-y-2">
                              <Label className="text-xs">Lugar / Bodega de Entrega</Label>
                              <Input className="h-8 text-xs" placeholder="Dirección o bodega según Orden de Compra" value={newProject.deliveryAddress || ''} onChange={e => setNewProject({...newProject, deliveryAddress: e.target.value})} />
                            </div>
                            <div className="space-y-2">
                              <Label className="text-xs">Requisitos Especiales de la Orden de Compra</Label>
                              <Input className="h-8 text-xs" placeholder="Contacto administrador, requisitos de facturación, etc." value={newProject.orderRequirements || ''} onChange={e => setNewProject({...newProject, orderRequirements: e.target.value})} />
                            </div>
                          </div>
                        </div>

                        <div className="space-y-4">
                          <div className="flex justify-between items-center gap-2">
                            <h4 className="font-bold text-xs uppercase text-muted-foreground flex-1">Productos de la OC</h4>
                            <div className="flex gap-1">
                              <Button 
                                variant="outline" 
                                size="sm" 
                                type="button"
                                className="h-7 text-[10px] px-2 gap-1 text-blue-600 border-blue-600/30 hover:bg-blue-600/10 shrink-0 font-bold" 
                                onClick={(e) => {
                                  e.preventDefault();
                                  setTenderParsedData(null);
                                  setTenderFile(null);
                                  setTenderTargetProjectId(editingProject ? editingProject.id : 'new');
                                  setIsTenderModalOpen(true);
                                }}
                                title="Extraer y clasificar productos desde Word o PDF de Orden de Compra con IA"
                              >
                                <Sparkles className="h-3 w-3 text-blue-500" /> Word / PDF IA
                              </Button>
                              <Button 
                                variant="outline" 
                                size="sm" 
                                type="button"
                                className="h-7 text-[10px] px-2 gap-1 text-green-600 border-green-600/20 hover:bg-green-600/10 shrink-0" 
                                onClick={handleDownloadTemplate}
                                title="Descargar Plantilla Excel"
                              >
                                <Download className="h-3 w-3" /> Plantilla
                              </Button>
                              <Button 
                                variant="outline" 
                                size="sm" 
                                type="button"
                                className="h-7 text-[10px] px-2 gap-1 text-green-600 border-green-600/20 hover:bg-green-600/10 shrink-0" 
                                onClick={(e) => { e.preventDefault(); fileInputExcelRef.current?.click(); }}
                                title="Cargar desde Word (.docx/.doc), PDF o Excel (.xlsx)"
                              >
                                <Upload className="h-3 w-3" /> Cargar
                              </Button>
                              <input type="file" ref={fileInputExcelRef} className="hidden" accept=".docx,.doc,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword,.pdf,application/pdf,.xlsx,.xls" onChange={handleImportExcel} />
                              <Button 
                                variant="outline" 
                                size="sm" 
                                type="button"
                                className="h-7 text-[10px] px-2 gap-1 text-primary border-primary/20 hover:bg-primary/5 shrink-0" 
                                onClick={(e) => { e.preventDefault(); setIsSuppliesDialogOpen(true); }}
                                title="Editar en Pantalla Completa"
                              >
                                <Maximize2 className="h-3 w-3" /> Ampliar
                              </Button>
                            </div>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <Input className="h-8 text-xs" placeholder="Código SV" value={tempProduct.code} onChange={e => setTempProduct({...tempProduct, code: e.target.value})} />
                            <Input className="h-8 text-xs" type="number" placeholder="Cantidad" value={tempProduct.quantity} onChange={e => setTempProduct({...tempProduct, quantity: Number(e.target.value)})} />
                            <Input className="h-8 text-xs" type="number" placeholder="Precio Venta ($)" value={tempProduct.unitPrice || ''} onChange={e => setTempProduct({...tempProduct, unitPrice: Number(e.target.value)})} />
                            <Input className="sm:col-span-3 h-8 text-xs" placeholder="Descripción del producto" value={tempProduct.description} onChange={e => setTempProduct({...tempProduct, description: e.target.value})} />
                          </div>
                          <Button variant="outline" size="sm" className="w-full h-8 text-xs" onClick={handleAddProductToProject}>Añadir Item</Button>
                          <ScrollArea className="h-[200px] rounded-lg border bg-muted/10 p-2 shadow-inner">
                            {newProjectProducts.map((p, idx) => (
                              <div key={idx} className="flex justify-between items-center text-[10px] py-1.5 border-b last:border-0 group hover:bg-muted/30 px-1 rounded transition-colors">
                                <div className="flex flex-col min-w-0 pr-2">
                                  <span className="font-bold text-foreground truncate">{p.code || 'S/C'} - {p.description}</span>
                                  <span className="text-muted-foreground text-[9px] mt-0.5">Cantidad: {p.quantity} • Precio: ${p.unitPrice.toFixed(2)} • Total: ${(p.quantity * p.unitPrice).toFixed(2)}</span>
                                </div>
                                <Button variant="ghost" size="icon" className="h-5 w-5 shrink-0 text-destructive hover:bg-destructive/10" onClick={() => setNewProjectProducts(newProjectProducts.filter((_, i) => i !== idx))}><Trash2 className="h-3.5 w-3.5" /></Button>
                              </div>
                            ))}
                            {newProjectProducts.length === 0 && (
                              <div className="h-full flex items-center justify-center text-muted-foreground text-[10px] italic py-10">No hay artículos cargados en la OC.</div>
                            )}
                          </ScrollArea>
                        </div>
                      </div>
                    </TabsContent>

                    <TabsContent value="history" className="space-y-4">
                      {(() => {
                        const projectDups = getDuplicateTransactionsForProject(editingProject?.id);
                        const dupSet = new Set(projectDups.map(d => d.id));

                        return (
                          <>
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <div>
                                <h4 className="text-sm font-bold text-foreground">Historial de Facturas (JSON)</h4>
                                <p className="text-[10px] text-muted-foreground">Listado de DTEs y facturas registradas en este proyecto</p>
                              </div>
                              <div className="flex items-center gap-2">
                                <div className="relative w-full sm:w-[230px]">
                                  <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                                  <Input
                                    value={historyModalSearch}
                                    onChange={(e) => setHistoryModalSearch(e.target.value)}
                                    placeholder="Buscar factura, proveedor o ítem..."
                                    className="h-8 pl-8 text-xs"
                                  />
                                </div>
                                {projectDups.length > 0 && (
                                  <Button
                                    variant="destructive"
                                    size="sm"
                                    className="h-8 text-xs gap-1.5 font-bold shadow-sm animate-pulse shrink-0"
                                    onClick={() => handlePurgeDuplicates(editingProject?.id)}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                    Borrar Repetidas ({projectDups.length})
                                  </Button>
                                )}
                              </div>
                            </div>

                            <ScrollArea className="h-[300px] rounded-lg border bg-muted/30 p-4">
                              {(() => {
                                const qHist = stripAccents(historyModalSearch);
                                const histTxs = transactions
                                  .filter(t => t.projectId === editingProject?.id)
                                  .filter(tx => {
                                    if (!qHist) return true;
                                    return (
                                      stripAccents(tx.entityName || '').includes(qHist) ||
                                      stripAccents(tx.invoiceNumber || '').includes(qHist) ||
                                      stripAccents(tx.numeroControl || '').includes(qHist) ||
                                      String(tx.totalAmount || '').includes(qHist) ||
                                      (tx.items || []).some(it =>
                                        stripAccents(it.description || '').includes(qHist) ||
                                        stripAccents(it.code || '').includes(qHist)
                                      )
                                    );
                                  });
                                return histTxs.length > 0 ? (
                                <div className="space-y-3">
                                  {histTxs.map((tx) => {
                                    const isDup = dupSet.has(tx.id);
                                    return (
                                      <div 
                                        key={tx.id} 
                                        className={cn(
                                          "flex flex-col p-3 bg-card rounded-lg border shadow-sm group hover:border-primary cursor-pointer transition-all active:scale-[0.98]",
                                          isDup && "border-destructive/40 bg-destructive/5"
                                        )}
                                        onClick={() => setViewingInvoice(tx)}
                                        title="Haga clic para ver representación gráfica"
                                      >
                                        <div className="flex justify-between items-center mb-2">
                                          <div className="flex items-center gap-2">
                                            <ReceiptText className={cn("h-4 w-4", tx.type === 'purchase' ? "text-blue-500" : "text-green-500")} />
                                            <span className="text-xs font-bold font-mono">{tx.invoiceNumber}</span>
                                            <Badge variant="outline" className={cn("text-[9px] font-bold", tx.documentType === '05' && "border-amber-500/40 text-amber-600 bg-amber-500/10")}>{tx.documentType === '05' ? 'NC' : tx.documentType === '03' ? 'CCF' : tx.documentType === '01' ? 'FAC' : 'DTE'}</Badge>
                                            {isDup && (
                                              <Badge variant="destructive" className="text-[8px] px-1.5 py-0 font-bold uppercase">
                                                Repetida
                                              </Badge>
                                            )}
                                          </div>
                                          <div className="flex items-center gap-1">
                                            <span className="text-xs font-bold text-foreground mr-1">${tx.totalAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                            <Button
                                              variant="ghost"
                                              size="icon"
                                              className="h-6 w-6 text-muted-foreground hover:text-primary z-10"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                setEditingTransaction(tx);
                                              }}
                                              title="Editar factura"
                                            >
                                              <Edit2 className="h-3 w-3" />
                                            </Button>
                                            <Button
                                              variant="ghost"
                                              size="icon"
                                              className="h-6 w-6 text-muted-foreground hover:text-destructive hover:bg-destructive/10 z-10"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                if (confirm(`¿Desea borrar definitivamente la factura N° ${tx.invoiceNumber}?`)) {
                                                  deleteTransaction(db, tx.id);
                                                  toast({ title: "Factura Borrada", description: `La factura N° ${tx.invoiceNumber} fue eliminada.` });
                                                }
                                              }}
                                              title="Borrar factura"
                                            >
                                              <Trash2 className="h-3.5 w-3.5 text-destructive" />
                                            </Button>
                                          </div>
                                        </div>
                                        <div className="flex justify-between text-[10px] text-muted-foreground">
                                          <span className="truncate max-w-[200px]">{tx.entityName}</span>
                                          <span>{new Date(tx.issueDate).toLocaleDateString()}</span>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              ) : (
                                <div className="flex flex-col items-center justify-center h-full text-muted-foreground opacity-50 space-y-2 py-10">
                                  <ReceiptText className="h-10 w-10" />
                                  <p className="text-xs italic">No se encontraron facturas con esa búsqueda.</p>
                                </div>
                              );
                              })()}
                            </ScrollArea>
                          </>
                        );
                      })()}
                    </TabsContent>

                    <TabsContent value="documents" className="space-y-4">
                      <div className="flex items-center justify-between">
                        <h4 className="text-sm font-bold text-foreground">Archivos Adjuntos (Word / PDF)</h4>
                        <Button 
                          size="sm" 
                          variant="outline" 
                          className="gap-2" 
                          disabled={!editingProject || isUploading}
                          onClick={() => docInputRef.current?.click()}
                        >
                          {isUploading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Upload className="h-3 w-3" />}
                          Subir Word / PDF
                        </Button>
                        <input type="file" ref={docInputRef} className="hidden" accept=".docx,.doc,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword,.pdf,application/pdf,image/*" onChange={handleDocUpload} />
                      </div>

                      <ScrollArea className="h-[300px] rounded-lg border bg-muted/30 p-4">
                        {editingProject?.documents && editingProject.documents.length > 0 ? (
                          <div className="space-y-3">
                            {editingProject.documents.map((doc) => (
                              <div key={doc.id} className="flex items-center justify-between p-3 bg-card rounded-lg border shadow-sm group">
                                <div className="flex items-center gap-3 overflow-hidden">
                                  <div className="h-8 w-8 rounded bg-red-100 flex items-center justify-center shrink-0">
                                    <FileText className="h-4 w-4 text-red-600" />
                                  </div>
                                  <div className="flex flex-col min-w-0">
                                    <span className="text-xs font-bold text-foreground truncate">{doc.name}</span>
                                    <span className="text-[10px] text-muted-foreground">{(doc.size / 1024).toFixed(1)} KB • {new Date(doc.createdAt).toLocaleDateString()}</span>
                                  </div>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => handleDownloadDoc(doc)}>
                                    <Download className="h-3 w-3" />
                                  </Button>
                                  <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => deleteDocumentFromProject(db, editingProject.id, doc.id)}>
                                    <Trash2 className="h-3 w-3" />
                                  </Button>
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="flex flex-col items-center justify-center h-full text-muted-foreground opacity-50 space-y-2 py-10">
                            <FileDown className="h-10 w-10" />
                            <p className="text-xs italic">No hay documentos cargados.</p>
                          </div>
                        )}
                      </ScrollArea>
                    </TabsContent>
                  </Tabs>

                  <DialogFooter className="mt-6">
                    <Button className="w-full bg-primary" onClick={handleCreateOrUpdateProject}>
                      {editingProject ? 'Guardar Cambios' : 'Crear Proyecto'}
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
              </div>

              <Dialog open={isSuppliesDialogOpen} onOpenChange={setIsSuppliesDialogOpen}>
                <DialogContent className="sm:max-w-[900px] w-[95vw] max-h-[85vh] flex flex-col p-6 overflow-hidden">
                  <DialogHeader className="pb-4 border-b">
                    <DialogTitle className="flex items-center gap-2 text-xl font-bold font-headline text-foreground"><Sliders className="h-5 w-5 text-primary" /> Control de Suministros Autorizados de la OC</DialogTitle>
                    <CardDescription>
                      Edite libremente los códigos, cantidades, precios y descripciones de los artículos de la Orden de Compra (OC). Los cambios se aplicarán al guardar el proyecto.
                    </CardDescription>
                  </DialogHeader>

                  <div className="flex-1 overflow-y-auto my-4 border rounded-xl bg-card">
                    <Table>
                      <TableHeader className="bg-muted/50 sticky top-0 z-10">
                        <TableRow>
                          <TableHead className="w-[110px]">Código SV</TableHead>
                          <TableHead className="w-[260px]">Descripción</TableHead>
                          <TableHead className="w-[80px] text-right">Cantidad</TableHead>
                          <TableHead className="w-[95px] text-right">Precio Venta ($)</TableHead>
                          <TableHead className="w-[95px] text-right">Total ($)</TableHead>
                          <TableHead className="w-[140px]">Jerarquía / Tipo</TableHead>
                          <TableHead className="w-[50px] text-center">Acción</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {newProjectProducts.length > 0 ? (
                          newProjectProducts.map((p, idx) => (
                            <TableRow key={idx} className="hover:bg-muted/30">
                              <TableCell className="p-2">
                                <Input 
                                  className="h-8 text-xs font-mono" 
                                  value={p.code} 
                                  onChange={e => handleUpdateProductProperty(idx, 'code', e.target.value)} 
                                  placeholder="CÓDIGO" 
                                />
                              </TableCell>
                              <TableCell className="p-2">
                                <Input 
                                  className="h-8 text-xs" 
                                  value={p.description} 
                                  onChange={e => handleUpdateProductProperty(idx, 'description', e.target.value)} 
                                  placeholder="Descripción del producto" 
                                />
                              </TableCell>
                              <TableCell className="p-2">
                                <Input 
                                  type="number"
                                  className="h-8 text-xs text-right" 
                                  value={p.quantity} 
                                  onChange={e => handleUpdateProductProperty(idx, 'quantity', Number(e.target.value))} 
                                />
                              </TableCell>
                              <TableCell className="p-2">
                                <Input 
                                  type="number"
                                  className="h-8 text-xs text-right" 
                                  value={p.unitPrice} 
                                  onChange={e => handleUpdateProductProperty(idx, 'unitPrice', Number(e.target.value))} 
                                />
                              </TableCell>
                              <TableCell className="p-2 text-right text-xs font-bold text-foreground">
                                ${(p.quantity * p.unitPrice).toFixed(2)}
                              </TableCell>
                              <TableCell className="p-2">
                                <select
                                  className="w-full h-8 text-[11px] rounded border bg-background px-1 text-foreground"
                                  value={p.parentCode || '__PARENT__'}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    handleUpdateProductProperty(idx, 'parentCode', val === '__PARENT__' ? undefined : val);
                                  }}
                                >
                                  <option value="__PARENT__">🌟 Renglón Oficial</option>
                                  {newProjectProducts
                                    .filter((_, i) => i !== idx && !_.parentCode)
                                    .map(op => (
                                      <option key={op.code} value={op.code}>
                                        📦 Insumo de: [{op.code}]
                                      </option>
                                    ))}
                                </select>
                              </TableCell>
                              <TableCell className="p-2 text-center">
                                <Button 
                                  variant="ghost" 
                                  size="icon" 
                                  type="button"
                                  className="h-7 w-7 text-destructive hover:bg-destructive/10" 
                                  onClick={() => setNewProjectProducts(newProjectProducts.filter((_, i) => i !== idx))}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))
                        ) : (
                          <TableRow>
                            <TableCell colSpan={7} className="h-32 text-center text-muted-foreground italic text-xs">
                              No hay productos en esta Orden de Compra. Agregue uno abajo.
                            </TableCell>
                          </TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </div>

                  <div className="bg-muted/40 p-4 rounded-xl border space-y-3 shrink-0">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Agregar Nuevo Artículo</h4>
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                      <Input 
                        className="h-9 text-xs" 
                        placeholder="Código" 
                        value={tempProduct.code} 
                        onChange={e => setTempProduct({...tempProduct, code: e.target.value})} 
                      />
                      <Input 
                        className="h-9 text-xs sm:col-span-2" 
                        placeholder="Descripción del producto" 
                        value={tempProduct.description} 
                        onChange={e => setTempProduct({...tempProduct, description: e.target.value})} 
                      />
                      <div className="flex gap-2">
                        <Input 
                          type="number" 
                          className="h-9 text-xs text-right w-1/2" 
                          placeholder="Cant." 
                          value={tempProduct.quantity} 
                          onChange={e => setTempProduct({...tempProduct, quantity: Number(e.target.value)})} 
                        />
                        <Input 
                          type="number" 
                          className="h-9 text-xs text-right w-1/2" 
                          placeholder="Precio ($)" 
                          value={tempProduct.unitPrice || ''} 
                          onChange={e => setTempProduct({...tempProduct, unitPrice: Number(e.target.value)})} 
                        />
                      </div>
                    </div>
                    <div className="flex justify-between items-center gap-4 pt-2">
                      <Button 
                        variant="outline" 
                        size="sm" 
                        type="button"
                        className="gap-1.5 h-9 text-xs shrink-0" 
                        onClick={handleAddProductToProject}
                      >
                        <Plus className="h-3.5 w-3.5" /> Añadir Artículo
                      </Button>
                      <div className="text-right">
                        <span className="text-[10px] text-muted-foreground uppercase font-bold block leading-none mb-1">Valor Oficial de la OC (Renglones Principales)</span>
                        <span className="text-lg font-black text-primary">
                          ${newProjectProducts.filter(p => !p.parentCode).reduce((acc, curr) => acc + (curr.quantity * curr.unitPrice), 0).toFixed(2)}
                        </span>
                        {newProjectProducts.filter(p => !!p.parentCode).length > 0 && (
                          <span className="block text-[9px] text-muted-foreground">
                            ({newProjectProducts.filter(p => !!p.parentCode).length} insumos de bodega vinculados)
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <DialogFooter className="mt-4 gap-2 pt-4 border-t shrink-0">
                    <Button
                      type="button"
                      className="w-full bg-primary font-bold text-white hover:bg-primary/90 gap-2"
                      onClick={async () => {
                        const officialSum = Number(
                          newProjectProducts
                            .filter(p => !p.parentCode)
                            .reduce((acc, curr) => acc + ((Number(curr.quantity) || 0) * (Number(curr.unitPrice) || 0)), 0)
                            .toFixed(2)
                        )
                        if (officialSum > 0) {
                          setNewProject(prev => ({ ...prev, targetSaleAmount: officialSum }))
                        }
                        if (editingProject) {
                          try {
                            await updateProject(db, editingProject.id, {
                              expectedProducts: newProjectProducts,
                              ...(officialSum > 0 ? { targetSaleAmount: officialSum } : {}),
                            })
                            toast({
                              title: "✅ Suministros guardados",
                              description: "Los renglones quedaron actualizados directamente en la base de datos.",
                            })
                          } catch (err: any) {
                            toast({ title: "Error al guardar suministros", description: err.message, variant: "destructive" })
                            return
                          }
                        }
                        setIsSuppliesDialogOpen(false)
                      }}
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      {editingProject ? 'Guardar Suministros en Base de Datos' : 'Confirmar y Regresar'}
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>

              {/* Diálogo de Configuración de Kits e Insumos de Bodega */}
              <Dialog open={isKitConfigOpen} onOpenChange={setIsKitConfigOpen}>
                <DialogContent className="sm:max-w-[850px] w-[95vw] max-h-[85vh] flex flex-col p-6 overflow-hidden">
                  <DialogHeader className="pb-3 border-b shrink-0">
                    <DialogTitle className="flex items-center gap-2 text-xl font-bold font-headline text-foreground">
                      <Layers className="h-5 w-5 text-primary" />
                      Estructuración de Licitación: Kits y Componentes de Bodega
                    </DialogTitle>
                    <CardDescription className="text-xs">
                      Defina los Renglones Oficiales contratados con el cliente y asigne cuáles productos son insumos de bodega que componen cada renglón.
                    </CardDescription>
                  </DialogHeader>

                  <div className="flex-1 overflow-y-auto my-3 space-y-4 pr-1">
                    {/* Botón seguro para Deshacer Agrupación cuando existen insumos vinculados */}
                    {(currentProject?.expectedProducts || []).some(p => !!p.parentCode) && (
                      <div className="p-3.5 bg-rose-50/70 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-900/60 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-sm">
                        <div className="text-xs space-y-0.5">
                          <span className="font-bold text-rose-800 dark:text-rose-300 flex items-center gap-1.5">
                            <RefreshCw className="h-3.5 w-3.5 text-rose-600" />
                            {(currentProject?.expectedProducts || []).filter(p => !!p.parentCode).length} producto(s) están agrupados como insumos
                          </span>
                          <p className="text-muted-foreground text-[11px] max-w-xl">
                            Si agrupaste el proyecto por error, presiona este botón para separar todos los renglones y restaurar automáticamente el Monto OC completo.
                          </p>
                        </div>
                        <Button
                          size="sm"
                          variant="destructive"
                          className="h-8 text-xs font-bold shrink-0 gap-1.5"
                          onClick={handleUnlinkAllItems}
                        >
                          <RefreshCw className="h-3.5 w-3.5" /> Deshacer Toda Agrupación
                        </Button>
                      </div>
                    )}

                    {/* Nota de uso controlado */}
                    <div className="p-3 bg-muted/40 border rounded-xl text-[11px] text-muted-foreground flex items-center gap-2">
                      <Info className="h-4 w-4 text-primary shrink-0" />
                      <span>
                        Asigna individualmente fila por fila solo los productos de bodega que sean accesorios/insumos de un renglón oficial. Así evitas unir accidentalmente el resto de tu licitación.
                      </span>
                    </div>

                    {/* Tabla de asignación producto por producto */}
                    <div className="border rounded-xl overflow-hidden bg-card">
                      <Table className="text-xs">
                        <TableHeader className="bg-muted/50 sticky top-0 z-10">
                          <TableRow>
                            <TableHead className="w-[110px]">Código</TableHead>
                            <TableHead>Descripción del Producto</TableHead>
                            <TableHead className="w-[80px] text-right">Cant.</TableHead>
                            <TableHead className="w-[230px]">Tipo / Pertenencia</TableHead>
                            <TableHead className="w-[70px] text-center">Acción</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {(currentProject?.expectedProducts || []).map((p, idx) => {
                            const isChild = !!p.parentCode;
                            return (
                              <TableRow key={idx} className={cn(isChild ? "bg-muted/10" : "font-semibold")}>
                                <TableCell className="font-mono text-primary font-bold">
                                  {p.code || `R-${idx + 1}`}
                                </TableCell>
                                <TableCell>
                                  <div className="flex flex-col">
                                    <span className={cn(isChild ? "text-muted-foreground text-[11px]" : "font-bold text-foreground")}>
                                      {isChild && "↳ Insumo: "} {p.description}
                                    </span>
                                    {p.unitPrice > 0 && (
                                      <span className="text-[10px] text-muted-foreground">
                                        Precio: ${p.unitPrice.toFixed(2)} c/u • Subtotal: ${(p.quantity * p.unitPrice).toFixed(2)}
                                      </span>
                                    )}
                                  </div>
                                </TableCell>
                                <TableCell className="text-right font-mono">{p.quantity}</TableCell>
                                <TableCell>
                                  <select
                                    className="w-full h-8 text-xs rounded-md border border-input bg-background px-2 py-1 shadow-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                                    value={p.parentCode || '__PARENT__'}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      const updated = (currentProject?.expectedProducts || []).map((it, i) => {
                                        if (i === idx) {
                                          if (val === '__PARENT__' || !val) {
                                            const { parentCode, quantityPerParent, ...rest } = it;
                                            return rest;
                                          } else {
                                            return { ...it, parentCode: val };
                                          }
                                        }
                                        if (it.code === val) {
                                          return { ...it, isKit: true };
                                        }
                                        return it;
                                      });
                                      if (currentProject) {
                                        updateProject(db, currentProject.id, { expectedProducts: updated });
                                      }
                                    }}
                                  >
                                    <option value="__PARENT__">🌟 Renglón Oficial (Licitación)</option>
                                    {(currentProject?.expectedProducts || [])
                                      .filter((_, i) => i !== idx && !_.parentCode)
                                      .map(op => (
                                        <option key={op.code} value={op.code}>
                                          📦 Insumo de: [{op.code}] {op.description.slice(0, 22)}...
                                        </option>
                                      ))}
                                  </select>
                                </TableCell>
                                <TableCell className="text-center">
                                  {isChild && (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-7 text-[10px] text-destructive hover:bg-destructive/10 px-2"
                                      onClick={() => handleUnlinkItem(p.code)}
                                      title="Desvincular (volver a convertir en Renglón Oficial)"
                                    >
                                      Desvincular
                                    </Button>
                                  )}
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  </div>

                  <DialogFooter className="border-t pt-3 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 shrink-0">
                    <div className="text-xs text-muted-foreground flex items-center gap-2">
                      <span>Monto Oficial OC (Renglones Principales):</span>
                      <strong className="text-primary font-mono text-sm">
                        ${(currentProject?.expectedProducts || [])
                          .filter(p => !p.parentCode)
                          .reduce((acc, curr) => acc + (curr.quantity * curr.unitPrice), 0)
                          .toFixed(2)}
                      </strong>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-6 text-[10px] px-2 text-blue-600 hover:bg-blue-50"
                        onClick={() => {
                          const officialTotal = (currentProject?.expectedProducts || [])
                            .filter(p => !p.parentCode)
                            .reduce((acc, curr) => acc + (curr.quantity * curr.unitPrice), 0);
                          if (currentProject && officialTotal > 0) {
                            updateProject(db, currentProject.id, { targetSaleAmount: officialTotal });
                            toast({ title: "Monto OC Ajustado", description: `Presupuesto del proyecto actualizado a $${officialTotal.toFixed(2)}.` });
                          }
                        }}
                      >
                        Sincronizar Presupuesto
                      </Button>
                    </div>
                    <Button className="bg-primary text-white w-full sm:w-auto" onClick={() => setIsKitConfigOpen(false)}>
                      Listo / Cerrar
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </div>

            {/* Filter and Search Bar for Projects */}
            {(() => {
              const activeCount = projects.filter(p => p.status !== 'completed').length;
              const completedCount = projects.filter(p => p.status === 'completed').length;
              const allCount = projects.length;

              const filteredProjects = projects.filter(p => {
                // Tab filter
                if (projectFilterTab === 'active' && p.status === 'completed') return false;
                if (projectFilterTab === 'completed' && p.status !== 'completed') return false;

                // Search query filter
                if (projectSearchQuery.trim()) {
                  const q = projectSearchQuery.trim().toLowerCase();
                  const nameMatch = p.name.toLowerCase().includes(q);
                  const poMatch = p.purchaseOrder.toLowerCase().includes(q);
                  const customerMatch = (p.customerName || '').toLowerCase().includes(q);
                  return nameMatch || poMatch || customerMatch;
                }

                return true;
              });

              return (
                <>
                  <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4 bg-card/60 p-2.5 rounded-xl border mb-6">
                    <div className="flex items-center gap-1 bg-muted/60 p-1 rounded-lg overflow-x-auto">
                      <Button
                        variant={projectFilterTab === 'active' ? 'default' : 'ghost'}
                        size="sm"
                        className="h-8 text-xs font-bold gap-1.5 shrink-0"
                        onClick={() => setProjectFilterTab('active')}
                      >
                        <PlayCircle className="h-3.5 w-3.5 text-emerald-500" />
                        En Curso
                        <Badge variant="secondary" className="ml-1 text-[10px] px-1.5 py-0 h-4 font-mono">
                          {activeCount}
                        </Badge>
                      </Button>

                      <Button
                        variant={projectFilterTab === 'completed' ? 'default' : 'ghost'}
                        size="sm"
                        className="h-8 text-xs font-bold gap-1.5 shrink-0"
                        onClick={() => setProjectFilterTab('completed')}
                      >
                        <Archive className="h-3.5 w-3.5 text-blue-500" />
                        Archivados / Entregados
                        <Badge variant="secondary" className="ml-1 text-[10px] px-1.5 py-0 h-4 font-mono">
                          {completedCount}
                        </Badge>
                      </Button>

                      <Button
                        variant={projectFilterTab === 'all' ? 'default' : 'ghost'}
                        size="sm"
                        className="h-8 text-xs font-bold gap-1.5 shrink-0"
                        onClick={() => setProjectFilterTab('all')}
                      >
                        <Layers className="h-3.5 w-3.5 text-amber-500" />
                        Todos
                        <Badge variant="secondary" className="ml-1 text-[10px] px-1.5 py-0 h-4 font-mono">
                          {allCount}
                        </Badge>
                      </Button>
                    </div>

                    <div className="relative w-full md:w-72">
                      <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                      <Input
                        placeholder="Buscar por nombre, OC o cliente..."
                        className="pl-8 h-9 text-xs"
                        value={projectSearchQuery}
                        onChange={(e) => setProjectSearchQuery(e.target.value)}
                      />
                      {projectSearchQuery && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="absolute right-1 top-1 h-7 w-7 text-muted-foreground"
                          onClick={() => setProjectSearchQuery('')}
                        >
                          <XCircle className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>

                  {filteredProjects.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                      {filteredProjects.map(p => {
                        const getWarrantyStatus = () => {
                          if (!p.warrantyStartDate || !p.warrantyMonths) return null;
                          const start = new Date(p.warrantyStartDate);
                          const end = new Date(start);
                          end.setMonth(end.getMonth() + p.warrantyMonths);
                          const now = new Date();
                          
                          const diffTime = end.getTime() - now.getTime();
                          const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

                          if (diffDays < 0) {
                            return { text: "GARANTÍA VENCIDA", color: "bg-destructive text-white border-destructive" };
                          } else if (diffDays <= 30) {
                            return { text: `GARANTÍA VENCE EN ${diffDays} DÍAS`, color: "bg-red-500 text-white border-red-500" };
                          } else {
                            return { text: `GARANTÍA: ${end.toLocaleDateString()}`, color: "bg-blue-100 text-blue-700 border-blue-200" };
                          }
                        };
                        const warranty = getWarrantyStatus();

                        return (
                          <Card 
                            key={p.id} 
                            className={cn(
                              "cursor-pointer border-2 transition-all flex flex-col", 
                              selectedProjectId === p.id ? "border-primary bg-primary/5" : "hover:border-primary/50",
                              p.status === 'completed' && "opacity-80 border-slate-700/50 bg-slate-900/40"
                            )}
                            onClick={() => setSelectedProjectId(p.id)}
                            onDoubleClick={(e) => openEditProject(e, p)}
                            title="Doble clic para abrir y ver suministros/documentos"
                          >
                            <CardHeader className="p-4 pb-2">
                              <div className="flex justify-between items-start gap-2">
                                <CardTitle className="text-sm font-bold text-foreground truncate">{p.name}</CardTitle>
                                <div className="flex flex-col items-end gap-1">
                                  <Badge variant="outline" className="text-[9px] uppercase font-mono shrink-0">{p.purchaseOrder}</Badge>
                                  {p.status === 'completed' && <Badge className="text-[8px] bg-green-600 border-none text-white font-bold">ENTREGADO / ARCHIVADO</Badge>}
                                  {p.aiInstructions && (
                                    <Badge variant="outline" className="text-[8px] bg-purple-500/10 text-purple-600 dark:text-purple-300 border-purple-500/30 font-bold flex items-center gap-1">
                                      <Sparkles className="h-2.5 w-2.5" /> Reglas IA
                                    </Badge>
                                  )}
                                  {warranty && <Badge className={cn("text-[8px] border", warranty.color)}>{warranty.text}</Badge>}
                                </div>
                              </div>
                              <CardDescription className="text-xs truncate">{p.customerName}</CardDescription>
                            </CardHeader>
                            <CardContent className="p-4 pt-0 space-y-4 flex-1">
                              <div className="space-y-2">
                                <div className="flex justify-between text-[10px] font-bold uppercase text-muted-foreground">
                                  <span>Suministros</span>
                                  <span>Obj: ${p.targetSaleAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                </div>
                                {p.expectedProducts.slice(0, 2).map(ep => (
                                  <div key={ep.code} className="space-y-1">
                                    <div className="flex justify-between text-[9px]">
                                      <span className="truncate max-w-[150px] font-medium text-foreground">{ep.description}</span>
                                      <span className="text-muted-foreground">{getProductProgress(ep, p.id).toFixed(0)}%</span>
                                    </div>
                                    <Progress value={getProductProgress(ep, p.id)} className="h-1" />
                                  </div>
                                ))}
                                {p.documents.length > 0 && (
                                  <div className="flex flex-wrap items-center gap-1 pt-2">
                                    <Badge variant="secondary" className="text-[8px] gap-1 px-1.5 h-4">
                                      <FileText className="h-2 w-2" /> {p.documents.length} Docs
                                    </Badge>
                                    {p.deliveryDeadline && (
                                      <Badge variant="outline" className="text-[8px] px-1.5 h-4 border-blue-500/40 text-blue-500 truncate max-w-[140px]">
                                        Plazo: {p.deliveryDeadline}
                                      </Badge>
                                    )}
                                  </div>
                                )}
                              </div>
                            </CardContent>
                            <CardFooter className="p-2 pt-0 border-t flex justify-between gap-1">
                              <Button variant="ghost" size="icon" className="h-8 w-8" onClick={(e) => openEditProject(e, p)} title="Configuración / Documentos">
                                <Pencil className="h-4 w-4" />
                              </Button>
                              <Button variant="ghost" size="icon" className="h-8 w-8 text-green-600" onClick={(e) => handleExportProject(e, p)} title="Exportar Rentabilidad (Excel)">
                                <FileDown className="h-4 w-4" />
                              </Button>
                              <Button variant="ghost" size="icon" className="h-8 w-8 text-blue-600 hover:bg-blue-50" onClick={(e) => {
                                e.stopPropagation();
                                setSourceProjectToMerge(p);
                                setIsMergeDialogOpen(true);
                              }} title="Unir con otro proyecto">
                                <GitMerge className="h-4 w-4" />
                              </Button>
                              <Button 
                                variant="ghost" 
                                size="icon" 
                                className={cn("h-8 w-8", p.status === 'completed' ? "text-emerald-500 hover:bg-emerald-500/10" : "text-muted-foreground hover:bg-muted")} 
                                onClick={(e) => toggleProjectStatus(e, p)} 
                                title={p.status === 'completed' ? "Reabrir Proyecto (Mover a En Curso)" : "Archivar / Finalizar Proyecto"}
                              >
                                {p.status === 'completed' ? <PlayCircle className="h-4 w-4" /> : <CheckCircle className="h-4 w-4" />}
                              </Button>
                              <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" onClick={(e) => handleDeleteProject(e, p.id)} title="Eliminar">
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </CardFooter>
                          </Card>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="py-16 border-2 border-dashed rounded-xl text-center space-y-3 bg-card/30">
                      <Archive className="h-10 w-10 mx-auto text-muted-foreground opacity-40" />
                      <div className="space-y-1">
                        <h4 className="text-sm font-bold text-foreground">No se encontraron proyectos</h4>
                        <p className="text-xs text-muted-foreground">
                          {projectFilterTab === 'completed' 
                            ? "No hay proyectos archivados o finalizados en este momento." 
                            : projectSearchQuery 
                            ? `No coinciden proyectos con "${projectSearchQuery}".` 
                            : "No hay proyectos activos registrados."}
                        </p>
                      </div>
                      {projectSearchQuery && (
                        <Button size="sm" variant="outline" className="text-xs" onClick={() => setProjectSearchQuery('')}>
                          Limpiar búsqueda
                        </Button>
                      )}
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        </TabsContent>

        <TabsContent value="purchases">
          {!selectedProjectId ? (
            <div className="py-20 text-center border-2 border-dashed rounded-lg opacity-40 flex flex-col items-center gap-4 px-4">
               <Package className="h-10 w-10 text-muted-foreground" />
               <p className="text-muted-foreground text-sm">Seleccione un proyecto para registrar facturas o Créditos Fiscales DTE V3.</p>
            </div>
          ) : (
            <div className="space-y-6">
              <div className="flex justify-center">
                <Tabs value={purchaseMode} onValueChange={(v: any) => setPurchaseMode(v)} className="w-full max-w-2xl">
                  <TabsList className="grid w-full grid-cols-2 sm:grid-cols-4 h-auto">
                    <TabsTrigger value="ai" className="gap-1.5 text-xs py-2"><Upload className="h-3.5 w-3.5" /> JSON Individual</TabsTrigger>
                    <TabsTrigger value="bulk" className="gap-1.5 text-xs py-2 font-bold data-[state=active]:bg-blue-600 data-[state=active]:text-white">
                      <Layers className="h-3.5 w-3.5" /> Carga Masiva
                      {bulkItems.length > 0 && (
                        <Badge variant="secondary" className="ml-1 h-4 px-1.5 text-[9px] font-mono">
                          {bulkItems.length}
                        </Badge>
                      )}
                    </TabsTrigger>
                    <TabsTrigger value="manual" className="gap-1.5 text-xs py-2"><Pencil className="h-3.5 w-3.5" /> Manual</TabsTrigger>
                    <TabsTrigger value="internal" className="gap-1.5 text-xs py-2"><Package className="h-3.5 w-3.5" /> Tienda Matriz</TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>

              {purchaseMode === 'ai' ? (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                  <Card>
                    <CardHeader><CardTitle className="text-lg">Importar DTE</CardTitle></CardHeader>
                    <CardContent className="space-y-6">
                      <Select value={selectedSupplierId} onValueChange={setSelectedSupplierId}>
                        <SelectTrigger><SelectValue placeholder="Seleccionar Proveedor" /></SelectTrigger>
                        <SelectContent>{suppliers.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
                      </Select>
                      <div 
                        className={cn("border-2 border-dashed rounded-xl p-8 flex flex-col items-center justify-center gap-4 cursor-pointer", isDragging ? "bg-primary/5 border-primary" : "border-border")}
                        onDragOver={e => { e.preventDefault(); setIsDragging(true); }}
                        onDragLeave={() => setIsDragging(false)}
                        onDrop={handleDrop}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <input type="file" ref={fileInputRef} className="hidden" accept=".json" multiple onChange={handleFileUpload} />
                        <Upload className="h-10 w-10 text-muted-foreground" />
                        <div className="text-center px-2">
                          <p className="text-sm font-bold text-foreground">Arrastrar DTE V3</p>
                          <p className="text-[10px] text-muted-foreground uppercase mt-1">Soporta Códigos 01 y 03 de Hacienda</p>
                        </div>
                      </div>
                      <Button className="w-full h-12 bg-primary" onClick={() => handleProcessData()} disabled={isProcessing || !jsonInput}>
                        {isProcessing ? <Loader2 className="animate-spin mr-2 h-4 w-4" /> : "Validar contra OC"}
                      </Button>
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader className="pb-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <CardTitle className="text-lg flex items-center gap-2">
                          Validación y Unificación con OC
                        </CardTitle>
                        {mappedData && (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={isMatchingInvoiceAI}
                              onClick={() => runAiInvoiceInterpretation(mappedData.items || [], currentProject)}
                              className="h-7 text-[10px] gap-1 border-blue-500/40 text-blue-500 hover:bg-blue-500/10 font-bold"
                              title="La IA analiza las descripciones del proveedor y las unifica con los ítems de la Orden de Compra"
                            >
                              {isMatchingInvoiceAI ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                              Interpretar con IA
                            </Button>
                            {(mappedData.items?.length || 0) > 1 && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={handleMergeUnifiedInvoiceRows}
                                className="h-7 text-[10px] gap-1 border-emerald-500/40 text-emerald-600 hover:bg-emerald-500/10 font-bold"
                                title="Une varios productos de esta factura que pertenecen al mismo ítem de la OC en 1 sola línea consolidada"
                              >
                                <GitMerge className="h-3 w-3" />
                                Fusionar en 1 Ítem OC
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                    </CardHeader>
                    <CardContent>
                      {mappedData ? (
                        <div className="space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <Badge 
                              variant="secondary" 
                              className={cn(
                                "uppercase text-[10px] font-bold gap-1",
                                (mappedData.documentType === '05' || (mappedData as any).isCreditNote)
                                  ? "bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30"
                                  : mappedData.documentType === '03'
                                  ? "bg-primary/10 text-primary"
                                  : "bg-blue-500/10 text-blue-600"
                              )}
                            >
                              DTE: {(mappedData.documentType === '05' || (mappedData as any).isCreditNote) 
                                ? 'NOTA DE CRÉDITO (Tipo 05)' 
                                : mappedData.documentType === '03' 
                                ? 'CRÉDITO FISCAL' 
                                : 'FACTURA'} • {mappedData.items?.length || 0} productos
                            </Badge>
                            {!(mappedData.documentType === '05' || (mappedData as any).isCreditNote) && currentProject?.expectedProducts && currentProject.expectedProducts.length > 0 && (
                              <div className="flex items-center gap-1.5">
                                <span className="text-[10px] font-bold text-muted-foreground">Unificar toda la factura en:</span>
                                <select
                                  value=""
                                  onChange={(e) => {
                                    const targetCode = e.target.value;
                                    if (!targetCode) return;
                                    const allMap: Record<number, string> = {};
                                    (mappedData.items || []).forEach((_, i) => {
                                      allMap[i] = targetCode;
                                    });
                                    setItemMappings(allMap);
                                    toast({
                                      title: 'Factura Unificada al Renglón',
                                      description: `Todos los productos de esta factura se unificaron en [${targetCode}].`,
                                    });
                                  }}
                                  className="h-7 text-[10px] rounded border bg-background px-2 font-bold text-primary"
                                >
                                  <option value="">-- Seleccionar Ítem OC --</option>
                                  {currentProject.expectedProducts.map((ep) => (
                                    <option key={ep.code} value={ep.code}>
                                      🔗 Unificar todo en [{ep.code}] {ep.description.slice(0, 28)}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}
                          </div>

                          {/* Panel Inteligente de Nota de Crédito (Tipo 05) */}
                          {(mappedData.documentType === '05' || (mappedData as any).isCreditNote) && (() => {
                            const targetRelDoc = mappedData.relatedDocumentNumber?.trim().toLowerCase();
                            const foundTx = transactions.find(t =>
                              !t.isVoided && (
                                (targetRelDoc && t.invoiceNumber && t.invoiceNumber.trim().toLowerCase() === targetRelDoc) ||
                                (targetRelDoc && t.numeroControl && t.numeroControl.trim().toLowerCase() === targetRelDoc) ||
                                (targetRelDoc && t.relatedDocumentNumber && t.relatedDocumentNumber.trim().toLowerCase() === targetRelDoc)
                              )
                            );

                            return (
                              <div className="p-3.5 bg-amber-500/10 border-2 border-amber-500/30 rounded-xl space-y-3">
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                  <div className="flex items-center gap-2">
                                    <div className="p-2 bg-amber-500/20 text-amber-700 dark:text-amber-400 rounded-lg">
                                      <FileSearch className="h-5 w-5" />
                                    </div>
                                    <div>
                                      <h4 className="font-bold text-sm text-foreground flex items-center gap-1.5">
                                        <span>Interpretación IA: Nota de Crédito (Tipo 05)</span>
                                        <Badge variant="outline" className="text-[9px] border-amber-500/40 text-amber-600 bg-amber-500/10 font-bold">
                                          Ajuste / Anulación
                                        </Badge>
                                      </h4>
                                      <p className="text-[11px] text-muted-foreground">
                                        La IA detectó una Nota de Crédito por valor de <strong className="text-foreground">-${mappedData.totalAmount?.toFixed(2)}</strong>.
                                      </p>
                                    </div>
                                  </div>
                                </div>

                                <div className="p-2.5 bg-card rounded-lg border text-xs space-y-1.5">
                                  <div className="flex justify-between items-center">
                                    <span className="text-muted-foreground">Documento Original que modifica:</span>
                                    <span className="font-mono font-bold text-primary">
                                      {mappedData.relatedDocumentNumber || 'No especificado en JSON'}
                                      {mappedData.relatedDocumentType === '03' ? ' (Crédito Fiscal)' : ''}
                                    </span>
                                  </div>
                                  {foundTx ? (
                                    <div className="flex justify-between items-center pt-1 border-t text-emerald-600 dark:text-emerald-400">
                                      <span className="font-semibold flex items-center gap-1">
                                        <CheckCircle2 className="h-3.5 w-3.5" /> Transacción Encontrada en Proyecto:
                                      </span>
                                      <span className="font-mono font-bold">
                                        {foundTx.invoiceNumber} (${foundTx.totalAmount.toFixed(2)}) • {foundTx.entityName}
                                      </span>
                                    </div>
                                  ) : (
                                    <div className="space-y-1.5 pt-1 border-t">
                                      <div className="flex justify-between items-center text-amber-600 font-semibold text-[11px]">
                                        <span>No se encontró automáticamente por código.</span>
                                        <span className="text-[10px] italic">Seleccione manualmente:</span>
                                      </div>
                                      <select
                                        className="w-full h-7 text-[11px] rounded border bg-background px-2 text-foreground"
                                        value={selectedCreditNoteTargetTxId}
                                        onChange={(e) => setSelectedCreditNoteTargetTxId(e.target.value)}
                                      >
                                        <option value="">-- Seleccionar Crédito Fiscal / Factura a afectar --</option>
                                        {transactions
                                          .filter(t => t.projectId === selectedProjectId && !t.isVoided && t.type === 'purchase')
                                          .map(t => (
                                            <option key={t.id} value={t.id}>
                                              [{t.documentType === '03' ? 'CCF' : 'FAC'}] #{t.invoiceNumber} - ${t.totalAmount.toFixed(2)} ({t.entityName})
                                            </option>
                                          ))}
                                      </select>
                                    </div>
                                  )}
                                </div>

                                {/* Botones de Acción para Nota de Crédito */}
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                                  <Button
                                    type="button"
                                    variant="destructive"
                                    className="font-bold text-xs gap-1.5 h-10 w-full"
                                    onClick={() => handleCreditNoteVoid(foundTx?.id || selectedCreditNoteTargetTxId)}
                                    disabled={!foundTx && !selectedCreditNoteTargetTxId}
                                  >
                                    <XCircle className="h-4 w-4" />
                                    Anular Factura Original #{foundTx?.invoiceNumber || (selectedCreditNoteTargetTxId ? 'Seleccionada' : '')}
                                  </Button>
                                  <Button
                                    type="button"
                                    className="bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs gap-1.5 h-10 w-full"
                                    onClick={handleApplyCreditNoteDiscount}
                                  >
                                    <TrendingUp className="h-4 w-4 rotate-180" />
                                    Descontar de Compras (-${mappedData.totalAmount?.toFixed(2)})
                                  </Button>
                                </div>
                              </div>
                            );
                          })()}

                          {/* Banner de Interpretación Semántica de la IA */}
                          {(isMatchingInvoiceAI || aiUnificationSummary) && (
                            <div className="p-2.5 rounded-lg bg-blue-500/10 border border-blue-500/30 text-[11px] flex items-start gap-2">
                              {isMatchingInvoiceAI ? (
                                <>
                                  <Loader2 className="h-4 w-4 text-blue-500 animate-spin shrink-0 mt-0.5" />
                                  <span className="text-foreground font-medium">
                                    Gemini está interpretando las descripciones comerciales del proveedor para unificarlas con la Orden de Compra...
                                  </span>
                                </>
                              ) : (
                                <>
                                  <Bot className="h-4 w-4 text-blue-500 shrink-0 mt-0.5" />
                                  <div className="space-y-0.5">
                                    <span className="font-bold text-blue-500 block text-[10px] uppercase">Interpretación y Unificación IA:</span>
                                    <p className="text-foreground leading-snug">{aiUnificationSummary}</p>
                                  </div>
                                </>
                              )}
                            </div>
                          )}

                          <ScrollArea className="h-[280px] border rounded-lg">
                            <table className="w-full text-[10px]">
                              <thead className="bg-muted sticky top-0 z-10">
                                <tr>
                                  <th className="p-2 text-center w-[44px]">Quitar</th>
                                  <th className="p-2 text-left">Producto en Factura Proveedor</th>
                                  <th className="p-2 text-left min-w-[200px]">Unificar en Ítem de la OC</th>
                                  <th className="p-2 text-right">Cant.</th>
                                  <th className="p-2 text-center">Estado</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y">
                                {mappedData.items?.map((it, idx) => {
                                  const explicitCode = itemMappings[idx];
                                  const isExplicitUnmatched = explicitCode === '__UNMATCHED__';

                                  let projectProduct: any = null;
                                  if (explicitCode && !isExplicitUnmatched) {
                                    projectProduct = currentProject?.expectedProducts?.find(ep => cleanStringLower(ep.code) === cleanStringLower(explicitCode));
                                  }
                                  if (!projectProduct && !isExplicitUnmatched) {
                                    projectProduct = getMatchingExpectedProduct(it, currentProject?.expectedProducts || []);
                                  }
                                  const isExpected = !!projectProduct && !isExplicitUnmatched;
                                  const selectedValue = explicitCode !== undefined 
                                    ? explicitCode 
                                    : (projectProduct ? projectProduct.code : '__UNMATCHED__');
                                  const sameProductCount = (mappedData.items || []).filter((_, iIdx) => {
                                    const c = itemMappings[iIdx] !== undefined
                                      ? itemMappings[iIdx]
                                      : getMatchingExpectedProduct(mappedData.items![iIdx], currentProject?.expectedProducts || [])?.code;
                                    return c && projectProduct && cleanStringLower(c) === cleanStringLower(projectProduct.code);
                                  }).length;
                                  const isJoined = isExpected && (sameProductCount > 1 || (currentProject?.expectedProducts?.length === 1));
                                  const expectedQty = projectProduct ? projectProduct.quantity : 0;
                                  const hasExcess = isExpected && !isJoined && (it.quantity || 0) > expectedQty;
                                  const aiReason = aiMatchReasons[idx];
                                  
                                  return (
                                    <tr key={idx} className={cn(!isExpected && "bg-destructive/5", isJoined && "bg-blue-500/5", hasExcess && "bg-amber-500/5")}>
                                      <td className="p-2 text-center align-middle">
                                        <Button
                                          type="button"
                                          variant="outline"
                                          size="icon"
                                          className="h-7 w-7 bg-rose-600/15 border-rose-500/50 text-rose-500 hover:bg-rose-600 hover:text-white transition-colors shadow-xs"
                                          onClick={() => handleDeleteUploadedItem(idx)}
                                          title="Quitar este ítem de la factura"
                                        >
                                          <Trash2 className="h-3.5 w-3.5" />
                                        </Button>
                                      </td>
                                      <td className="p-2 font-medium">
                                        <div className="flex flex-col">
                                          <span className="font-semibold text-foreground">{it.description}</span>
                                          {it.code && <span className="text-[9px] text-muted-foreground font-mono">Cód Prov: {it.code}</span>}
                                          <span className="text-[9px] text-muted-foreground">
                                            ${(it.unitPrice || 0).toFixed(2)} c/u • Total: <strong className="text-foreground">${(it.lineTotal || (it.quantity || 0) * (it.unitPrice || 0)).toFixed(2)}</strong>
                                          </span>
                                        </div>
                                      </td>
                                      <td className="p-2">
                                        <div className="space-y-1">
                                          <select
                                            value={selectedValue}
                                            onChange={(e) => {
                                              const val = e.target.value;
                                              setItemMappings(prev => ({ ...prev, [idx]: val }));
                                            }}
                                            className="w-full h-7 text-[10px] rounded border bg-background px-2 py-0.5 text-foreground focus:ring-1 focus:ring-primary font-medium"
                                          >
                                            <option value="__UNMATCHED__">📦 No pertenece al proyecto (Enviar a Excedente)</option>
                                            {currentProject?.expectedProducts?.map((ep) => (
                                              <option key={ep.code} value={ep.code}>
                                                {ep.parentCode 
                                                  ? `  ↳ [Insumo: ${ep.code}] ${ep.description.length > 30 ? ep.description.slice(0, 30) + '...' : ep.description} (Req: ${ep.quantity})`
                                                  : `🌟 [Oficial: ${ep.code}] ${ep.description.length > 30 ? ep.description.slice(0, 30) + '...' : ep.description} (OC: ${ep.quantity})`}
                                              </option>
                                            ))}
                                          </select>
                                          {isExpected && (
                                            <div className="flex flex-wrap items-center gap-1 text-[9px] text-emerald-600 dark:text-emerald-400 font-bold">
                                              <Link2 className="h-3 w-3 shrink-0" />
                                              <span>{projectProduct?.code}</span>
                                              {isJoined && (
                                                <Badge variant="outline" className="text-[8px] py-0 px-1.5 border-blue-500/40 text-blue-500 bg-blue-500/10">
                                                  Unificado ({sameProductCount} prods → {projectProduct?.code})
                                                </Badge>
                                              )}
                                            </div>
                                          )}
                                          {aiReason && (
                                            <p className="text-[9px] text-muted-foreground leading-tight flex items-center gap-1">
                                              <Sparkles className="h-2.5 w-2.5 text-blue-500 shrink-0" />
                                              <span className="truncate max-w-[230px]" title={aiReason}>{aiReason}</span>
                                            </p>
                                          )}
                                        </div>
                                      </td>
                                      <td className="p-2 text-right">
                                        <Input
                                          type="number"
                                          value={it.quantity || 0}
                                          onChange={(e) => handleUpdateUploadedItemQty(idx, Number(e.target.value))}
                                          className="h-6 w-16 text-right font-bold text-[10px] p-1 inline-block bg-background"
                                          min={0}
                                        />
                                      </td>
                                      <td className="p-2 text-center">
                                        {!isExpected ? (
                                          <Badge variant="outline" className="text-amber-700 bg-amber-50 border-amber-300 text-[9px]">
                                            EXCEDENTE
                                          </Badge>
                                        ) : isJoined ? (
                                          <Badge className="bg-blue-600 hover:bg-blue-700 text-white text-[9px] font-bold" title={`Unificado dentro del ítem ${projectProduct?.code} de la Orden de Compra`}>
                                            UNIFICADO
                                          </Badge>
                                        ) : hasExcess ? (
                                          <Badge className="bg-amber-500 hover:bg-amber-600 text-white text-[9px] font-bold" title={`La orden de compra solicitaba ${expectedQty} unidades`}>
                                            EXCESO ({expectedQty})
                                          </Badge>
                                        ) : (
                                          <Badge className="bg-green-500 hover:bg-green-600 text-white text-[9px] font-bold" title={`La orden de compra solicitaba ${expectedQty} unidades`}>
                                            OK ({expectedQty})
                                          </Badge>
                                        )}
                                      </td>
                                    </tr>
                                  )
                                })}
                              </tbody>
                            </table>
                          </ScrollArea>

                          {/* Resumen de Grupos Unificados por Ítem de la OC */}
                          {(() => {
                            const groups = new Map<string, { ep: any; count: number; totalCost: number }>();
                            (mappedData.items || []).forEach((it, idx) => {
                              const explicitCode = itemMappings[idx];
                              if (explicitCode === '__UNMATCHED__') return;
                              const ep = explicitCode
                                ? currentProject?.expectedProducts?.find(p => cleanStringLower(p.code) === cleanStringLower(explicitCode))
                                : getMatchingExpectedProduct(it, currentProject?.expectedProducts || []);
                              if (!ep) return;
                              const curr = groups.get(ep.code) || { ep, count: 0, totalCost: 0 };
                              curr.count += 1;
                              curr.totalCost += Number(it.lineTotal) || (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0);
                              groups.set(ep.code, curr);
                            });
                            const groupList = Array.from(groups.values());
                            if (groupList.length === 0) return null;

                            return (
                              <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 space-y-1.5 text-[10px]">
                                <div className="flex items-center justify-between font-bold text-emerald-500">
                                  <span className="flex items-center gap-1">
                                    <Link2 className="h-3.5 w-3.5" />
                                    Resumen de Unificación hacia la Orden de Compra:
                                  </span>
                                  <span>{groupList.length} ítem(s) de la OC</span>
                                </div>
                                {groupList.map(g => (
                                  <div key={g.ep.code} className="flex items-center justify-between text-foreground bg-background/60 px-2 py-1 rounded border">
                                    <span className="truncate max-w-[260px]">
                                      <strong>[{g.ep.code}]</strong> {g.ep.description}
                                    </span>
                                    <span className="font-mono font-bold text-emerald-500 shrink-0">
                                      {g.count} prod(s) unificados • Costo: ${g.totalCost.toFixed(2)}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            );
                          })()}

                          <div className="bg-muted p-3 rounded-lg border text-xs space-y-1">
                            <div className="flex justify-between">
                              <span>{mappedData.documentType === '01' ? 'Subtotal (IVA inc.):' : 'Subtotal (Neto):'}</span>
                              <span className="font-mono">${(mappedData.subtotal || 0).toFixed(2)}</span>
                            </div>
                            <div className="flex justify-between">
                              <span>
                                {mappedData.documentType === '01'
                                  ? 'IVA (13% incluido en precio):'
                                  : mappedData.documentType === '14'
                                  ? 'IVA (Sujeto Excluido 0%):'
                                  : 'IVA (13%):'}
                              </span>
                              <span className="font-bold font-mono">${(mappedData.taxAmount || 0).toFixed(2)}</span>
                            </div>
                            {(mappedData.perceptionAmount || 0) > 0 && (
                              <div className="flex justify-between text-emerald-600 font-semibold">
                                <span>Percepción IVA (1%):</span>
                                <span className="font-mono">+${(mappedData.perceptionAmount || 0).toFixed(2)}</span>
                              </div>
                            )}
                            {(mappedData.retentionAmount || 0) > 0 && (
                              <div className="flex justify-between text-rose-600 font-semibold">
                                <span>Retención IVA (1%):</span>
                                <span className="font-mono">-${(mappedData.retentionAmount || 0).toFixed(2)}</span>
                              </div>
                            )}
                            <div className="flex justify-between text-base font-black border-t mt-2 pt-2">
                              <span>TOTAL:</span>
                              <span className="font-mono">${(mappedData.totalAmount || 0).toFixed(2)}</span>
                            </div>
                          </div>
                          {!(mappedData.documentType === '05' || (mappedData as any).isCreditNote) ? (
                            <Button className="w-full bg-primary font-bold" onClick={handleSavePurchase}>Confirmar Ingreso Unificado al Proyecto</Button>
                          ) : (
                            <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-center text-xs text-amber-700 dark:text-amber-300 font-medium">
                              👆 Utilice los botones del panel superior de Nota de Crédito para <strong>Anular la Factura Original</strong> o <strong>Descontar de Compras</strong>.
                            </div>
                          )}
                        </div>
                      ) : <div className="py-20 text-center text-muted-foreground italic text-xs">Cargue el JSON para interpretar y unificar suministros con la OC.</div>}
                    </CardContent>
                  </Card>
                </div>
              ) : purchaseMode === 'bulk' ? (
                <div className="space-y-6">
                  <Card className="border-blue-500/30 shadow-sm">
                    <CardHeader className="pb-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <CardTitle className="text-lg flex items-center gap-2">
                            <Layers className="h-5 w-5 text-blue-600" />
                            Carga Masiva de Facturas JSON (DTE V3)
                          </CardTitle>
                          <CardDescription className="text-xs mt-0.5">
                            Sube todos los JSON de compra del proyecto de una sola vez (<strong>lectura local instantánea, 0 consumo de cuota IA</strong>) y luego unifica todo junto en 1 sola consulta.
                          </CardDescription>
                        </div>
                        {bulkItems.length > 0 && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setBulkItems([])}
                            className="text-xs text-muted-foreground hover:text-destructive h-8 gap-1"
                          >
                            <Trash2 className="h-3.5 w-3.5" /> Limpiar Cola
                          </Button>
                        )}
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-5">
                      {/* Zona de Arrastre Multi-Archivo */}
                      <div
                        className={cn(
                          "border-2 border-dashed rounded-xl p-8 flex flex-col items-center justify-center gap-3 cursor-pointer transition-all",
                          isBulkDragging
                            ? "bg-blue-500/10 border-blue-500 scale-[1.01]"
                            : "border-border hover:border-blue-500/50 hover:bg-muted/20"
                        )}
                        onDragOver={e => { e.preventDefault(); setIsBulkDragging(true) }}
                        onDragLeave={() => setIsBulkDragging(false)}
                        onDrop={handleBulkDrop}
                        onClick={() => bulkFileInputRef.current?.click()}
                      >
                        <input
                          type="file"
                          ref={bulkFileInputRef}
                          className="hidden"
                          accept=".json"
                          multiple
                          onChange={handleBulkFileInputChange}
                        />
                        <div className="p-3 rounded-full bg-blue-500/10 text-blue-600">
                          <Upload className="h-8 w-8" />
                        </div>
                        <div className="text-center space-y-1">
                          <p className="text-sm font-bold text-foreground">
                            Arrastra todos tus archivos .json aquí o haz clic para seleccionarlos
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            Detecta automáticamente proveedores, CCF (03), Facturas (01), Notas de Crédito (05) y omite duplicados.
                          </p>
                        </div>
                      </div>

                      {/* Banner Post-Guardado con acceso directo a la Interpretación IA */}
                      {lastBulkSavedCount > 0 && bulkItems.length === 0 && (
                        <div className="p-4 rounded-xl border border-emerald-500/40 bg-emerald-50/50 dark:bg-emerald-950/20 flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
                          <div className="flex items-start gap-3">
                            <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
                            <div>
                              <h4 className="text-xs font-bold text-foreground">
                                ¡Listo! Se guardaron {lastBulkSavedCount} factura(s) en {currentProject?.name}
                              </h4>
                              <p className="text-[11px] text-muted-foreground mt-0.5">
                                Ahora puedes darle instrucciones especiales al Copiloto IA (ej. cajas a unidades) o interpretar y unificar todas las facturas contra la OC en 1 sola consulta.
                              </p>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 shrink-0 w-full md:w-auto">
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 text-xs font-bold border-purple-500/40 text-purple-600 hover:bg-purple-50 dark:hover:bg-purple-950/30 gap-1.5"
                              onClick={() => {
                                if (currentProject) {
                                  setCustomInstructionsDraft(currentProject.aiInstructions || '')
                                  setIsProjectChatOpen(true)
                                }
                              }}
                            >
                              <Bot className="h-3.5 w-3.5" /> Dar Indicaciones al Copiloto IA
                            </Button>
                            <Button
                              size="sm"
                              className="h-8 text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white gap-1.5"
                              disabled={isBatchUnifyingProject}
                              onClick={handleBatchUnifyProjectInvoicesWithAI}
                            >
                              {isBatchUnifyingProject ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                              Interpretar y Unificar Todo (IA)
                            </Button>
                          </div>
                        </div>
                      )}

                      {/* Tabla de Vista Previa del Lote */}
                      {bulkItems.length > 0 && (() => {
                        const selectedList = bulkItems.filter(it => it.selected && (it.status === 'ready' || it.status === 'credit_note'))
                        const totalSelectedAmount = selectedList.reduce((acc, it) => acc + (it.isCreditNote ? -Math.abs(it.totalAmount) : it.totalAmount), 0)
                        const totalItemsCount = selectedList.reduce((acc, it) => acc + it.items.length, 0)
                        const readyOrNcCount = bulkItems.filter(it => it.status === 'ready' || it.status === 'credit_note').length
                        const allValidSelected = readyOrNcCount > 0 && selectedList.length === readyOrNcCount

                        return (
                          <div className="space-y-4">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="flex flex-wrap items-center gap-2">
                                <Badge variant="outline" className="font-mono">
                                  Total archivos: {bulkItems.length}
                                </Badge>
                                <Badge className="bg-emerald-600 text-white font-mono">
                                  Seleccionados: {selectedList.length} (${totalSelectedAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                                </Badge>
                                <Badge variant="secondary" className="font-mono">
                                  {totalItemsCount} líneas de productos
                                </Badge>
                              </div>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-7 text-xs font-semibold"
                                onClick={() => {
                                  setBulkItems(prev =>
                                    prev.map(it =>
                                      it.status === 'ready' || it.status === 'credit_note'
                                        ? { ...it, selected: !allValidSelected }
                                        : it
                                    )
                                  )
                                }}
                              >
                                {allValidSelected ? 'Desmarcar todos' : 'Marcar todos los válidos'}
                              </Button>
                            </div>

                            <div className="border rounded-xl overflow-x-auto max-h-[420px] overflow-y-auto">
                              <Table className="text-xs">
                                <TableHeader className="bg-muted/60 sticky top-0 z-10">
                                  <TableRow>
                                    <TableHead className="w-[40px] text-center">Inc.</TableHead>
                                    <TableHead className="w-[115px]">Estado / Tipo</TableHead>
                                    <TableHead>Proveedor (Emisor)</TableHead>
                                    <TableHead>Archivo / DTE</TableHead>
                                    <TableHead className="text-center">Ítems</TableHead>
                                    <TableHead className="text-right">Total</TableHead>
                                    <TableHead className="w-[45px]"></TableHead>
                                  </TableRow>
                                </TableHeader>
                                <TableBody>
                                  {bulkItems.map((entry) => (
                                    <TableRow
                                      key={entry.id}
                                      className={cn(
                                        entry.status === 'duplicate' && 'opacity-55 bg-muted/20',
                                        entry.status === 'error' && 'opacity-65 bg-rose-50/40 dark:bg-rose-950/20',
                                        entry.status === 'credit_note' && 'bg-amber-50/40 dark:bg-amber-950/20'
                                      )}
                                    >
                                      <TableCell className="text-center">
                                        <input
                                          type="checkbox"
                                          checked={entry.selected}
                                          disabled={entry.status === 'duplicate' || entry.status === 'error'}
                                          onChange={(e) => {
                                            const checked = e.target.checked
                                            setBulkItems(prev => prev.map(it => it.id === entry.id ? { ...it, selected: checked } : it))
                                          }}
                                          className="h-4 w-4 rounded border-border accent-blue-600 cursor-pointer"
                                        />
                                      </TableCell>
                                      <TableCell>
                                        {entry.status === 'ready' && (
                                          <Badge className="bg-emerald-600 text-white text-[9px] font-mono">
                                            {entry.documentType === '03' ? 'CCF (03)' : entry.documentType === '01' ? 'FACT (01)' : `DTE ${entry.documentType}`}
                                          </Badge>
                                        )}
                                        {entry.status === 'credit_note' && (
                                          <Badge className="bg-amber-600 text-white text-[9px] font-mono" title="Si la marcas, se restará como descuento (-monto)">
                                            NC (05) -Desc
                                          </Badge>
                                        )}
                                        {entry.status === 'duplicate' && (
                                          <Badge variant="outline" className="text-amber-600 border-amber-500/40 text-[9px]">
                                            Duplicado
                                          </Badge>
                                        )}
                                        {entry.status === 'error' && (
                                          <Badge variant="destructive" className="text-[9px]">
                                            Error
                                          </Badge>
                                        )}
                                      </TableCell>
                                      <TableCell>
                                        <div className="flex flex-col">
                                          <span className="font-semibold text-foreground truncate max-w-[200px]" title={entry.supplierName}>
                                            {entry.supplierName || '—'}
                                          </span>
                                          {entry.status !== 'error' && !entry.matchedSupplierId && (
                                            <span className="text-[9px] text-blue-600 dark:text-blue-400 font-medium">
                                              + Proveedor nuevo (se creará auto)
                                            </span>
                                          )}
                                          {entry.errorReason && (
                                            <span className="text-[10px] text-rose-600 dark:text-rose-400">
                                              {entry.errorReason}
                                            </span>
                                          )}
                                        </div>
                                      </TableCell>
                                      <TableCell>
                                        <div className="flex flex-col">
                                          <span className="font-mono text-[10px] text-foreground truncate max-w-[190px]" title={entry.invoiceNumber}>
                                            {entry.invoiceNumber || entry.fileName}
                                          </span>
                                          <span className="text-[10px] text-muted-foreground truncate max-w-[190px]">
                                            {entry.issueDate} • {entry.fileName}
                                          </span>
                                        </div>
                                      </TableCell>
                                      <TableCell className="text-center font-mono font-bold">
                                        {entry.items.length}
                                      </TableCell>
                                      <TableCell className={cn("text-right font-mono font-bold", entry.isCreditNote ? "text-amber-600" : "text-foreground")}>
                                        {entry.isCreditNote ? '-' : ''}${Math.abs(entry.totalAmount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                      </TableCell>
                                      <TableCell>
                                        <Button
                                          type="button"
                                          variant="ghost"
                                          size="sm"
                                          className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                                          onClick={() => setBulkItems(prev => prev.filter(it => it.id !== entry.id))}
                                        >
                                          <X className="h-3.5 w-3.5" />
                                        </Button>
                                      </TableCell>
                                    </TableRow>
                                  ))}
                                </TableBody>
                              </Table>
                            </div>

                            {/* Botones de Guardado Masivo */}
                            <div className="flex flex-col sm:flex-row items-center justify-end gap-3 pt-2 border-t">
                              <Button
                                type="button"
                                variant="outline"
                                disabled={isSavingBulk || selectedList.length === 0}
                                onClick={() => handleSaveBulkPurchases(false)}
                                className="w-full sm:w-auto h-10 text-xs font-bold gap-2 border-emerald-600/50 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
                              >
                                {isSavingBulk ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                                Solo Guardar Lote ({selectedList.length}) — Interpretar Después
                              </Button>
                              <Button
                                type="button"
                                disabled={isSavingBulk || isBatchUnifyingProject || selectedList.length === 0}
                                onClick={() => handleSaveBulkPurchases(true)}
                                className="w-full sm:w-auto h-10 text-xs font-bold gap-2 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white shadow-sm"
                              >
                                {isSavingBulk ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                                Guardar ({selectedList.length}) e Interpretar Todo con IA
                              </Button>
                            </div>
                          </div>
                        )
                      })()}
                    </CardContent>
                  </Card>
                </div>
              ) : purchaseMode === 'manual' ? (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                  <Card>
                    <CardHeader><CardTitle className="text-lg">Ingreso Manual</CardTitle></CardHeader>
                    <CardContent className="space-y-4">
                       <div className="grid grid-cols-2 gap-4">
                          <div className="space-y-2"><Label>Código Generación</Label><Input value={manualPurchase.codigoGeneracion} onChange={e => setManualPurchase({...manualPurchase, codigoGeneracion: e.target.value})} /></div>
                          <div className="space-y-2"><Label>Control</Label><Input value={manualPurchase.numeroControl} onChange={e => setManualPurchase({...manualPurchase, numeroControl: e.target.value})} /></div>
                       </div>
                       <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <Select value={manualPurchase.supplierId} onValueChange={v => setManualPurchase({...manualPurchase, supplierId: v})}>
                            <SelectTrigger><SelectValue placeholder="Proveedor" /></SelectTrigger>
                            <SelectContent>{suppliers.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
                          </Select>
                        {/* Manual Purchase Logic Replaced with Cascade */}
                          <Select value={manualPurchase.documentType} onValueChange={v => setManualPurchase({...manualPurchase, documentType: v})}>
                            <SelectTrigger><SelectValue placeholder="Tipo Documento" /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="03">Crédito Fiscal (CCF - Precios sin IVA + 13%)</SelectItem>
                              <SelectItem value="01">Factura Consumidor (FCF - IVA 13% incluido)</SelectItem>
                              <SelectItem value="05">Nota de Crédito (NC - Descuento + 13% IVA)</SelectItem>
                              <SelectItem value="14">Sujeto Excluido (FSE - Exento 0% IVA)</SelectItem>
                            </SelectContent>
                          </Select>
                       </div>
                       
                       <div className="border p-4 rounded-lg bg-muted/20 space-y-3">
                           {currentProject?.expectedProducts && currentProject.expectedProducts.length > 0 && (
                             <div className="space-y-1">
                               <Label className="text-[11px] font-bold text-muted-foreground flex items-center gap-1">
                                 <Sliders className="h-3 w-3 text-primary" /> Seleccionar Producto de la OC (Cascada):
                               </Label>
                               <Select
                                 value=""
                                 onValueChange={(val) => {
                                   const ep = currentProject.expectedProducts.find(p => p.code === val || p.description === val);
                                   if (ep) {
                                     setTempManualItem({
                                       ...tempManualItem,
                                       code: ep.code || '',
                                       description: ep.description || '',
                                       unitPrice: ep.unitPrice || 0,
                                       lineTotal: (tempManualItem.quantity || 1) * (ep.unitPrice || 0)
                                     });
                                   }
                                 }}
                               >
                                 <SelectTrigger className="h-9 text-xs bg-background">
                                   <SelectValue placeholder="-- Elegir de la Orden de Compra --" />
                                 </SelectTrigger>
                                 <SelectContent className="max-h-[220px]">
                                   {currentProject.expectedProducts.map((ep, idx) => (
                                     <SelectItem key={idx} value={ep.code || ep.description} className="text-xs">
                                       <span className="font-bold font-mono text-primary">{ep.code || 'S/C'}</span> - {ep.description} (${ep.unitPrice?.toFixed(2) || '0.00'})
                                     </SelectItem>
                                   ))}
                                 </SelectContent>
                               </Select>
                             </div>
                           )}

                           <div className="grid grid-cols-2 gap-2">
                              <Input placeholder="Código del producto" className="col-span-2 text-xs font-mono" value={tempManualItem.code} onChange={e => {
                                const code = e.target.value;
                                const ep = currentProject?.expectedProducts.find(p => p.code?.trim().toLowerCase() === code.trim().toLowerCase());
                                if (ep) {
                                  setTempManualItem({...tempManualItem, code, description: ep.description, unitPrice: ep.unitPrice, lineTotal: (tempManualItem.quantity || 1) * ep.unitPrice});
                                } else {
                                  setTempManualItem({...tempManualItem, code});
                                }
                              }} />
                              <Input placeholder="Descripción del producto" className="col-span-2 text-xs" value={tempManualItem.description} onChange={e => setTempManualItem({...tempManualItem, description: e.target.value})} />
                              <Input type="number" placeholder="Cant." className="text-xs" value={tempManualItem.quantity} onChange={e => {
                                const qty = Number(e.target.value);
                                setTempManualItem({...tempManualItem, quantity: qty, lineTotal: qty * tempManualItem.unitPrice});
                              }} />
                              <Input type="number" placeholder="Precio ($)" className="text-xs" value={tempManualItem.unitPrice} onChange={e => {
                                const price = Number(e.target.value);
                                setTempManualItem({...tempManualItem, unitPrice: price, lineTotal: tempManualItem.quantity * price});
                              }} />
                           </div>
                           <Button variant="outline" size="sm" className="w-full text-xs font-bold" onClick={handleAddManualItem}>Añadir Item</Button>
                        </div>
                       <Button className="w-full bg-primary" onClick={handleSaveManualPurchase} disabled={manualItems.length === 0}>Guardar Compra</Button>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader><CardTitle className="text-lg">Resumen Manual</CardTitle></CardHeader>
                    <CardContent className="space-y-4">
                       <ScrollArea className="h-[180px] border rounded-lg p-2 bg-card">
                          {manualItems.map((it, idx) => (
                            <div key={idx} className="flex justify-between items-center p-2 border-b text-[10px] group">
                               <div className="flex-1">
                                 <span>{it.code ? `[${it.code}] ` : ''}{it.description} (x{it.quantity})</span>
                               </div>
                               <div className="flex items-center gap-2">
                                 <span className="font-bold text-foreground">${it.lineTotal.toFixed(2)}</span>
                                 <Button 
                                   variant="ghost" 
                                   size="icon" 
                                   className="h-5 w-5 text-destructive opacity-0 group-hover:opacity-100 transition-opacity" 
                                   onClick={() => setManualItems(manualItems.filter((_, i) => i !== idx))}
                                 >
                                   <Trash2 className="h-3 w-3" />
                                 </Button>
                               </div>
                            </div>
                          ))}
                          {manualItems.length === 0 && (
                            <div className="h-full flex items-center justify-center text-muted-foreground text-xs italic py-10">No hay productos agregados.</div>
                          )}
                       </ScrollArea>
                       {(() => {
                         const supplier = suppliers.find(s => s.id === manualPurchase.supplierId)
                         const isGC = supplier?.isGranContribuyente || false
                         const docType = (manualPurchase.documentType || '03').trim()
                         const isCCF = docType === '03'
                         const isFCF = docType === '01'
                         const isNC = docType === '05'
                         const isFSE = docType === '14'
                         const rawSubtotal = Number(manualItems.reduce((acc, curr) => acc + curr.lineTotal, 0).toFixed(2))
                         const perception = isGC && isCCF && rawSubtotal >= 100 ? Number((rawSubtotal * 0.01).toFixed(2)) : 0
                         const calc = computeElSalvadorDteTotals(docType, rawSubtotal, 0, perception)
                         const prefix = isNC ? '-' : ''

                         return (
                           <div className="p-3 bg-muted rounded-xl space-y-1.5 text-[11px] border border-border/60">
                             <div className="flex justify-between">
                               <span>{isFCF ? 'Subtotal (IVA 13% incluido):' : 'Subtotal (Neto):'}</span>
                               <span className="font-mono">{prefix}${calc.subtotal.toFixed(2)}</span>
                             </div>
                             <div className="flex justify-between">
                               <span>
                                 {isFCF
                                   ? 'IVA (13% incluido):'
                                   : isFSE
                                   ? 'IVA (Exento 0%):'
                                   : 'IVA (13% El Salvador):'}
                               </span>
                               <span className="font-mono">{isFCF ? '' : prefix}${calc.taxAmount.toFixed(2)}</span>
                             </div>
                             {perception > 0 && (
                               <div className="flex justify-between text-green-600 font-bold">
                                 <span>Percepción IVA (1%):</span>
                                 <span className="font-mono">+${perception.toFixed(2)}</span>
                               </div>
                             )}
                             <div className="flex justify-between text-sm font-black border-t mt-2 pt-2 text-foreground">
                               <span>{isNC ? 'Total Descuento (NC):' : 'Total Compra:'}</span>
                               <span className={cn("font-mono", isNC && "text-amber-600")}>{prefix}${calc.totalAmount.toFixed(2)}</span>
                             </div>
                             {isFCF && (
                               <div className="text-[9px] text-muted-foreground italic border-t pt-1.5 mt-1 border-dotted">
                                 * En Factura Consumidor Final (01) de El Salvador los precios ya incluyen el 13% de IVA (no se vuelve a sumar).
                               </div>
                             )}
                             {perception > 0 && (
                               <div className="text-[9px] text-muted-foreground italic border-t pt-1.5 mt-1 border-dotted">
                                 * Sujeto a Percepción del 1% IVA (Hacienda El Salvador) porque el proveedor es Gran Contribuyente.
                               </div>
                             )}
                           </div>
                         )
                       })()}
                    </CardContent>
                  </Card>
                </div>
              ) : purchaseMode === 'internal' ? (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                  <Card>
                    <CardHeader className="pb-3">
                      <CardTitle className="text-lg flex items-center gap-2">
                        <Package className="h-5 w-5 text-primary" /> Traslado desde Tienda Matriz
                      </CardTitle>
                      <CardDescription className="text-xs">
                        Asigna directamente a qué <strong>Renglón de la Orden de Compra</strong> va cada producto de tienda matriz — <strong>no necesitas escribir códigos</strong>.
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                       <div className="border p-4 rounded-xl bg-muted/20 space-y-3">
                          {/* Paso 1: Asignación directa al Renglón de la OC con buscador */}
                          <div className="space-y-1.5">
                            <Label className="text-xs font-bold text-primary flex items-center gap-1.5">
                              <Link2 className="h-3.5 w-3.5" /> 1. ¿A qué Renglón de la Orden de Compra va?
                            </Label>
                            <Input
                              placeholder="Buscar renglón por número o nombre (ej. 77, tornillo, puerta)..."
                              value={internalOcSearch}
                              onChange={e => setInternalOcSearch(e.target.value)}
                              className="h-8 text-xs bg-background"
                            />
                            <select
                              value={tempManualItem.matchedProductCode || ''}
                              onChange={(e) => {
                                const selectedCode = e.target.value;
                                const ep = (currentProject?.expectedProducts || []).find(p => p.code === selectedCode);
                                if (ep) {
                                  setTempManualItem(prev => ({
                                    ...prev,
                                    matchedProductCode: ep.code,
                                    description: prev.description.trim() ? prev.description : ep.description,
                                    unitPrice: prev.unitPrice > 0 ? prev.unitPrice : (ep.unitPrice || 0),
                                  }));
                                } else {
                                  setTempManualItem(prev => ({ ...prev, matchedProductCode: '' }));
                                }
                              }}
                              className="w-full h-9 text-xs rounded-md border bg-background px-2.5 text-foreground font-medium"
                            >
                              <option value="">-- Seleccionar Renglón Oficial de la Licitación --</option>
                              {(() => {
                                const q = stripAccents(internalOcSearch);
                                const list = (currentProject?.expectedProducts || []).filter(ep => {
                                  if (!q) return true;
                                  return (
                                    stripAccents(ep.code).includes(q) ||
                                    stripAccents(ep.description).includes(q)
                                  );
                                });
                                return list.map(ep => (
                                  <option key={ep.code} value={ep.code}>
                                    {ep.parentCode
                                      ? `↳ [Insumo ${ep.code}] ${ep.description.slice(0, 52)} (Req: ${ep.quantity})`
                                      : `🌟 [Renglón ${ep.code}] ${ep.description.slice(0, 52)} (OC: ${ep.quantity})`}
                                  </option>
                                ));
                              })()}
                            </select>
                            {tempManualItem.matchedProductCode && (
                              <p className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1">
                                <Check className="h-3 w-3" /> Vinculado directo al Renglón [{tempManualItem.matchedProductCode}] (se sumará automáticamente en Cumplimiento).
                              </p>
                            )}
                          </div>

                          {/* Paso 2: Concepto / Descripción y Código interno opcional */}
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                             <div className="sm:col-span-2 space-y-1">
                               <Label className="text-[11px] font-semibold">2. Producto / Concepto de Tienda Matriz</Label>
                               <Input
                                 placeholder="Descripción de lo que sale de tienda matriz..."
                                 className="h-9 text-xs bg-background"
                                 value={tempManualItem.description}
                                 onChange={e => setTempManualItem({...tempManualItem, description: e.target.value})}
                               />
                             </div>
                             <div className="space-y-1">
                               <Label className="text-[11px] text-muted-foreground">Cód. Tienda (Opcional)</Label>
                               <Input
                                 placeholder="Opcional"
                                 className="h-9 text-xs font-mono bg-background"
                                 value={tempManualItem.code || ''}
                                 onChange={e => setTempManualItem({...tempManualItem, code: e.target.value})}
                               />
                             </div>
                          </div>

                          {/* Paso 3: Cantidad + Conversión rápida + Costo */}
                          <div className="grid grid-cols-2 gap-2">
                             <div className="space-y-1">
                               <div className="flex items-center justify-between">
                                 <Label className="text-[11px] font-semibold">3. Cantidad (Unidades)</Label>
                                 <div className="flex items-center gap-1">
                                   <button
                                     type="button"
                                     onClick={() => setTempManualItem(prev => ({ ...prev, quantity: (Number(prev.quantity) || 1) * 12 }))}
                                     className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 hover:bg-amber-500 hover:text-white font-bold"
                                     title="Multiplicar por 12 (Docenas)"
                                   >
                                     ×12
                                   </button>
                                   <button
                                     type="button"
                                     onClick={() => setTempManualItem(prev => ({ ...prev, quantity: (Number(prev.quantity) || 1) * 100 }))}
                                     className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 hover:bg-amber-500 hover:text-white font-bold"
                                     title="Multiplicar por 100 (Cientos)"
                                   >
                                     ×100
                                   </button>
                                 </div>
                               </div>
                               <Input
                                 type="number"
                                 step="any"
                                 placeholder="Cant."
                                 className="h-9 text-xs font-bold bg-background"
                                 value={tempManualItem.quantity}
                                 onChange={e => setTempManualItem({...tempManualItem, quantity: Number(e.target.value)})}
                               />
                             </div>
                             <div className="space-y-1">
                               <Label className="text-[11px] font-semibold">Costo Unitario ($)</Label>
                               <Input
                                 type="number"
                                 step="any"
                                 placeholder="Costo Unitario ($)"
                                 className="h-9 text-xs bg-background"
                                 value={tempManualItem.unitPrice}
                                 onChange={e => setTempManualItem({...tempManualItem, unitPrice: Number(e.target.value)})}
                               />
                             </div>
                          </div>

                          <Button variant="outline" size="sm" className="w-full h-9 text-xs font-bold gap-1.5" onClick={handleAddManualItem}>
                            <Plus className="h-3.5 w-3.5" /> Añadir al Traslado
                          </Button>
                       </div>
                       <Button className="w-full h-10 bg-primary font-bold" onClick={handleSaveInternalTransfer} disabled={manualItems.length === 0}>
                         Confirmar Ingreso al Proyecto ({manualItems.length} ítem{manualItems.length === 1 ? '' : 's'})
                       </Button>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader className="pb-3">
                      <CardTitle className="text-lg flex items-center justify-between">
                        <span>Resumen del Traslado</span>
                        <Badge variant="secondary" className="font-mono text-xs">
                          Total: ${manualItems.reduce((acc, it) => acc + it.lineTotal, 0).toFixed(2)}
                        </Badge>
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                       <ScrollArea className="h-[320px] border rounded-lg p-2">
                          {manualItems.length === 0 ? (
                            <div className="h-full flex items-center justify-center text-xs text-muted-foreground italic py-20 text-center">
                              Selecciona el renglón a la izquierda y añade los productos que salen de Tienda Matriz.
                            </div>
                          ) : manualItems.map((it, idx) => (
                            <div key={idx} className="flex justify-between items-center p-2.5 border-b text-xs gap-2">
                               <div className="flex-1 min-w-0 space-y-0.5">
                                 <div className="flex items-center gap-1.5 flex-wrap">
                                   {it.matchedProductCode && (
                                     <Badge className="bg-emerald-600 text-white text-[9px] py-0 px-1.5 font-mono">
                                       → Renglón {it.matchedProductCode}
                                     </Badge>
                                   )}
                                   {it.code && (
                                     <Badge variant="outline" className="text-[9px] py-0 px-1 font-mono">
                                       Cód: {it.code}
                                     </Badge>
                                   )}
                                 </div>
                                 <p className="font-medium text-foreground truncate">{it.description}</p>
                                 <p className="text-[10px] text-muted-foreground font-mono">
                                   {it.quantity} u × ${it.unitPrice.toFixed(it.unitPrice < 0.1 ? 4 : 2)}
                                 </p>
                               </div>
                               <div className="flex items-center gap-2 shrink-0">
                                 <span className="font-mono font-bold">${it.lineTotal.toFixed(2)}</span>
                                 <Button
                                   type="button"
                                   variant="outline"
                                   size="icon"
                                   className="h-7 w-7 bg-rose-600/15 border-rose-500/40 text-rose-500 hover:bg-rose-600 hover:text-white"
                                   onClick={() => setManualItems(manualItems.filter((_, i) => i !== idx))}
                                   title="Quitar ítem"
                                 >
                                   <Trash2 className="h-3.5 w-3.5" />
                                 </Button>
                               </div>
                            </div>
                          ))}
                       </ScrollArea>
                    </CardContent>
                  </Card>
                </div>
              ) : null}

              {/* BUSCADOR DE FACTURAS DE COMPRA INGRESADAS EN ESTE PROYECTO */}
              {(() => {
                const projectPurchaseTxs = projectTransactions
                  .filter(t => t.type === 'purchase')
                  .sort((a, b) => new Date(b.issueDate || 0).getTime() - new Date(a.issueDate || 0).getTime());
                const qPur = stripAccents(purchaseListSearch);
                const filteredPurchases = projectPurchaseTxs.filter(tx => {
                  if (!qPur) return true;
                  return (
                    stripAccents(tx.entityName || '').includes(qPur) ||
                    stripAccents(tx.invoiceNumber || '').includes(qPur) ||
                    stripAccents(tx.numeroControl || '').includes(qPur) ||
                    (tx.issueDate && new Date(tx.issueDate).toLocaleDateString().includes(qPur)) ||
                    String(Number(tx.totalAmount || 0).toFixed(2)).includes(qPur) ||
                    (tx.items || []).some(it =>
                      stripAccents(it.description || '').includes(qPur) ||
                      stripAccents(it.code || '').includes(qPur)
                    )
                  );
                });

                return (
                  <Card className="border-t-4 border-t-blue-500/70 shadow-sm">
                    <CardHeader className="p-4 pb-3 border-b">
                      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                        <div>
                          <CardTitle className="text-base font-bold flex items-center gap-2">
                            <ReceiptText className="h-4 w-4 text-blue-500" />
                            Facturas de Compra Ingresadas en este Proyecto ({projectPurchaseTxs.length})
                          </CardTitle>
                          <CardDescription className="text-xs">
                            Busca al instante por proveedor, código de generación, número de control, fecha, monto o cualquier producto dentro de la factura.
                          </CardDescription>
                        </div>
                        <div className="relative w-full md:w-[360px]">
                          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                          <Input
                            value={purchaseListSearch}
                            onChange={(e) => setPurchaseListSearch(e.target.value)}
                            placeholder="Buscar factura ingresada (proveedor, N°, producto, $)..."
                            className="pl-9 pr-8 h-9 text-xs bg-background"
                          />
                          {purchaseListSearch && (
                            <button
                              type="button"
                              onClick={() => setPurchaseListSearch('')}
                              className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    </CardHeader>
                    <CardContent className="p-0">
                      <div className="max-h-[340px] overflow-y-auto">
                        <Table className="text-xs">
                          <TableHeader className="bg-muted/60 sticky top-0 z-10 text-[10px] uppercase">
                            <TableRow>
                              <TableHead className="w-[90px]">Fecha</TableHead>
                              <TableHead className="w-[82px]">Tipo</TableHead>
                              <TableHead className="min-w-[160px]">Proveedor</TableHead>
                              <TableHead className="min-w-[230px]">Factura / Productos</TableHead>
                              <TableHead className="w-[105px] text-right">Total ($)</TableHead>
                              <TableHead className="w-[140px] text-center">Acciones</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {filteredPurchases.length === 0 ? (
                              <TableRow>
                                <TableCell colSpan={6} className="h-20 text-center text-muted-foreground italic">
                                  {projectPurchaseTxs.length === 0
                                    ? 'Aún no hay facturas de compra ingresadas en este proyecto.'
                                    : `No se encontraron facturas de compra que coincidan con "${purchaseListSearch}".`}
                                </TableCell>
                              </TableRow>
                            ) : (
                              filteredPurchases.map((tx) => (
                                <TableRow key={tx.id} className="hover:bg-muted/30">
                                  <TableCell className="whitespace-nowrap text-muted-foreground text-[11px]">
                                    {tx.issueDate ? new Date(tx.issueDate).toLocaleDateString() : '—'}
                                  </TableCell>
                                  <TableCell>
                                    <Badge
                                      variant="outline"
                                      className={cn(
                                        "text-[9px] font-mono font-bold",
                                        tx.documentType === '05'
                                          ? "border-amber-500/50 text-amber-600 bg-amber-500/10"
                                          : tx.documentType === 'internal'
                                          ? "border-purple-500/50 text-purple-600 bg-purple-500/10"
                                          : "border-blue-500/40 text-blue-600 bg-blue-500/10"
                                      )}
                                    >
                                      {tx.documentType === '05'
                                        ? 'NC (05)'
                                        : tx.documentType === '03'
                                        ? 'CCF (03)'
                                        : tx.documentType === '01'
                                        ? 'FCF (01)'
                                        : tx.documentType === '14'
                                        ? 'FSE (14)'
                                        : tx.documentType === 'internal'
                                        ? 'Traslado'
                                        : 'Compra'}
                                    </Badge>
                                  </TableCell>
                                  <TableCell className="font-semibold max-w-[180px] truncate" title={tx.entityName}>
                                    {tx.entityName || '—'}
                                  </TableCell>
                                  <TableCell className="max-w-[320px]">
                                    <div className="font-mono text-[10px] text-foreground truncate" title={tx.invoiceNumber}>
                                      {tx.invoiceNumber || 'S/N'}
                                      {tx.numeroControl ? ` • ${tx.numeroControl}` : ''}
                                    </div>
                                    <div className="text-[10px] text-muted-foreground truncate">
                                      {(tx.items || []).length} ítem(s):{' '}
                                      {(tx.items || [])
                                        .slice(0, 3)
                                        .map((i) => `${i.quantity}x ${i.description}`)
                                        .join(' • ')}
                                    </div>
                                  </TableCell>
                                  <TableCell className={cn("text-right font-mono font-bold", tx.totalAmount < 0 ? "text-amber-600" : "text-foreground")}>
                                    ${Number(tx.totalAmount || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  </TableCell>
                                  <TableCell className="text-center">
                                    <div className="flex items-center justify-center gap-1">
                                      <Button
                                        type="button"
                                        size="icon"
                                        variant="ghost"
                                        className="h-7 w-7 text-muted-foreground hover:text-primary"
                                        onClick={() => setViewingInvoice(tx)}
                                        title="Ver factura completa"
                                      >
                                        <Eye className="h-3.5 w-3.5" />
                                      </Button>
                                      <Button
                                        type="button"
                                        size="icon"
                                        variant="ghost"
                                        className="h-7 w-7 text-muted-foreground hover:text-amber-600"
                                        onClick={() => setEditingTransaction(tx)}
                                        title="Editar ítems / convertir sets / reasignar renglones"
                                      >
                                        <Pencil className="h-3.5 w-3.5" />
                                      </Button>
                                      <Button
                                        type="button"
                                        size="icon"
                                        variant="ghost"
                                        className="h-7 w-7 text-muted-foreground hover:text-destructive"
                                        onClick={async () => {
                                          if (!confirm(`¿Eliminar definitivamente la factura ${tx.invoiceNumber} ($${tx.totalAmount.toFixed(2)})?`)) return;
                                          await deleteTransaction(db, tx.id);
                                          toast({ title: "🗑️ Factura eliminada" });
                                        }}
                                        title="Eliminar factura"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </Button>
                                    </div>
                                  </TableCell>
                                </TableRow>
                              ))
                            )}
                          </TableBody>
                        </Table>
                      </div>
                    </CardContent>
                  </Card>
                );
              })()}
            </div>
          )}
        </TabsContent>

        <TabsContent value="voided">
           <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
              <Card>
                <CardHeader><CardTitle className="text-lg">Anular Transacción</CardTitle></CardHeader>
                <CardContent className="space-y-4">
                  <div 
                    className={cn("border-2 border-dashed rounded-xl p-6 flex flex-col items-center gap-3 cursor-pointer", isDragging ? "bg-primary/5 border-primary" : "bg-muted/50")}
                    onDragOver={e => { e.preventDefault(); setIsDragging(true); }}
                    onDragLeave={() => setIsDragging(false)}
                    onDrop={handleDrop}
                    onClick={() => fileInputVoidRef.current?.click()}
                  >
                    <input type="file" ref={fileInputVoidRef} className="hidden" accept=".json" onChange={handleFileUpload} />
                    <FileText className="h-8 w-8 text-destructive opacity-50" />
                    <p className="text-xs font-bold">Cargar Nota de Crédito (Tipo 05)</p>
                  </div>
                  <Select value={transactionToVoid} onValueChange={setTransactionToVoid}>
                    <SelectTrigger><SelectValue placeholder="Seleccionar transacción" /></SelectTrigger>
                    <SelectContent>
                      {transactions.filter(t => !t.isVoided).map(t => (
                        <SelectItem key={t.id} value={t.id}>{t.invoiceNumber} - ${t.totalAmount.toFixed(2)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Textarea placeholder="Motivo..." value={voidReason} onChange={e => setVoidReason(e.target.value)} />
                  <Button variant="destructive" className="w-full" onClick={handleVoidTransaction} disabled={!transactionToVoid}>Confirmar Anulación</Button>
                </CardContent>
              </Card>
              <Card>
                <CardHeader><CardTitle className="text-lg">Historial</CardTitle></CardHeader>
                <CardContent>
                  <ScrollArea className="h-[300px]">
                    {transactions.filter(t => t.isVoided).map(t => (
                      <div key={t.id} className="p-3 border-b text-[10px] bg-muted/30 mb-2 rounded flex justify-between">
                        <div>
                          <p className="font-bold">{t.invoiceNumber}</p>
                          <p className="text-destructive italic">{t.voidReason}</p>
                        </div>
                        <span className="font-bold">${t.totalAmount.toFixed(2)}</span>
                      </div>
                    ))}
                  </ScrollArea>
                </CardContent>
              </Card>
           </div>
        </TabsContent>

        <TabsContent value="comparison">
           {!selectedProjectId || !currentProject ? (
             <div className="py-20 text-center border-2 border-dashed rounded-lg opacity-40 px-4">Seleccione un proyecto.</div>
           ) : (
             <div className="space-y-6">
               {/* Encabezado y Acción de Auditoría de Licitación */}
               <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 p-4 bg-card rounded-xl border shadow-sm">
                 <div className="space-y-1">
                   <div className="flex items-center gap-2">
                     <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
                       <Briefcase className="h-5 w-5 text-primary" />
                       {currentProject.name}
                     </h3>
                     <Badge variant="outline" className="font-mono text-xs font-bold">
                       {currentProject.purchaseOrder}
                     </Badge>
                   </div>
                   <p className="text-xs text-muted-foreground">
                     Cliente / Institución: <strong className="text-foreground">{currentProject.customerName}</strong> • {currentProject.expectedProducts?.length || 0} renglones contratados
                   </p>
                 </div>
                 <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                   <Button
                      size="sm"
                      className="gap-2 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white font-bold text-xs w-full sm:w-auto h-9 shadow-sm"
                      onClick={() => {
                        setCustomInstructionsDraft(currentProject.aiInstructions || '')
                        setIsProjectChatOpen(true)
                      }}
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      Copiloto IA del Proyecto
                      {currentProject.aiInstructions && (
                        <Badge variant="secondary" className="bg-emerald-400 text-black text-[9px] px-1.5 py-0 h-4 font-mono font-bold">
                          Reglas Activas
                        </Badge>
                      )}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-2 border-amber-500/50 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 font-bold text-xs w-full sm:w-auto h-9"
                      onClick={() => {
                        setProjectInvoicesSearch('')
                        setProjectInvoicesTypeFilter('all')
                        setIsProjectInvoicesModalOpen(true)
                      }}
                      title="Buscar, ver y editar manualmente cualquier factura, convertir sets a unidades o reasignar renglones"
                    >
                      <Search className="h-3.5 w-3.5" />
                      Buscar / Editar Facturas ({projectTransactions.length})
                    </Button>
                    <Button
                     variant="outline"
                     size="sm"
                     className="gap-2 border-blue-600/40 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/20 font-bold text-xs w-full sm:w-auto h-9"
                     onClick={handleBatchUnifyProjectInvoicesWithAI}
                     disabled={isBatchUnifyingProject}
                     title="Analiza todas las facturas de compra del proyecto y unifica sus productos con los ítems de la Orden de Compra"
                   >
                     {isBatchUnifyingProject ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 text-blue-500" />}
                     Unificar Facturas con OC (IA)
                   </Button>
                   <Button
                     variant="outline"
                     size="sm"
                     className="gap-2 border-emerald-600/40 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/20 font-bold text-xs w-full sm:w-auto h-9"
                     onClick={handleRunTenderAudit}
                     disabled={isAuditingTender}
                   >
                     {isAuditingTender ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Bot className="h-3.5 w-3.5 text-emerald-500" />}
                     Auditoría IA de Licitación
                   </Button>
                 </div>
               </div>

               <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                 <Card className="bg-card border-l-4 border-l-primary shadow-sm">
                   <CardContent className="p-3">
                     <p className="text-[10px] uppercase text-muted-foreground font-bold tracking-wide">Monto OC</p>
                     <p className="text-lg font-black font-mono text-primary mt-0.5">
                       ${currentProject.targetSaleAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                     </p>
                   </CardContent>
                 </Card>
                 <Card className="bg-card border-l-4 border-l-emerald-500 shadow-sm">
                   <CardContent className="p-3">
                     <p className="text-[10px] uppercase text-muted-foreground font-bold tracking-wide">Total Facturado</p>
                     <p className="text-lg font-black font-mono text-emerald-600 dark:text-emerald-400 mt-0.5">
                       ${currentProjectAnalytics.totalSalesAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                     </p>
                   </CardContent>
                 </Card>
                 <Card className="bg-card border-l-4 border-l-rose-500 shadow-sm">
                   <CardContent className="p-3">
                     <p className="text-[10px] uppercase text-muted-foreground font-bold tracking-wide">Total Compras</p>
                     <p className="text-lg font-black font-mono text-rose-600 dark:text-rose-400 mt-0.5">
                       ${currentProjectAnalytics.totalPurchasesAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                     </p>
                   </CardContent>
                 </Card>
                 <Card className="bg-card border-l-4 border-l-amber-500 shadow-sm">
                   <CardContent className="p-3">
                     <p className="text-[10px] uppercase text-muted-foreground font-bold tracking-wide">Saldo Pendiente OC</p>
                     <p className="text-lg font-black font-mono text-amber-600 dark:text-amber-400 mt-0.5">
                       ${(currentProject.targetSaleAmount - currentProjectAnalytics.totalSalesAmount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                     </p>
                   </CardContent>
                 </Card>
                 <Card className="bg-card border-l-4 border-l-blue-500 shadow-sm">
                   <CardContent className="p-3">
                     <p className="text-[10px] uppercase text-muted-foreground font-bold tracking-wide">Total Remitido</p>
                     <p className="text-lg font-black font-mono text-blue-600 dark:text-blue-400 mt-0.5">
                       ${currentProjectAnalytics.totalRemittedAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                     </p>
                   </CardContent>
                 </Card>
               </div>

                {(() => {
                  const { allChildComponents, productRows } = currentProjectAnalytics;

                  // Cálculos instantáneos para la Vista Rápida (Pendiente vs. Ingresado/Facturado)
                  const qBoard = stripAccents(quickBoardSearch);
                  const searchedRows = qBoard
                    ? productRows.filter(
                        (r) =>
                          stripAccents(r.ep.code).includes(qBoard) ||
                          stripAccents(r.ep.description).includes(qBoard)
                      )
                    : productRows;

                  const pendingBuyRows = searchedRows.filter((r) => r.costQty < (r.ep.quantity || 1));
                  const pendingDeliverRows = searchedRows.filter((r) => r.deliveredQty < (r.ep.quantity || 1));
                  const pendingInvoiceRows = searchedRows.filter((r) => r.saleQty < (r.ep.quantity || 1));
                  const billedPendingSupplyRows = searchedRows.filter((r) => {
                    const req = r.ep.quantity || 1;
                    return r.saleQty > 0 && (r.costQty < Math.max(req, r.saleQty) || r.deliveredQty < Math.max(req, r.saleQty));
                  });
                  const allPendingRows = searchedRows.filter((r) => {
                    const req = r.ep.quantity || 1;
                    return r.costQty < req || r.deliveredQty < req || r.saleQty < req;
                  });

                  const visiblePendingRows =
                    quickPendingFilter === 'billed_pending'
                      ? billedPendingSupplyRows
                      : quickPendingFilter === 'buy'
                      ? pendingBuyRows
                      : quickPendingFilter === 'deliver'
                      ? pendingDeliverRows
                      : quickPendingFilter === 'invoice'
                      ? pendingInvoiceRows
                      : allPendingRows;

                  const verifiedRows = searchedRows.filter((r) => {
                    const req = r.ep.quantity || 1;
                    return r.costQty >= req && r.deliveredQty >= req && r.saleQty >= req;
                  });
                  const boughtRows = searchedRows.filter((r) => r.costQty > 0 || r.costTotal > 0);
                  const deliveredRows = searchedRows.filter((r) => r.deliveredQty > 0);
                  const invoicedRows = searchedRows.filter((r) => r.saleQty > 0);
                  const allDoneRows = searchedRows.filter(
                    (r) => r.costQty > 0 || r.costTotal > 0 || r.deliveredQty > 0 || r.saleQty > 0
                  );

                  const visibleDoneRows =
                    quickDoneFilter === 'verified'
                      ? verifiedRows
                      : quickDoneFilter === 'bought'
                      ? boughtRows
                      : quickDoneFilter === 'delivered'
                      ? deliveredRows
                      : quickDoneFilter === 'invoiced'
                      ? invoicedRows
                      : allDoneRows;

                  const totalLines = productRows.length || 1;
                  const verifiedTotalCount = productRows.filter((r) => {
                    const req = r.ep.quantity || 1;
                    return r.costQty >= req && r.deliveredQty >= req && r.saleQty >= req;
                  }).length;
                  const billedPendingTotalCount = productRows.filter((r) => {
                    const req = r.ep.quantity || 1;
                    return r.saleQty > 0 && (r.costQty < Math.max(req, r.saleQty) || r.deliveredQty < Math.max(req, r.saleQty));
                  }).length;
                  const pctLinesBought = Math.round(
                    (productRows.filter((r) => r.costQty >= (r.ep.quantity || 1)).length / totalLines) * 100
                  );
                  const pctLinesDelivered = Math.round(
                    (productRows.filter((r) => r.deliveredQty >= (r.ep.quantity || 1)).length / totalLines) * 100
                  );
                  const pctLinesInvoiced = Math.round(
                    (productRows.filter((r) => r.saleQty >= (r.ep.quantity || 1)).length / totalLines) * 100
                  );

                  return (
                    <div className="space-y-6">
                      {/* VISTA RÁPIDA DE 2 COLUMNAS: PENDIENTE DE INGRESAR/ENVIAR vs. VERIFICADO/INGRESADO/FACTURADO */}
                      {productRows.length > 0 && (
                        <Card className="border-t-4 border-t-primary shadow-sm overflow-hidden">
                          <CardHeader className="p-4 pb-3 border-b bg-muted/20">
                            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                              <div className="space-y-1">
                                <CardTitle className="text-base font-bold flex items-center gap-2 flex-wrap">
                                  <Boxes className="h-4 w-4 text-primary" />
                                  Vista Rápida: Pendiente vs. Verificado / Ingresado
                                  {billedPendingTotalCount > 0 && (
                                    <Badge className="bg-purple-600 text-white text-[10px] font-bold">
                                      ⚠️ {billedPendingTotalCount} Facturado(s) pend. compra/entrega
                                    </Badge>
                                  )}
                                </CardTitle>
                                <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                                  <span>
                                    ✓ Verificados: <strong className="text-emerald-600 dark:text-emerald-400 font-mono">{verifiedTotalCount}/{productRows.length}</strong>
                                  </span>
                                  <span>•</span>
                                  <span>
                                    Comprado: <strong className="text-blue-600 dark:text-blue-400 font-mono">{pctLinesBought}%</strong>
                                  </span>
                                  <span>•</span>
                                  <span>
                                    Enviado: <strong className="text-indigo-600 dark:text-indigo-400 font-mono">{pctLinesDelivered}%</strong>
                                  </span>
                                  <span>•</span>
                                  <span>
                                    Facturado: <strong className="text-emerald-600 dark:text-emerald-400 font-mono">{pctLinesInvoiced}%</strong>
                                  </span>
                                </div>
                              </div>

                              <div className="flex items-center gap-2 flex-wrap">
                                <div className="relative w-full sm:w-[240px]">
                                  <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                                  <Input
                                    value={quickBoardSearch}
                                    onChange={(e) => setQuickBoardSearch(e.target.value)}
                                    placeholder="Filtrar producto o renglón..."
                                    className="h-8 pl-8 pr-7 text-xs bg-background"
                                  />
                                  {quickBoardSearch && (
                                    <button
                                      type="button"
                                      onClick={() => setQuickBoardSearch('')}
                                      className="absolute right-2 top-2 text-muted-foreground hover:text-foreground"
                                    >
                                      <X className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                </div>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setIsQuickBoardCollapsed((prev) => !prev)}
                                  className="h-8 text-xs gap-1"
                                >
                                  {isQuickBoardCollapsed ? (
                                    <>
                                      <ChevronDown className="h-3.5 w-3.5" /> Mostrar Vista Rápida
                                    </>
                                  ) : (
                                    <>
                                      <ChevronUp className="h-3.5 w-3.5" /> Ocultar
                                    </>
                                  )}
                                </Button>
                              </div>
                            </div>
                          </CardHeader>

                          {!isQuickBoardCollapsed && (
                            <CardContent className="p-3">
                              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                                {/* COLUMNA IZQUIERDA: PENDIENTE DE INGRESAR / ENVIAR */}
                                <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.03] flex flex-col overflow-hidden min-w-0">
                                  <div className="p-3 border-b border-amber-500/20 bg-amber-500/10 space-y-2">
                                    <div className="flex items-center justify-between gap-2">
                                      <div className="flex items-center gap-2">
                                        <AlertCircle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                                        <h4 className="text-xs font-black uppercase tracking-wide text-amber-800 dark:text-amber-300">
                                          Pendiente de Ingresar / Enviar
                                        </h4>
                                      </div>
                                      <Badge className="bg-amber-600 text-white font-mono text-[10px]">
                                        {visiblePendingRows.length} renglón(es)
                                      </Badge>
                                    </div>
                                    <div className="flex flex-wrap gap-1">
                                      {[
                                        { id: 'all', label: `Todo (${allPendingRows.length})` },
                                        ...(billedPendingSupplyRows.length > 0
                                          ? [{ id: 'billed_pending', label: `⚠️ Fact. sin Compra/Envío (${billedPendingSupplyRows.length})` }]
                                          : []),
                                        { id: 'buy', label: `Por Comprar (${pendingBuyRows.length})` },
                                        { id: 'deliver', label: `Por Enviar (${pendingDeliverRows.length})` },
                                        { id: 'invoice', label: `Por Facturar (${pendingInvoiceRows.length})` },
                                      ].map((pill) => (
                                        <button
                                          key={pill.id}
                                          type="button"
                                          onClick={() => setQuickPendingFilter(pill.id as any)}
                                          className={cn(
                                            "px-2 py-0.5 rounded-full text-[10px] font-bold transition-colors border",
                                            quickPendingFilter === pill.id
                                              ? pill.id === 'billed_pending'
                                                ? "bg-purple-600 text-white border-purple-600"
                                                : "bg-amber-600 text-white border-amber-600"
                                              : pill.id === 'billed_pending'
                                              ? "bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-500/40"
                                              : "bg-background/80 text-muted-foreground border-border hover:text-foreground"
                                          )}
                                        >
                                          {pill.label}
                                        </button>
                                      ))}
                                    </div>
                                  </div>

                                  <div className="max-h-[380px] overflow-y-auto overflow-x-hidden divide-y divide-border/60">
                                    {visiblePendingRows.length === 0 ? (
                                      <div className="py-12 px-4 text-center text-xs text-muted-foreground space-y-1.5">
                                        <CheckCircle2 className="h-8 w-8 mx-auto text-emerald-500 opacity-80" />
                                        <p className="font-bold text-foreground">¡Nada pendiente en esta categoría!</p>
                                        <p className="text-[11px]">Todos los productos de este filtro ya están cubiertos.</p>
                                      </div>
                                    ) : (
                                      visiblePendingRows.map((row) => {
                                        const req = row.ep.quantity || 1;
                                        const faltaComprar = Math.max(0, req - row.costQty);
                                        const faltaEnviar = Math.max(0, req - row.deliveredQty);
                                        const faltaFacturar = Math.max(0, req - row.saleQty);
                                        const listoEnBodega = faltaComprar === 0 && faltaEnviar > 0;
                                        const facturadoConPendiente = row.saleQty > 0 && (faltaComprar > 0 || faltaEnviar > 0);

                                        return (
                                          <div
                                            key={`pend-${row.ep.code}-${row.ep.description}`}
                                            className={cn(
                                              "px-3 py-2 hover:bg-amber-500/[0.06] transition-colors grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2.5",
                                              facturadoConPendiente && "bg-purple-500/[0.05]"
                                            )}
                                          >
                                            <div className="min-w-0 space-y-1">
                                              <div className="flex items-start gap-1.5">
                                                <Badge variant="outline" className="text-[9px] font-mono py-0 px-1.5 shrink-0 mt-0.5">
                                                  {row.ep.code}
                                                </Badge>
                                                <p
                                                  className="text-xs font-semibold text-foreground line-clamp-2 leading-snug break-words"
                                                  title={row.ep.description}
                                                >
                                                  {row.ep.description}
                                                </p>
                                              </div>
                                              <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                                                {facturadoConPendiente && (
                                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-purple-600 text-white font-bold font-mono">
                                                    ✓ Facturado: {row.saleQty}/{req}
                                                  </span>
                                                )}
                                                {faltaComprar > 0 && (
                                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-700 dark:text-rose-300 font-bold font-mono">
                                                    Falta comprar: {faltaComprar}/{req}
                                                  </span>
                                                )}
                                                {listoEnBodega && (
                                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-700 dark:text-blue-300 font-bold">
                                                    ✓ En bodega · Listo p/ enviar
                                                  </span>
                                                )}
                                                {faltaEnviar > 0 && (
                                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 font-bold font-mono">
                                                    Por enviar: {faltaEnviar}
                                                  </span>
                                                )}
                                                {faltaFacturar > 0 && faltaEnviar === 0 && (
                                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-700 dark:text-purple-300 font-bold font-mono">
                                                    Por facturar: {faltaFacturar}
                                                  </span>
                                                )}
                                              </div>
                                            </div>

                                            <Button
                                              type="button"
                                              variant="outline"
                                              size="sm"
                                              className="h-7 px-2.5 text-[10px] font-bold shrink-0 gap-1 border-amber-500/40 hover:bg-amber-500/10"
                                              onClick={() => {
                                                setLinkInvoiceTxId('')
                                                setLinkInvoiceSearch('')
                                                setLinkItemFilter('')
                                                setIsLinkingInvoicePanelOpen(faltaComprar > 0)
                                                setViewingProductDetail({
                                                  code: row.ep.code,
                                                  description: row.ep.description,
                                                  expectedQty: row.ep.quantity,
                                                  expectedPrice: row.ep.unitPrice,
                                                })
                                              }}
                                              title="Ver compras o vincular factura manualmente a este renglón"
                                            >
                                              <Link2 className="h-3 w-3 text-blue-500" />
                                              {faltaComprar > 0 ? 'Vincular' : 'Ver'}
                                            </Button>
                                          </div>
                                        );
                                      })
                                    )}
                                  </div>
                                </div>

                                {/* COLUMNA DERECHA: VERIFICADO / INGRESADO / ENVIADO / FACTURADO */}
                                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.03] flex flex-col overflow-hidden min-w-0">
                                  <div className="p-3 border-b border-emerald-500/20 bg-emerald-500/10 space-y-2">
                                    <div className="flex items-center justify-between gap-2">
                                      <div className="flex items-center gap-2">
                                        <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                        <h4 className="text-xs font-black uppercase tracking-wide text-emerald-800 dark:text-emerald-300">
                                          Verificado / Ingresado / Facturado
                                        </h4>
                                      </div>
                                      <Badge className="bg-emerald-600 text-white font-mono text-[10px]">
                                        {visibleDoneRows.length} renglón(es)
                                      </Badge>
                                    </div>
                                    <div className="flex flex-wrap gap-1">
                                      {[
                                        { id: 'all', label: `Con Avance (${allDoneRows.length})` },
                                        { id: 'verified', label: `✓ Verificados (${verifiedRows.length})` },
                                        { id: 'bought', label: `Ingresado (${boughtRows.length})` },
                                        { id: 'delivered', label: `Enviado (${deliveredRows.length})` },
                                        { id: 'invoiced', label: `Facturado (${invoicedRows.length})` },
                                      ].map((pill) => (
                                        <button
                                          key={pill.id}
                                          type="button"
                                          onClick={() => setQuickDoneFilter(pill.id as any)}
                                          className={cn(
                                            "px-2 py-0.5 rounded-full text-[10px] font-bold transition-colors border",
                                            quickDoneFilter === pill.id
                                              ? "bg-emerald-600 text-white border-emerald-600"
                                              : "bg-background/80 text-muted-foreground border-border hover:text-foreground"
                                          )}
                                        >
                                          {pill.label}
                                        </button>
                                      ))}
                                    </div>
                                  </div>

                                  <div className="max-h-[380px] overflow-y-auto overflow-x-hidden divide-y divide-border/60">
                                    {visibleDoneRows.length === 0 ? (
                                      <div className="py-12 px-4 text-center text-xs text-muted-foreground space-y-1.5">
                                        <Package className="h-8 w-8 mx-auto opacity-30" />
                                        <p className="font-bold text-foreground">Sin movimientos registrados aún</p>
                                        <p className="text-[11px]">
                                          Aquí aparecerán los productos verificados, comprados, enviados o facturados.
                                        </p>
                                      </div>
                                    ) : (
                                      visibleDoneRows.map((row) => {
                                        const req = row.ep.quantity || 1;
                                        const fullyBought = row.costQty >= req;
                                        const fullyDelivered = row.deliveredQty >= req;
                                        const fullyInvoiced = row.saleQty >= req;
                                        const isVerified = fullyBought && fullyDelivered && fullyInvoiced;

                                        return (
                                          <div
                                            key={`done-${row.ep.code}-${row.ep.description}`}
                                            onClick={() => {
                                              setIsLinkingInvoicePanelOpen(false)
                                              setViewingProductDetail({
                                                code: row.ep.code,
                                                description: row.ep.description,
                                                expectedQty: row.ep.quantity,
                                                expectedPrice: row.ep.unitPrice,
                                              })
                                            }}
                                            className={cn(
                                              "px-3 py-2 hover:bg-emerald-500/[0.07] transition-colors cursor-pointer grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2.5",
                                              isVerified && "bg-emerald-500/[0.06]"
                                            )}
                                          >
                                            <div className="min-w-0 space-y-1">
                                              <div className="flex items-start gap-1.5">
                                                <Badge variant="outline" className="text-[9px] font-mono py-0 px-1.5 shrink-0 mt-0.5">
                                                  {row.ep.code}
                                                </Badge>
                                                <p
                                                  className="text-xs font-semibold text-foreground line-clamp-2 leading-snug break-words"
                                                  title={row.ep.description}
                                                >
                                                  {row.ep.description}
                                                </p>
                                              </div>
                                              <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                                                {isVerified && (
                                                  <span className="px-1.5 py-0.5 rounded font-black bg-emerald-600 text-white">
                                                    ✓ VERIFICADO
                                                  </span>
                                                )}
                                                {(row.costQty > 0 || row.costTotal > 0) && (
                                                  <span
                                                    className={cn(
                                                      "px-1.5 py-0.5 rounded font-bold",
                                                      fullyBought
                                                        ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                                        : "bg-blue-500/15 text-blue-700 dark:text-blue-300"
                                                    )}
                                                  >
                                                    {fullyBought ? '✓ ' : ''}Ingresado: {row.costQty}/{req}
                                                  </span>
                                                )}
                                                {row.deliveredQty > 0 && (
                                                  <span
                                                    className={cn(
                                                      "px-1.5 py-0.5 rounded font-bold",
                                                      fullyDelivered
                                                        ? "bg-indigo-500/20 text-indigo-700 dark:text-indigo-300"
                                                        : "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400"
                                                    )}
                                                  >
                                                    {fullyDelivered ? '✓ ' : ''}Enviado: {row.deliveredQty}/{req}
                                                  </span>
                                                )}
                                                {row.saleQty > 0 && (
                                                  <span
                                                    className={cn(
                                                      "px-1.5 py-0.5 rounded font-bold",
                                                      fullyInvoiced
                                                        ? "bg-green-600 text-white"
                                                        : "bg-green-500/15 text-green-700 dark:text-green-300"
                                                    )}
                                                  >
                                                    {fullyInvoiced ? '✓ ' : ''}Facturado: {row.saleQty}/{req}
                                                  </span>
                                                )}
                                              </div>
                                            </div>

                                            <div className="text-right shrink-0 font-mono text-[10px] pl-1">
                                              {row.costTotal > 0 && (
                                                <div className="font-bold text-foreground">
                                                  ${row.costTotal.toFixed(2)}
                                                </div>
                                              )}
                                              {row.saleTotal > 0 ? (
                                                <div className="text-emerald-600 dark:text-emerald-400 font-bold">
                                                  Fact: ${row.saleTotal.toFixed(2)}
                                                </div>
                                              ) : (
                                                <div className="text-muted-foreground">IVA inc.</div>
                                              )}
                                            </div>
                                          </div>
                                        );
                                      })
                                    )}
                                  </div>
                                </div>
                              </div>
                            </CardContent>
                          )}
                        </Card>
                      )}

                      {/* Tablero de Seguimiento de Suministros de Licitación */}
                      <Card className="border-t-4 border-t-emerald-600 shadow-sm">
                        <CardHeader className="pb-3">
                          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
                            <div>
                              <CardTitle className="text-lg font-bold flex items-center gap-2">
                                <Sparkles className="h-5 w-5 text-emerald-600" />
                                Seguimiento y Cumplimiento de Licitación
                              </CardTitle>
                              <CardDescription className="text-xs">
                                Control renglón por renglón: contratado vs. compras vinculadas, remisiones entregadas y saldo pendiente.
                              </CardDescription>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              {allChildComponents.length > 0 && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="h-8 text-xs font-bold gap-1.5 border-rose-500/50 text-rose-500 hover:bg-rose-500/10"
                                  onClick={handleUnlinkAllItems}
                                  title="Separa todos los insumos agrupados y restaura todos los renglones y el Monto OC"
                                >
                                  <RefreshCw className="h-3.5 w-3.5" />
                                  Deshacer Agrupación ({allChildComponents.length})
                                </Button>
                              )}
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8 text-xs font-semibold gap-1.5"
                                onClick={() =>
                                  setEditingOcLine({
                                    isNew: true,
                                    originalCode: '',
                                    code: `R-${(currentProject.expectedProducts?.length || 0) + 1}`,
                                    description: '',
                                    unit: 'Unidad',
                                    quantity: 1,
                                    unitPrice: 0,
                                  })
                                }
                              >
                                <Plus className="h-3.5 w-3.5" />
                                Añadir Renglón
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8 text-xs font-semibold gap-1.5 border-primary/30 text-primary hover:bg-primary/10"
                                onClick={() => setIsKitConfigOpen(true)}
                              >
                                <Layers className="h-3.5 w-3.5" />
                                Estructurar Kits e Insumos
                              </Button>
                              <Badge className="bg-emerald-600 text-white font-mono text-xs">
                                {productRows.filter(r => r.deliveredQty >= r.ep.quantity).length} de {productRows.length} Renglones Cumplidos
                                {allChildComponents.length > 0 && ` (${allChildComponents.length} Insumos de Bodega)`}
                              </Badge>
                            </div>
                          </div>
                        </CardHeader>
                        <CardContent>
                          <div className="overflow-x-auto rounded-lg border">
                            <Table className="text-xs">
                              <TableHeader className="bg-muted/60">
                                <TableRow>
                                  <TableHead className="font-bold">Renglón / Descripción Oficial</TableHead>
                                  <TableHead className="text-center font-bold">Unidad</TableHead>
                                  <TableHead className="text-right font-bold bg-muted/40">Contratado</TableHead>
                                  <TableHead className="text-right font-bold text-rose-700 bg-rose-50/50">Comprado</TableHead>
                                  <TableHead className="text-right font-bold text-blue-700 bg-blue-50/50">Entregado</TableHead>
                                  <TableHead className="text-right font-bold text-green-700 bg-green-50/50">Facturado</TableHead>
                                  <TableHead className="text-right font-bold text-amber-700 bg-amber-50/50">Saldo Pendiente</TableHead>
                                  <TableHead className="text-center font-bold">Avance</TableHead>
                                  <TableHead className="text-center font-bold">Estado</TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {productRows.map((row, idx) => {
                                  const reqQty = row.ep.quantity || 1;
                                  const pctDelivered = Math.min(Math.round((row.deliveredQty / reqQty) * 100), 100);
                                  const isComplete = row.deliveredQty >= reqQty;
                                  const isVerified = row.costQty >= reqQty && row.deliveredQty >= reqQty && row.saleQty >= reqQty;
                                  const isBilledPending = row.saleQty > 0 && (row.costQty < reqQty || row.deliveredQty < reqQty);
                                  const isExpanded = !!expandedKitCodes[row.ep.code];

                                  let isStocked = false;
                                  let statusBadge = null;

                                  if (isVerified) {
                                    statusBadge = (
                                      <Badge className="bg-emerald-600 hover:bg-emerald-700 text-white text-[9px] font-black" title="Comprado, entregado y facturado al 100%">
                                        ✓ VERIFICADO
                                      </Badge>
                                    );
                                  } else if (isBilledPending) {
                                    const missBuy = Math.max(0, reqQty - row.costQty);
                                    const missDel = Math.max(0, reqQty - row.deliveredQty);
                                    statusBadge = (
                                      <Badge
                                        className="bg-purple-600 hover:bg-purple-700 text-white text-[9px] font-bold"
                                        title={`Ya facturado (${row.saleQty}/${reqQty}). Pendiente: ${missBuy > 0 ? `comprar ${missBuy} u.` : ''}${missBuy > 0 && missDel > 0 ? ' y ' : ''}${missDel > 0 ? `entregar ${missDel} u.` : ''}`}
                                      >
                                        FACT. · PEND. {missBuy > 0 && missDel > 0 ? 'COMPRA/ENVÍO' : missBuy > 0 ? 'COMPRA' : 'ENVÍO'}
                                      </Badge>
                                    );
                                  } else if (isComplete) {
                                    statusBadge = (
                                      <Badge className="bg-emerald-600 hover:bg-emerald-700 text-white text-[9px] font-bold">
                                        ✓ ENTREGADO
                                      </Badge>
                                    );
                                  } else if (row.isKit && row.childComponents.length > 0) {
                                    if (row.assembledKits >= reqQty) {
                                      isStocked = true;
                                      statusBadge = (
                                        <Badge className="bg-emerald-600 text-white text-[9px] font-bold" title="Todos los insumos de bodega completos para los kits contratados">
                                          EN BODEGA (LISTO)
                                        </Badge>
                                      );
                                    } else if (row.assembledKits > 0) {
                                      statusBadge = (
                                        <Badge className="bg-blue-600 text-white text-[9px] font-bold" title={`${row.assembledKits} de ${reqQty} kits completos armados con insumos de bodega`}>
                                          EN BODEGA ({row.assembledKits}/{reqQty})
                                        </Badge>
                                      );
                                    } else if (row.costTotal > 0) {
                                      statusBadge = (
                                        <Badge className="bg-amber-500 text-white text-[9px] font-bold" title="Insumos comprados en bodega pero pendientes de completar kit">
                                          INSUMOS PARCIALES
                                        </Badge>
                                      );
                                    } else {
                                      statusBadge = (
                                        <Badge variant="destructive" className="text-[9px] font-bold">
                                          SIN COMPRAS
                                        </Badge>
                                      );
                                    }
                                  } else {
                                    isStocked = row.costQty >= reqQty;
                                    if (isStocked) {
                                      statusBadge = (
                                        <Badge className="bg-blue-600 hover:bg-blue-700 text-white text-[9px] font-bold" title="Comprado en bodega, pendiente de remisión">
                                          EN BODEGA
                                        </Badge>
                                      );
                                    } else if (row.costQty === 0) {
                                      statusBadge = (
                                        <Badge variant="destructive" className="text-[9px] font-bold">
                                          SIN COMPRAS
                                        </Badge>
                                      );
                                    } else {
                                      statusBadge = (
                                        <Badge className="bg-amber-500 hover:bg-amber-600 text-white text-[9px] font-bold">
                                          EN PROCESO
                                        </Badge>
                                      );
                                    }
                                  }

                                  return (
                                    <React.Fragment key={idx}>
                                      <TableRow className={cn(isComplete && "bg-emerald-50/30 dark:bg-emerald-950/10")}>
                                        <TableCell className="font-medium">
                                          <div className="flex flex-col">
                                            <div className="flex items-center gap-1.5 flex-wrap">
                                              <Badge variant="outline" className="font-mono text-[9px] font-bold text-primary">
                                                {row.ep.code || `R-${idx + 1}`}
                                              </Badge>
                                              <span className="font-semibold">{row.ep.description}</span>
                                              <Button
                                                type="button"
                                                variant="ghost"
                                                size="sm"
                                                className="h-5 px-1.5 text-[10px] text-muted-foreground hover:text-primary hover:bg-primary/10 gap-1"
                                                onClick={() =>
                                                  setEditingOcLine({
                                                    isNew: false,
                                                    originalCode: row.ep.code,
                                                    code: row.ep.code,
                                                    description: row.ep.description,
                                                    unit: row.ep.unit || 'Unidad',
                                                    quantity: row.ep.quantity,
                                                    unitPrice: row.ep.unitPrice,
                                                  })
                                                }
                                                title="Editar manualmente este renglón (cantidad, precio, descripción o eliminar)"
                                              >
                                                <Pencil className="h-2.5 w-2.5" /> Editar
                                              </Button>
                                              <Button
                                                type="button"
                                                variant="ghost"
                                                size="sm"
                                                className="h-5 px-1.5 text-[10px] text-blue-500 hover:text-blue-400 hover:bg-blue-500/10 gap-1 font-semibold"
                                                onClick={() => {
                                                  setLinkInvoiceTxId('')
                                                  setLinkInvoiceSearch('')
                                                  setLinkItemFilter('')
                                                  setIsLinkingInvoicePanelOpen(true)
                                                  setViewingProductDetail({
                                                    code: row.ep.code,
                                                    description: row.ep.description,
                                                    expectedQty: row.ep.quantity,
                                                    expectedPrice: row.ep.unitPrice,
                                                  })
                                                }}
                                                title="Seleccionar manualmente una factura y sus ítems para vincularlos a este renglón"
                                              >
                                                <Link2 className="h-2.5 w-2.5" /> Vincular Factura
                                              </Button>
                                              {row.isKit && (
                                                <Badge variant="outline" className="text-[9px] py-0 px-1.5 border-indigo-500/40 text-indigo-600 dark:text-indigo-400 bg-indigo-500/10 gap-1 font-semibold">
                                                  <Layers className="h-2.5 w-2.5" />
                                                  Kit ({row.childComponents.length} insumos)
                                                </Badge>
                                              )}
                                            </div>
                                            {row.ep.unitPrice > 0 && (
                                              <span className="text-[10px] text-muted-foreground mt-0.5">
                                                Presupuesto Venta: ${row.ep.unitPrice.toFixed(2)} c/u • Subtotal: ${(reqQty * row.ep.unitPrice).toFixed(2)}
                                              </span>
                                            )}
                                            {row.isKit && row.childComponents.length > 0 && (
                                              <div className="mt-1 flex flex-wrap items-center gap-2">
                                                <Button
                                                  variant="ghost"
                                                  size="sm"
                                                  className="h-6 text-[10px] px-2 py-0 gap-1 text-primary hover:bg-primary/10 font-bold"
                                                  onClick={() => toggleExpandKit(row.ep.code)}
                                                >
                                                  {isExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                                                  {isExpanded ? 'Ocultar Insumos de Bodega' : `Ver ${row.childComponents.length} Insumos de Bodega`}
                                                </Button>
                                                {row.costTotal > 0 && (
                                                  <span className="text-[10px] text-muted-foreground font-mono">
                                                    Inversión en insumos: <strong className="text-foreground">${row.costTotal.toFixed(2)}</strong>
                                                  </span>
                                                )}
                                              </div>
                                            )}
                                            {!row.isKit && row.costItemsCount > 0 && (
                                              <div
                                                className="mt-1 inline-flex flex-wrap items-center gap-1.5 text-[10px] text-blue-600 dark:text-blue-400 cursor-pointer hover:underline"
                                                onClick={() => setViewingProductDetail({
                                                  code: row.ep.code,
                                                  description: row.ep.description,
                                                  expectedQty: row.ep.quantity,
                                                  expectedPrice: row.ep.unitPrice
                                                })}
                                                title="Haga clic para ver el desglose de productos de facturas de proveedor unificados en este ítem"
                                              >
                                                <Badge variant="outline" className="text-[9px] py-0 px-1.5 border-blue-500/40 text-blue-600 dark:text-blue-400 bg-blue-500/10 gap-1">
                                                  <Link2 className="h-2.5 w-2.5" />
                                                  {row.costItemsCount} prod(s) proveedor unificados (${row.costTotal.toFixed(2)} IVA inc.)
                                                </Badge>
                                                <span className="text-[9px] text-muted-foreground truncate max-w-[280px]">
                                                  {row.unifiedDescriptions.slice(0, 3).join(' • ')}
                                                </span>
                                              </div>
                                            )}
                                          </div>
                                        </TableCell>
                                        <TableCell className="text-center text-muted-foreground text-[10px]">
                                          {(row.ep as any).unit || (row.isKit ? 'Kit' : 'Unidad')}
                                        </TableCell>
                                        <TableCell className="text-right font-bold bg-muted/20">
                                          {reqQty}
                                        </TableCell>
                                        <TableCell className="text-right font-mono font-bold text-rose-700 bg-rose-50/20">
                                          {row.isKit && row.childComponents.length > 0 ? (
                                            <div>
                                              <span>{row.assembledKits}</span>
                                              <span className="block text-[8px] text-muted-foreground font-normal">kits listos</span>
                                            </div>
                                          ) : row.costItemsCount > 0 ? (
                                            <div className="flex flex-col items-end gap-0.5">
                                              <button
                                                type="button"
                                                onClick={() => setViewingProductDetail({
                                                  code: row.ep.code,
                                                  description: row.ep.description,
                                                  expectedQty: row.ep.quantity,
                                                  expectedPrice: row.ep.unitPrice
                                                })}
                                                className="hover:underline cursor-pointer text-right"
                                                title="Haz clic para convertir unidades (cientos ×100, docenas ×12, cajas o cantidad manual)"
                                              >
                                                <span>{row.costQty}</span>
                                                <span className="block text-[9px] font-sans font-semibold text-amber-500 hover:text-amber-400">
                                                  ⇄ Convertir
                                                </span>
                                              </button>
                                            </div>
                                          ) : (
                                            row.costQty
                                          )}
                                        </TableCell>
                                        <TableCell className="text-right font-mono font-bold text-blue-700 bg-blue-50/20">
                                          {row.deliveredQty}
                                        </TableCell>
                                        <TableCell className="text-right font-mono font-bold text-green-700 bg-green-50/20">
                                          {row.saleQty}
                                        </TableCell>
                                        <TableCell className="text-right font-mono font-bold text-amber-700 bg-amber-50/20">
                                          {Math.max(0, reqQty - row.deliveredQty)}
                                        </TableCell>
                                        <TableCell className="text-center w-[120px]">
                                          <div className="space-y-1">
                                            <Progress value={pctDelivered} className="h-2" />
                                            <span className="text-[9px] font-bold text-muted-foreground">{pctDelivered}%</span>
                                          </div>
                                        </TableCell>
                                        <TableCell className="text-center">
                                          {statusBadge}
                                        </TableCell>
                                      </TableRow>

                                      {/* Desglose de Insumos Anidado */}
                                      {row.isKit && isExpanded && (
                                        <TableRow className="bg-muted/15 border-y-2 border-indigo-500/20">
                                          <TableCell colSpan={9} className="p-3">
                                            <div className="bg-card rounded-xl border p-3.5 space-y-2.5 shadow-sm">
                                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b">
                                                <div className="flex items-center gap-2">
                                                  <Badge className="bg-indigo-600 text-white text-[10px] gap-1">
                                                    <Layers className="h-3 w-3" /> Insumos y Componentes de Bodega
                                                  </Badge>
                                                  <span className="text-xs font-bold text-foreground">
                                                    Desglose de compras para: {row.ep.description}
                                                  </span>
                                                </div>
                                                <div className="flex items-center gap-3 text-xs">
                                                  <span className="text-muted-foreground font-mono text-[11px]">
                                                    Inversión en insumos: <strong className="text-foreground">${row.childComponents.reduce((acc, c) => acc + c.costTotal, 0).toFixed(2)}</strong>
                                                  </span>
                                                  <Button
                                                    variant="outline"
                                                    size="sm"
                                                    className="h-6 text-[10px] px-2 font-semibold gap-1 text-primary border-primary/30"
                                                    onClick={() => setIsKitConfigOpen(true)}
                                                  >
                                                    <Plus className="h-3 w-3" /> Gestionar Insumos
                                                  </Button>
                                                </div>
                                              </div>

                                              <div className="overflow-x-auto rounded-lg border">
                                                <Table className="text-xs">
                                                  <TableHeader className="bg-muted/40">
                                                    <TableRow>
                                                      <TableHead className="font-bold">Insumo de Bodega</TableHead>
                                                      <TableHead className="text-center">Cód. Bodega</TableHead>
                                                      <TableHead className="text-right">Por Kit</TableHead>
                                                      <TableHead className="text-right font-bold">Total Requerido</TableHead>
                                                      <TableHead className="text-right font-bold text-rose-700 bg-rose-50/40">Comprado en Bodega</TableHead>
                                                      <TableHead className="text-right">Costo Unit. Prom.</TableHead>
                                                      <TableHead className="text-right font-bold">Inversión Total</TableHead>
                                                      <TableHead className="text-center">Estado Stock</TableHead>
                                                      <TableHead className="text-center">Acción</TableHead>
                                                    </TableRow>
                                                  </TableHeader>
                                                  <TableBody>
                                                    {row.childComponents.map((cd, cIdx) => {
                                                      const isItemStocked = cd.costQty >= cd.requiredTotal;
                                                      return (
                                                        <TableRow key={cIdx} className="hover:bg-muted/30">
                                                          <TableCell className="font-medium">
                                                            <div className="flex flex-col">
                                                              <span className="font-semibold text-foreground">{cd.comp.description}</span>
                                                              {cd.costItemsCount > 0 && (
                                                                <span className="text-[9px] text-muted-foreground">
                                                                  {cd.unifiedDescriptions.slice(0, 2).join(' • ')}
                                                                </span>
                                                              )}
                                                            </div>
                                                          </TableCell>
                                                          <TableCell className="text-center font-mono text-primary text-[10px] font-bold">
                                                            {cd.comp.code || 'S/C'}
                                                          </TableCell>
                                                          <TableCell className="text-right font-mono">{cd.qtyPerParent}</TableCell>
                                                          <TableCell className="text-right font-mono font-bold">{cd.requiredTotal}</TableCell>
                                                          <TableCell className="text-right font-mono font-bold text-rose-700 bg-rose-50/20">
                                                            {cd.costQty}
                                                          </TableCell>
                                                          <TableCell className="text-right font-mono text-muted-foreground">
                                                            ${cd.avgCost.toFixed(2)}
                                                          </TableCell>
                                                          <TableCell className="text-right font-mono font-bold text-foreground">
                                                            ${cd.costTotal.toFixed(2)}
                                                          </TableCell>
                                                          <TableCell className="text-center">
                                                            {isItemStocked ? (
                                                              <Badge className="bg-emerald-600 text-white text-[9px] py-0 font-bold">
                                                                ✓ 100% en Bodega
                                                              </Badge>
                                                            ) : cd.costQty > 0 ? (
                                                              <Badge className="bg-amber-500 text-white text-[9px] py-0 font-bold">
                                                                {cd.costQty} de {cd.requiredTotal} (Faltan {cd.missingQty})
                                                              </Badge>
                                                            ) : (
                                                              <Badge variant="destructive" className="text-[9px] py-0 font-bold">
                                                                Sin Compras
                                                              </Badge>
                                                            )}
                          </TableCell>
                                                          <TableCell className="text-center">
                                                            <Button
                                                              variant="ghost"
                                                              size="sm"
                                                              className="h-6 text-[10px] text-muted-foreground hover:text-destructive px-2"
                                                              onClick={() => handleUnlinkItem(cd.comp.code)}
                                                              title="Desvincular como componente y volver a Renglón Oficial"
                                                            >
                                                              Desvincular
                                                            </Button>
                                                          </TableCell>
                                                        </TableRow>
                                                      );
                                                    })}
                                                  </TableBody>
                                                </Table>
                                              </div>
                                            </div>
                                          </TableCell>
                                        </TableRow>
                                      )}
                                    </React.Fragment>
                                  );
                                })}
                                {productRows.length === 0 && (
                                  <TableRow>
                                    <TableCell colSpan={9} className="text-center py-8 text-muted-foreground italic text-xs">
                                      No hay renglones registrados en la licitación. Use "Cargar Licitación (PDF con IA)" para importarlos.
                                    </TableCell>
                                  </TableRow>
                                )}
                              </TableBody>
                            </Table>
                          </div>
                        </CardContent>
                      </Card>

                      {/* 1. Tabla de Margen y Rentabilidad por Producto */}
                      <Card className="border-t-4 border-t-primary shadow-sm">
                        <CardHeader className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 pb-2">
                          <div>
                            <CardTitle className="text-lg font-bold flex items-center gap-2">
                              <TrendingUp className="h-5 w-5 text-green-600" />
                              Margen y Rentabilidad por Producto
                            </CardTitle>
                            <CardDescription className="text-xs">
                              Comparativa de Ventas vs. Costos reales de Adquisición/Insumos por ítem (<strong>incluye automáticamente el 13% de IVA en compras CCF</strong>).
                            </CardDescription>
                          </div>
                          <Button size="sm" variant="outline" className="gap-2 border-green-600 text-green-700 hover:bg-green-50 shrink-0" onClick={exportKardexExcel}>
                            <FileDown className="h-4 w-4" /> Exportar Kardex (Excel)
                          </Button>
                        </CardHeader>
                        <CardContent>
                          <div className="overflow-x-auto rounded-lg border">
                            <Table className="text-xs">
                              <TableHeader className="bg-muted/60">
                                <TableRow>
                                  <TableHead className="font-bold">Producto</TableHead>
                                  <TableHead className="text-center bg-green-50/50 text-green-900 border-x" colSpan={3}>Venta (IVA Inc.)</TableHead>
                                  <TableHead className="text-center bg-orange-50/50 text-orange-900 border-r" colSpan={3}>Costo Real IVA Inc. (Compras / Matriz)</TableHead>
                                  <TableHead className="text-right font-bold bg-primary/5">Margen Real ($ / %)</TableHead>
                                </TableRow>
                                <TableRow className="text-[10px] uppercase font-bold text-muted-foreground bg-muted/30">
                                  <TableHead></TableHead>
                                  <TableHead className="text-right border-l">Cant.</TableHead>
                                  <TableHead className="text-right">Precio Unit.</TableHead>
                                  <TableHead className="text-right border-r">Venta Total</TableHead>
                                  <TableHead className="text-right">Cant.</TableHead>
                                  <TableHead className="text-right">Costo Unit.</TableHead>
                                  <TableHead className="text-right border-r">Costo Total</TableHead>
                                  <TableHead className="text-right"></TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {productRows.length === 0 ? (
                                  <TableRow>
                                    <TableCell colSpan={8} className="h-24 text-center text-muted-foreground italic">
                                      No hay productos configurados en la Orden de Compra de este proyecto.
                                    </TableCell>
                                  </TableRow>
                                ) : (
                                  productRows.map((r, idx) => (
                                    <TableRow key={idx} className="hover:bg-muted/30">
                                      <TableCell className="font-medium max-w-[200px] truncate" title={r.ep.description}>
                                        <div className="flex items-center gap-1.5">
                                          <span className="font-bold text-foreground">{r.ep.code || 'S/C'}</span>
                                          {r.isKit && (
                                            <Badge variant="outline" className="text-[8px] py-0 px-1 border-indigo-500/40 text-indigo-600 bg-indigo-500/10 font-bold">
                                              Kit ({r.childComponents.length})
                                            </Badge>
                                          )}
                                        </div>
                                        <span className="block text-[10px] text-muted-foreground truncate">{r.ep.description}</span>
                                      </TableCell>

                                      {/* Venta */}
                                      <TableCell className="text-right border-l font-semibold">{r.saleQty}</TableCell>
                                      <TableCell className="text-right text-muted-foreground">${r.saleAvgUnitPrice.toFixed(2)}</TableCell>
                                      <TableCell className="text-right font-bold text-green-600 border-r">${r.saleTotal.toFixed(2)}</TableCell>

                                      {/* Costo */}
                                      <TableCell className="text-right font-semibold">{r.costQty}</TableCell>
                                      <TableCell className="text-right text-muted-foreground">${r.costAvgUnitPrice.toFixed(r.costAvgUnitPrice > 0 && r.costAvgUnitPrice < 0.1 ? 4 : 2)}</TableCell>
                                      <TableCell className="text-right font-bold text-orange-600 border-r">${r.costTotal.toFixed(2)}</TableCell>

                                      {/* Margen */}
                                      <TableCell className="text-right font-bold bg-primary/5">
                                        <div className={cn("text-xs font-black", r.marginAmount >= 0 ? "text-green-600" : "text-destructive")}>
                                          ${r.marginAmount.toFixed(2)}
                                        </div>
                                        <div className="text-[9px] text-muted-foreground">
                                          {r.marginPercent.toFixed(1)}%
                                        </div>
                                      </TableCell>
                                    </TableRow>
                                  ))
                                )}
                              </TableBody>
                            </Table>
                          </div>
                        </CardContent>
                      </Card>

                      {/* 2. Tabla de Control de Entregas e Individualidad Parcial */}
                      <Card>
                        <CardHeader className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 pb-2">
                          <div>
                            <CardTitle className="text-lg font-bold flex items-center gap-2">
                              <Package className="h-5 w-5 text-blue-600" />
                              Control de Entregas Parciales y Facturación
                            </CardTitle>
                            <CardDescription className="text-xs">
                              Monitoreo de lo despachado en remisiones individuales vs. facturado por comprobante DTE.
                            </CardDescription>
                          </div>
                        </CardHeader>
                        <CardContent>
                          <div className="overflow-x-auto rounded-lg border">
                            <Table className="text-xs">
                              <TableHeader className="bg-muted/50">
                                <TableRow>
                                  <TableHead className="font-bold">Producto OC</TableHead>
                                  <TableHead className="text-right">Cotizado (OC)</TableHead>
                                  <TableHead className="text-right text-rose-600">Comprado</TableHead>
                                  <TableHead className="text-right text-blue-600">Enviado (Remisión)</TableHead>
                                  <TableHead className="text-right text-green-600">Facturado (DTE)</TableHead>
                                  <TableHead className="text-center">Pend. Comprar</TableHead>
                                  <TableHead className="text-center">Pend. Enviar</TableHead>
                                  <TableHead className="text-center">Estado Comparativo</TableHead>
                                  <TableHead className="text-center">Detalle</TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {productRows.map((r, idx) => {
                                  const req = r.ep.quantity || 1;
                                  const pendBuy = Math.max(0, req - r.costQty);
                                  const isVerifiedRow = pendBuy === 0 && r.pendingDeliver <= 0 && r.saleQty >= req;
                                  const isBilledMissingSupply = r.saleQty > 0 && (pendBuy > 0 || r.pendingDeliver > 0);
                                  return (
                                  <TableRow key={idx} className={cn("hover:bg-muted/30", isVerifiedRow && "bg-emerald-500/[0.04]", isBilledMissingSupply && "bg-purple-500/[0.04]")}>
                                    <TableCell className="font-medium max-w-[220px] truncate" title={r.ep.description}>
                                      <span className="font-bold">{r.ep.code || 'S/C'}</span> - {r.ep.description}
                                    </TableCell>
                                    <TableCell className="text-right font-semibold">
                                      {r.ep.quantity}
                                      <span className="block text-[9px] text-muted-foreground">${(r.ep.quantity * r.ep.unitPrice).toFixed(2)}</span>
                                    </TableCell>
                                    <TableCell className="text-right text-rose-600 font-bold font-mono">
                                      {r.costQty}
                                    </TableCell>
                                    <TableCell className="text-right text-blue-600 font-bold">
                                      {r.deliveredQty}
                                      <span className="block text-[9px] text-muted-foreground">${(r.deliveredQty * r.ep.unitPrice).toFixed(2)}</span>
                                    </TableCell>
                                    <TableCell className="text-right text-green-600 font-bold">
                                      {r.saleQty}
                                    </TableCell>

                                    {/* Pendiente Comprar */}
                                    <TableCell className="text-center">
                                      {pendBuy > 0 ? (
                                        <Badge variant="outline" className="text-[9px] bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30 font-mono">
                                          {pendBuy} por comprar
                                        </Badge>
                                      ) : (
                                        <Badge variant="outline" className="text-[9px] bg-emerald-500/10 text-emerald-600 border-emerald-500/30">
                                          ✓ Comprado
                                        </Badge>
                                      )}
                                    </TableCell>
                                    
                                    {/* Pendiente Enviar */}
                                    <TableCell className="text-center">
                                      {r.pendingDeliver > 0 ? (
                                        <Badge variant="outline" className="text-[9px] bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30 font-mono">
                                          {r.pendingDeliver} por enviar
                                        </Badge>
                                      ) : r.pendingDeliver < 0 ? (
                                        <Badge variant="outline" className="text-[9px] bg-purple-500/10 text-purple-600 border-purple-500/30">
                                          +{Math.abs(r.pendingDeliver)} sobre-entrega
                                        </Badge>
                                      ) : (
                                        <Badge variant="outline" className="text-[9px] bg-emerald-500/10 text-emerald-600 border-emerald-500/30">
                                          ✓ Enviado
                                        </Badge>
                                      )}
                                    </TableCell>

                                    {/* Estado Comparativo */}
                                    <TableCell className="text-center">
                                      {isVerifiedRow ? (
                                        <Badge className="text-[9px] bg-emerald-600 text-white font-black">
                                          ✓ VERIFICADO
                                        </Badge>
                                      ) : isBilledMissingSupply ? (
                                        <Badge className="text-[9px] bg-purple-600 text-white font-bold">
                                          Facturado · Pend. {pendBuy > 0 && r.pendingDeliver > 0 ? 'Compra/Envío' : pendBuy > 0 ? 'Compra' : 'Envío'}
                                        </Badge>
                                      ) : r.saleQty < req && r.deliveredQty > r.saleQty ? (
                                        <Badge className="text-[9px] bg-blue-600 text-white">
                                          {r.deliveredQty - r.saleQty} por facturar
                                        </Badge>
                                      ) : (
                                        <Badge variant="secondary" className="text-[9px]">
                                          Por facturar ({Math.max(0, req - r.saleQty)})
                                        </Badge>
                                      )}
                                    </TableCell>

                                    {/* Ver Detalle */}
                                    <TableCell className="text-center">
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        className="h-7 text-xs gap-1 text-primary hover:bg-primary/10"
                                        onClick={() => setViewingProductDetail({
                                          code: r.ep.code,
                                          description: r.ep.description,
                                          expectedQty: r.ep.quantity,
                                          expectedPrice: r.ep.unitPrice
                                        })}
                                      >
                                        <Eye className="h-3.5 w-3.5" /> Ver
                                      </Button>
                                    </TableCell>
                                  </TableRow>
                                  );
                                })}
                              </TableBody>
                            </Table>
                          </div>
                        </CardContent>
                      </Card>
                    </div>
                  );
                })()}

               <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                 <Card>
                    <CardHeader><CardTitle className="text-lg text-blue-600 font-bold flex items-center gap-2"><Package className="h-5 w-5" /> 1. Ingresar Nota de Remisión</CardTitle></CardHeader>
                    <CardContent className="space-y-4">
                      <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label>N° de Remisión / Envío</Label>
                          <Input placeholder="Ej. REM-001" value={manualPurchase.codigoGeneracion} onChange={e => setManualPurchase({...manualPurchase, codigoGeneracion: e.target.value})} />
                        </div>
                        <div className="space-y-2">
                          <Label>Fecha de Entrega</Label>
                          <Input type="date" value={manualPurchase.issueDate.split('T')[0]} onChange={e => setManualPurchase({...manualPurchase, issueDate: new Date(e.target.value).toISOString()})} />
                        </div>
                      </div>
                      
                      <div className="bg-muted/40 p-4 rounded-xl border space-y-3">
                        <h4 className="text-xs font-bold uppercase text-muted-foreground">Agregar Productos Entregados</h4>
                        
                        {currentProject?.expectedProducts && currentProject.expectedProducts.length > 0 && (
                          <div className="space-y-1">
                            <Label className="text-[10px] font-bold text-muted-foreground flex items-center gap-1">
                              <Sliders className="h-3 w-3 text-primary" /> Seleccionar Producto de la OC (Cascada):
                            </Label>
                            <Select
                              value=""
                              onValueChange={(val) => {
                                const ep = currentProject.expectedProducts.find(p => p.code === val || p.description === val);
                                if (ep) {
                                  setTempManualItem({
                                    ...tempManualItem,
                                    code: ep.code || '',
                                    description: ep.description || '',
                                    unitPrice: ep.unitPrice || 0,
                                    lineTotal: (tempManualItem.quantity || 1) * (ep.unitPrice || 0)
                                  });
                                }
                              }}
                            >
                              <SelectTrigger className="h-8 text-xs bg-background">
                                <SelectValue placeholder="-- Seleccionar de la Orden de Compra --" />
                              </SelectTrigger>
                              <SelectContent className="max-h-[220px]">
                                {currentProject.expectedProducts.map((ep, idx) => (
                                  <SelectItem key={idx} value={ep.code || ep.description} className="text-xs">
                                    <span className="font-bold font-mono text-primary">{ep.code || 'S/C'}</span> - {ep.description}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                          <Input className="h-8 text-xs font-mono" placeholder="Código" value={tempManualItem.code} onChange={e => {
                            const code = e.target.value;
                            const ep = currentProject?.expectedProducts.find(p => p.code?.trim().toLowerCase() === code.trim().toLowerCase());
                            if (ep) {
                              setTempManualItem({...tempManualItem, code, description: ep.description, unitPrice: ep.unitPrice, lineTotal: (tempManualItem.quantity || 1) * ep.unitPrice});
                            } else {
                              setTempManualItem({...tempManualItem, code});
                            }
                          }} />
                          <Input className="h-8 text-xs sm:col-span-2" placeholder="Descripción" value={tempManualItem.description} onChange={e => setTempManualItem({...tempManualItem, description: e.target.value})} />
                          <Input type="number" className="h-8 text-xs text-right" placeholder="Cant." value={tempManualItem.quantity} onChange={e => {
                            const qty = Number(e.target.value);
                            setTempManualItem({...tempManualItem, quantity: qty, lineTotal: qty * tempManualItem.unitPrice});
                          }} />
                        </div>
                        <Button variant="outline" size="sm" className="w-full h-8 text-xs font-bold" onClick={handleAddManualItem}>Añadir a Remisión</Button>
                      </div>

                      {manualItems.length > 0 && (
                        <div className="border rounded-lg overflow-hidden">
                          <Table>
                            <TableHeader className="bg-muted"><TableRow><TableHead>Item</TableHead><TableHead className="text-right">Cant.</TableHead></TableRow></TableHeader>
                            <TableBody>
                              {manualItems.map((item, idx) => (
                                <TableRow key={idx}>
                                  <TableCell className="text-xs py-1.5">{item.code} - {item.description}</TableCell>
                                  <TableCell className="text-xs py-1.5 text-right">{item.quantity}</TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                          <div className="p-3 bg-muted/30">
                            <Button className="w-full bg-blue-600 hover:bg-blue-700" onClick={handleSaveRemission}>Guardar Nota de Remisión</Button>
                          </div>
                        </div>
                      )}
                    </CardContent>
                 </Card>

                 <Card>
                    <CardHeader><CardTitle className="text-lg text-green-600 font-bold flex items-center gap-2"><ReceiptText className="h-5 w-5" /> 2. Cargar Venta Emitida</CardTitle></CardHeader>
                   <CardContent className="space-y-6">
                      <div 
                        className={cn("border-2 border-dashed rounded-xl p-8 flex flex-col items-center gap-4 cursor-pointer", isDragging ? "bg-primary/5 border-primary" : "border-border")}
                        onDragOver={e => { e.preventDefault(); setIsDragging(true); }}
                        onDragLeave={() => setIsDragging(false)}
                        onDrop={handleDrop}
                        onClick={() => fileInputEmitRef.current?.click()}
                      >
                        <input type="file" ref={fileInputEmitRef} className="hidden" accept=".json" onChange={handleFileUpload} />
                        <ReceiptText className="h-10 w-10 text-primary" />
                        <p className="text-sm font-bold">Arrastrar Factura de Venta</p>
                      </div>
                      <Button className="w-full h-12" onClick={() => handleProcessData()} disabled={!jsonInput}>Analizar Contra OC</Button>
                   </CardContent>
                </Card>
                <Card>
                   <CardHeader><CardTitle className="text-lg">Resultado de Auditoría</CardTitle></CardHeader>
                   <CardContent>
                      {mappedData ? (
                        <div className="space-y-4">
                           {(() => {
                             const customer = entities.find(e => e.id === currentProject?.customerId)
                             const isGC = customer?.isGranContribuyente || false
                             const docType = (mappedData.documentType || '01').trim()
                             const isCCF = docType === '03' || docType === '05'
                             const isFCF = docType === '01'
                             const subtotal = mappedData.subtotal || 0
                             const defaultCalc = computeElSalvadorDteTotals(docType, subtotal)
                             const tax = mappedData.taxAmount !== undefined && mappedData.taxAmount !== null
                               ? Number(mappedData.taxAmount)
                               : defaultCalc.taxAmount
                             const parsedRetention = mappedData.retentionAmount || 0
                             const calculatedRetention = parsedRetention > 0 
                               ? parsedRetention 
                               : (isGC && docType === '03' && subtotal >= 100 ? Number((subtotal * 0.01).toFixed(2)) : 0)
                             const perception = mappedData.perceptionAmount || 0
                             const adjustedTotal = mappedData.totalAmount || Number(((isCCF ? subtotal + tax : subtotal) - calculatedRetention + perception).toFixed(2))

                             return (
                               <>
                                 <div className="p-4 bg-muted rounded-xl space-y-2 text-xs">
                                    <div className="flex justify-between"><span>{isFCF ? 'Subtotal (IVA inc.):' : 'Subtotal:'}</span><span>${subtotal.toFixed(2)}</span></div>
                                    <div className="flex justify-between"><span>{isFCF ? 'IVA (13% incluido):' : 'IVA (13%):'}</span><span>${tax.toFixed(2)}</span></div>
                                    {calculatedRetention > 0 && (
                                      <div className="flex justify-between text-red-500 font-medium animate-in fade-in duration-300">
                                        <span>Retención IVA (1%):</span>
                                        <span>-${calculatedRetention.toFixed(2)}</span>
                                      </div>
                                    )}
                                    {perception > 0 && (
                                      <div className="flex justify-between text-green-600 font-medium">
                                        <span>Percepción IVA (1%):</span>
                                        <span>+${perception.toFixed(2)}</span>
                                      </div>
                                    )}
                                    <div className="flex justify-between text-base font-black border-t mt-2 pt-2 text-foreground">
                                      <span>Total a Recibir:</span>
                                      <span>${adjustedTotal.toFixed(2)}</span>
                                    </div>
                                    <div className="flex justify-between border-t pt-2 mt-2 text-muted-foreground">
                                      <span>Objetivo OC:</span>
                                      <span>${currentProject?.targetSaleAmount.toFixed(2)}</span>
                                    </div>
                                 </div>

                                 {calculatedRetention > 0 && (
                                    <div className="p-3 bg-red-50/70 dark:bg-red-950/20 text-red-700 dark:text-red-300 rounded-lg border border-red-200/50 dark:border-red-900/30 text-[10px] space-y-1 animate-in zoom-in-95 duration-300">
                                      <p className="font-bold flex items-center gap-1.5 uppercase tracking-wide text-red-800 dark:text-red-200">
                                        <span className="h-1.5 w-1.5 rounded-full bg-red-500 animate-pulse shrink-0"></span>
                                        Retención del 1% IVA Aplicada
                                      </p>
                                      <p className="leading-relaxed">
                                        Identificada según normativa de Hacienda (Art. 162 C.T.). El cliente <strong>{currentProject?.customerName}</strong> es <strong>Gran Contribuyente</strong> en un Crédito Fiscal superior a $100.00.
                                      </p>
                                    </div>
                                  )}

                                  {isGC && isCCF && subtotal >= 100 && parsedRetention === 0 && (
                                    <div className="p-3 bg-amber-50/70 dark:bg-amber-950/20 text-amber-700 dark:text-amber-300 rounded-lg border border-amber-200/50 dark:border-amber-900/30 text-[10px] space-y-1 animate-in zoom-in-95 duration-300">
                                      <p className="font-bold flex items-center gap-1.5 uppercase tracking-wide text-amber-800 dark:text-amber-200">
                                        ⚠️ Advertencia de Cumplimiento
                                      </p>
                                      <p className="leading-relaxed">
                                        La operación califica para <strong>Retención del 1% de IVA</strong> (Gran Contribuyente y CCF &gt;= $100.00), pero el archivo subido no la reportaba en <code>ivaRete1</code>. Hemos autocalculado <strong>${(subtotal * 0.01).toFixed(2)}</strong> para conciliar.
                                      </p>
                                    </div>
                                  )}

                                  {!isGC && parsedRetention > 0 && (
                                    <div className="p-3 bg-blue-50/70 dark:bg-blue-950/20 text-blue-700 dark:text-blue-300 rounded-lg border border-blue-200/50 dark:border-blue-900/30 text-[10px] space-y-1 animate-in zoom-in-95 duration-300">
                                      <p className="font-bold flex items-center gap-1.5 uppercase tracking-wide text-blue-800 dark:text-blue-200">
                                        ℹ️ Ajuste de Cliente
                                      </p>
                                      <p className="leading-relaxed">
                                        La factura de venta contiene <strong>Retención del 1% de IVA</strong> en origen. Hemos aplicado el valor del DTE, aunque el cliente no figuraba como Gran Contribuyente en nuestro catálogo.
                                      </p>
                                    </div>
                                  )}

                                  {(() => {
                                    // Comparación previa de los ítems de esta factura de venta vs. lo ya comprado y entregado
                                    const saleCheck = (mappedData.items || []).map((it, idx) => {
                                      const ep = getMatchingExpectedProduct(it, currentProject?.expectedProducts || [])
                                      const row = ep
                                        ? currentProjectAnalytics.productRows.find(
                                            (r) => r.ep.code === ep.code || r.ep.description === ep.description
                                          )
                                        : null
                                      const billedNow = Number(it.quantity) || 0
                                      const totalBilledAfter = (row?.saleQty || 0) + billedNow
                                      const boughtNow = row?.costQty || 0
                                      const deliveredNow = row?.deliveredQty || 0
                                      const pendingBuy = Math.max(0, totalBilledAfter - boughtNow)
                                      const pendingDel = Math.max(0, totalBilledAfter - deliveredNow)
                                      return {
                                        idx,
                                        code: ep?.code || it.code || `Ítem ${idx + 1}`,
                                        desc: it.description || ep?.description || 'Producto',
                                        billedNow,
                                        pendingBuy,
                                        pendingDel,
                                        verified: pendingBuy === 0 && pendingDel === 0,
                                      }
                                    })
                                    const pendingSupplyList = saleCheck.filter((x) => !x.verified)
                                    const verifiedList = saleCheck.filter((x) => x.verified)

                                    return (
                                      <>
                                        {saleCheck.length > 0 && (
                                          <div
                                            className={cn(
                                              "p-3 rounded-lg border text-[11px] space-y-2",
                                              pendingSupplyList.length > 0
                                                ? "bg-amber-500/10 border-amber-500/40"
                                                : "bg-emerald-500/10 border-emerald-500/40"
                                            )}
                                          >
                                            <div className="flex items-center justify-between gap-2 font-bold">
                                              <span className={pendingSupplyList.length > 0 ? "text-amber-700 dark:text-amber-300" : "text-emerald-700 dark:text-emerald-300"}>
                                                {pendingSupplyList.length > 0
                                                  ? `⚠️ Facturación con Compras / Entregas Pendientes (${pendingSupplyList.length} de ${saleCheck.length})`
                                                  : `✓ Todos los ítems facturados ya están Comprados y Entregados (${verifiedList.length})`}
                                              </span>
                                              <Badge variant="outline" className="text-[9px] font-mono">
                                                ✓ {verifiedList.length} Verificados
                                              </Badge>
                                            </div>
                                            {pendingSupplyList.length > 0 && (
                                              <div className="space-y-1 max-h-[120px] overflow-y-auto pr-1">
                                                <p className="text-[10px] text-muted-foreground">
                                                  Puedes ingresar esta factura normalmente sin cerrar el proyecto: estos productos quedarán marcados para dar seguimiento a lo pendiente de comprar/entregar, y los demás como <strong>✓ Verificados</strong>:
                                                </p>
                                                {pendingSupplyList.slice(0, 6).map((p) => (
                                                  <div key={p.idx} className="flex items-center justify-between gap-2 bg-background/70 px-2 py-1 rounded text-[10px] font-mono">
                                                    <span className="truncate font-sans font-medium">
                                                      <strong>[{p.code}]</strong> {p.desc}
                                                    </span>
                                                    <span className="shrink-0 flex items-center gap-1.5">
                                                      {p.pendingBuy > 0 && <span className="text-rose-600 dark:text-rose-400 font-bold">Falta comprar: {p.pendingBuy}</span>}
                                                      {p.pendingDel > 0 && <span className="text-amber-600 dark:text-amber-400 font-bold">Falta enviar: {p.pendingDel}</span>}
                                                    </span>
                                                  </div>
                                                ))}
                                                {pendingSupplyList.length > 6 && (
                                                  <p className="text-[10px] text-muted-foreground italic">
                                                    ...y {pendingSupplyList.length - 6} ítem(s) más.
                                                  </p>
                                                )}
                                              </div>
                                            )}
                                          </div>
                                        )}

                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                          <Button
                                            variant={pendingSupplyList.length > 0 ? "default" : "outline"}
                                            className="w-full font-bold text-xs"
                                            onClick={() => handleSaveInvoice(false)}
                                          >
                                            {pendingSupplyList.length > 0
                                              ? "Guardar Factura (Seguir Comprando / Entregando)"
                                              : "Guardar Factura Parcial"}
                                          </Button>
                                          <Button
                                            variant={pendingSupplyList.length > 0 ? "outline" : "default"}
                                            className="w-full font-bold text-xs"
                                            onClick={() => handleSaveInvoice(true)}
                                          >
                                            Cerrar Proyecto y Guardar
                                          </Button>
                                        </div>
                                      </>
                                    )
                                  })()}
                               </>
                             )
                           })()}
                        </div>
                      ) : <div className="py-20 text-center opacity-40 italic text-xs">Cargue el DTE de venta.</div>}
                   </CardContent>
                </Card>
             </div>
             </div>
           )}
        </TabsContent>
      </Tabs>

      <Dialog open={viewingInvoice !== null} onOpenChange={(open) => { if (!open) setViewingInvoice(null) }}>
        <DialogContent className="sm:max-w-[700px] w-[95vw] max-h-[90vh] overflow-y-auto bg-background text-foreground font-sans p-6 rounded-xl border border-border shadow-2xl dte-visualizer-modal">
          <style dangerouslySetInnerHTML={{__html: `
            @media print {
              /* Collapse the application's screen layout footprint completely during print */
              .no-print-layout {
                display: none !important;
              }
              /* Hide everything else by default as a safety fallback */
              body * {
                visibility: hidden !important;
              }
              /* Explicitly hide any other active dialogs/modals except our DTE modal */
              [role="dialog"]:not(.dte-visualizer-modal) {
                display: none !important;
              }
              /* Hide Radix Portal overlays and sibling elements safely without hiding our DTE positioning wrapper */
              [data-radix-portal] [class*="bg-black"],
              [data-radix-focus-guard], 
              button[aria-label="Close"], 
              .no-print {
                display: none !important;
              }
              /* Show ONLY our specific DTE modal and its content, preserving table/grid/flex displays */
              .dte-visualizer-modal, .dte-visualizer-modal * {
                visibility: visible !important;
              }
              /* Set clean document margins */
              @page {
                size: auto;
                margin: 15mm 10mm 15mm 10mm;
              }
              /* Force html/body to flow naturally without vh boundaries to avoid blank pages */
              html, body {
                height: auto !important;
                min-height: 100% !important;
                margin: 0 !important;
                padding: 0 !important;
                background: white !important;
              }
              /* Reset only our DTE dialog positioning and force white print styles */
              .dte-visualizer-modal {
                position: relative !important;
                left: 0 !important;
                top: 0 !important;
                transform: none !important;
                max-width: 100% !important;
                width: 100% !important;
                height: auto !important;
                max-height: none !important;
                margin: 0 !important;
                padding: 0 !important;
                border: none !important;
                box-shadow: none !important;
                background: white !important;
                color: black !important;
                display: block !important;
                overflow: visible !important;
              }
              #dte-print-area {
                position: relative !important;
                left: 0 !important;
                top: 0 !important;
                width: 100% !important;
                margin: 0 !important;
                padding: 0 !important;
                background: white !important;
                color: black !important;
                overflow: visible !important;
              }
              /* Force all nested text and backgrounds to be optimized for white paper */
              #dte-print-area * {
                background: transparent !important;
                color: black !important;
                border-color: #e2e8f0 !important;
              }
            }
          `}} />
          
          <div id="dte-print-area">
            <DialogHeader className="border-b border-border pb-4">
              <div className="flex justify-between items-start">
                <div>
                  <DialogTitle className="text-xl font-bold uppercase tracking-wider text-primary">Representación Gráfica DTE</DialogTitle>
                  <p className="text-xs text-muted-foreground">Documento Tributario Electrónico - El Salvador</p>
                </div>
                <div className="text-right">
                  <Badge className={cn("text-xs border-none font-bold px-2.5 py-1 text-white", viewingInvoice?.type === 'purchase' ? "bg-blue-600" : "bg-green-600")}>
                    {viewingInvoice?.type === 'purchase' ? 'COMPRA (INGRESO)' : 'VENTA (EMITIDO)'}
                  </Badge>
                </div>
              </div>
            </DialogHeader>

            {viewingInvoice && (
              <div className="space-y-6 pt-4 text-xs">
                {/* Emisor y DTE Header */}
                <div className="grid grid-cols-2 gap-4 border border-border p-4 rounded-lg bg-muted/30">
                  <div>
                    <h3 className="font-bold text-sm text-foreground">Pinturas Tecnicolor</h3>
                    <p className="text-muted-foreground text-[10px]">San Salvador, El Salvador</p>
                    <p className="text-[10px] text-muted-foreground/80 mt-1">Giro: Venta de pinturas y acabados</p>
                  </div>
                  <div className="border-l border-border pl-4 flex flex-col justify-between">
                    <div>
                      <span className="font-bold uppercase text-[9px] text-muted-foreground block">Tipo Documento</span>
                      <span className="font-bold text-foreground text-[11px] sm:text-xs">
                        {viewingInvoice.documentType === '05' ? 'Nota de Crédito (NC)' : viewingInvoice.documentType === '03' ? 'Comprobante de Crédito Fiscal (CCF)' : viewingInvoice.documentType === '01' ? 'Factura de Consumidor Final (FAC)' : 'Documento DTE'}
                      </span>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <div>
                        <span className="font-bold uppercase text-[9px] text-muted-foreground block">No. Documento</span>
                        <span className="font-mono text-foreground/90 font-bold">{viewingInvoice.invoiceNumber}</span>
                      </div>
                      {viewingInvoice.numeroControl && (
                        <div>
                          <span className="font-bold uppercase text-[9px] text-muted-foreground block">No. Control</span>
                          <span className="font-mono text-foreground/90 font-bold">{viewingInvoice.numeroControl}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Detalles de la Transacción */}
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <span className="font-bold uppercase text-[9px] text-muted-foreground block">Entidad Asociada</span>
                    <span className="font-bold text-sm text-foreground">{viewingInvoice.entityName}</span>
                    <span className="text-[10px] text-muted-foreground block">ID: {viewingInvoice.entityId}</span>
                  </div>
                  <div>
                    <span className="font-bold uppercase text-[9px] text-muted-foreground block">Fecha de Emisión</span>
                    <span className="font-semibold text-foreground/90">{new Date(viewingInvoice.issueDate).toLocaleString()}</span>
                  </div>
                </div>

                {/* Tabla de Items */}
                <div className="border border-border rounded-lg overflow-hidden">
                  <table className="w-full text-[11px]">
                    <thead className="bg-muted border-b border-border">
                      <tr>
                        <th className="p-2 text-left font-bold text-muted-foreground">Cant.</th>
                        <th className="p-2 text-left font-bold text-muted-foreground">Código</th>
                        <th className="p-2 text-left font-bold text-muted-foreground">Descripción</th>
                        <th className="p-2 text-right font-bold text-muted-foreground">Precio Unit.</th>
                        <th className="p-2 text-right font-bold text-muted-foreground">Subtotal</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border bg-card">
                      {viewingInvoice.items && viewingInvoice.items.map((item: any, idx: number) => (
                        <tr key={idx} className="hover:bg-muted/30">
                          <td className="p-2 text-foreground/80">{item.quantity}</td>
                          <td className="p-2 font-mono text-[10px] text-muted-foreground">{item.code || 'S/C'}</td>
                          <td className="p-2 font-medium text-foreground">{item.description}</td>
                          <td className="p-2 text-right text-foreground/80">${item.unitPrice.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                          <td className="p-2 text-right font-bold text-foreground">${item.lineTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Totales */}
                <div className="flex justify-end">
                  <div className="w-[250px] space-y-1.5 border border-border p-3 rounded-lg bg-muted/30 text-[11px]">
                    <div className="flex justify-between text-muted-foreground">
                      <span>{viewingInvoice.documentType === '01' ? 'Subtotal (IVA inc.):' : 'Subtotal:'}</span>
                      <span className="text-foreground">${viewingInvoice.subtotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </div>
                    <div className="flex justify-between text-muted-foreground">
                      <span>{viewingInvoice.documentType === '01' ? 'IVA (13% incluido):' : 'IVA (13%):'}</span>
                      <span className="text-foreground">${viewingInvoice.taxAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </div>
                    {viewingInvoice.retentionAmount && viewingInvoice.retentionAmount > 0 && (
                      <div className="flex justify-between text-muted-foreground">
                        <span>Retención (1%):</span>
                        <span className="text-red-500 text-right">-${viewingInvoice.retentionAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                      </div>
                    )}
                    {viewingInvoice.perceptionAmount && viewingInvoice.perceptionAmount > 0 && (
                      <div className="flex justify-between text-muted-foreground">
                        <span>Percepción (1%):</span>
                        <span className="text-green-600 text-right">+${viewingInvoice.perceptionAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-sm font-black text-foreground border-t border-border pt-1.5">
                      <span>TOTAL A PAGAR:</span>
                      <span>${viewingInvoice.totalAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
          
          <DialogFooter className="mt-4 border-t border-border pt-4 no-print">
            <Button variant="outline" size="sm" onClick={() => window.print()} className="gap-2">
              <Download className="h-3.5 w-3.5" /> Imprimir / PDF
            </Button>
            <Button size="sm" className="bg-primary hover:bg-primary/90" onClick={() => setViewingInvoice(null)}>
              Cerrar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={editingTransaction !== null} onOpenChange={(open) => { if (!open) { setEditingTransaction(null); setBoxMultiplierInputs({}); } }}>
        <DialogContent className="sm:max-w-[980px] w-[96vw] max-h-[88vh] flex flex-col p-6 overflow-hidden">
          <DialogHeader className="pb-3 border-b shrink-0">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <DialogTitle className="text-xl font-bold font-headline">
                  Editar Manualmente DTE ({editingTransaction?.invoiceNumber || 'Factura / Remisión'})
                </DialogTitle>
                <CardDescription className="text-xs">
                  Proveedor / Entidad: <strong>{editingTransaction?.entityName}</strong> • Convierte cajas a unidades, reasigna renglones OC o elimina ítems que no van.
                </CardDescription>
              </div>
              <label className="flex items-center gap-2 text-xs bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-1.5 cursor-pointer select-none shrink-0">
                <input
                  type="checkbox"
                  checked={keepLineTotalOnQtyEdit}
                  onChange={(e) => setKeepLineTotalOnQtyEdit(e.target.checked)}
                  className="h-3.5 w-3.5 accent-amber-600 rounded"
                />
                <span className="font-semibold text-foreground">
                  Mantener Subtotal fijo al cambiar Cantidad (recalcula P.U.)
                </span>
              </label>
            </div>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto space-y-4 py-3">
            {editingTransaction && (() => {
              const txProject = projects.find(p => p.id === editingTransaction.projectId) || currentProject;
              const ocOptions = txProject?.expectedProducts || [];
              const liveSubtotal = (editingTransaction.items || []).reduce(
                (acc, item) => acc + (Number(item?.lineTotal) || ((Number(item?.quantity) || 0) * (Number(item?.unitPrice) || 0))),
                0
              );
              const isCcfOrNc = editingTransaction.documentType === '03' || editingTransaction.documentType === '05';
              const isFcf = editingTransaction.documentType === '01';
              const ret = Number(editingTransaction.retentionAmount) || 0;
              const perc = Number(editingTransaction.perceptionAmount) || 0;
              const liveCalc = computeElSalvadorDteTotals(editingTransaction.documentType, liveSubtotal, ret, perc);
              const liveTax = liveCalc.taxAmount;
              const liveTotal = liveCalc.totalAmount;

              return (
                <>
                  <div className="border border-border rounded-lg overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-muted border-b border-border text-[11px]">
                        <tr>
                          <th className="p-2 text-center font-bold text-muted-foreground w-[44px]">Quitar</th>
                          <th className="p-2 text-left font-bold text-muted-foreground w-[90px]">Cant.</th>
                          <th className="p-2 text-left font-bold text-amber-600 dark:text-amber-400 w-[135px]" title="Escribe cuántas unidades trae cada caja y presiona × para convertir sin cambiar el total">
                            📦 Cajas → Unid.
                          </th>
                          <th className="p-2 text-left font-bold text-muted-foreground min-w-[180px]">Descripción en Factura</th>
                          <th className="p-2 text-left font-bold text-muted-foreground min-w-[200px]">Unificar en Renglón OC</th>
                          <th className="p-2 text-right font-bold text-muted-foreground w-[95px]">P. Unit.</th>
                          <th className="p-2 text-right font-bold text-muted-foreground w-[105px]">Subtotal ($)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border bg-card">
                        {(editingTransaction.items || []).map((item, idx) => {
                          const currentLineTotal = Number(item?.lineTotal ?? ((item?.quantity || 0) * (item?.unitPrice || 0)));
                          const multVal = boxMultiplierInputs[idx] ?? '';
                          return (
                            <tr key={idx} className="hover:bg-muted/30 transition-colors">
                              <td className="p-2 text-center">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="icon"
                                  className="h-7 w-7 bg-rose-600/15 border-rose-500/50 text-rose-500 hover:bg-rose-600 hover:text-white"
                                  onClick={() => {
                                    const newItems = (editingTransaction.items || []).filter((_, i) => i !== idx);
                                    setEditingTransaction({ ...editingTransaction, items: newItems });
                                  }}
                                  title="Quitar esta línea de la factura"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              </td>
                              <td className="p-2">
                                <Input
                                  type="number"
                                  step="any"
                                  className="h-8 w-20 text-xs font-bold"
                                  value={item?.quantity ?? 0}
                                  onChange={(e) => {
                                    const newQty = Number(e.target.value);
                                    const newItems = [...(editingTransaction.items || [])];
                                    if (keepLineTotalOnQtyEdit && newQty > 0 && currentLineTotal > 0) {
                                      const recalcUnitPrice = Number((currentLineTotal / newQty).toFixed(4));
                                      newItems[idx] = { ...item, quantity: newQty, unitPrice: recalcUnitPrice, lineTotal: currentLineTotal };
                                    } else {
                                      newItems[idx] = { ...item, quantity: newQty, lineTotal: Number((newQty * (item?.unitPrice || 0)).toFixed(2)) };
                                    }
                                    setEditingTransaction({ ...editingTransaction, items: newItems });
                                  }}
                                />
                              </td>
                              <td className="p-2">
                                <div className="flex items-center gap-1">
                                  <Input
                                    type="number"
                                    placeholder="u/caja"
                                    value={multVal}
                                    onChange={(e) => setBoxMultiplierInputs(prev => ({ ...prev, [idx]: e.target.value }))}
                                    className="h-8 w-16 text-[11px] px-1.5 border-amber-500/40"
                                  />
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={!Number(multVal) || Number(multVal) <= 0}
                                    onClick={() => {
                                      const factor = Number(multVal);
                                      if (!factor || factor <= 0) return;
                                      const origQty = Number(item?.quantity) || 1;
                                      const newQty = Number((origQty * factor).toFixed(4));
                                      const fixedTotal = currentLineTotal;
                                      const newUnitPrice = newQty > 0 ? Number((fixedTotal / newQty).toFixed(4)) : Number(item?.unitPrice || 0);
                                      const baseDesc = (item?.description || '').replace(/\s*\[Corregido:.*?\]$/i, '');
                                      const newDesc = `${baseDesc} [Corregido: ${origQty} cajas x ${factor} u = ${newQty} u]`;
                                      const newItems = [...(editingTransaction.items || [])];
                                      newItems[idx] = {
                                        ...item,
                                        quantity: newQty,
                                        unitPrice: newUnitPrice,
                                        lineTotal: fixedTotal,
                                        description: newDesc,
                                      };
                                      setEditingTransaction({ ...editingTransaction, items: newItems });
                                      setBoxMultiplierInputs(prev => ({ ...prev, [idx]: '' }));
                                    }}
                                    className="h-8 px-2 text-[11px] font-bold border-amber-500/50 text-amber-600 hover:bg-amber-500 hover:text-white"
                                    title="Multiplicar cantidad por unidades/caja manteniendo el subtotal intacto"
                                  >
                                    ×U
                                  </Button>
                                </div>
                              </td>
                              <td className="p-2">
                                <Input
                                  className="h-8 text-xs"
                                  value={item?.description || ''}
                                  onChange={(e) => {
                                    const newItems = [...(editingTransaction.items || [])];
                                    newItems[idx] = { ...item, description: e.target.value };
                                    setEditingTransaction({ ...editingTransaction, items: newItems });
                                  }}
                                />
                              </td>
                              <td className="p-2">
                                <select
                                  value={item?.matchedProductCode || getMatchingExpectedProduct(item, ocOptions)?.code || '__UNMATCHED__'}
                                  onChange={(e) => {
                                    const newItems = [...(editingTransaction.items || [])];
                                    newItems[idx] = { ...item, matchedProductCode: e.target.value };
                                    setEditingTransaction({ ...editingTransaction, items: newItems });
                                  }}
                                  className="w-full h-8 text-[11px] rounded border bg-background px-2 text-foreground"
                                >
                                  <option value="__UNMATCHED__">📦 Sin vincular (Excedente)</option>
                                  {ocOptions.map((ep) => (
                                    <option key={ep.code} value={ep.code}>
                                      {ep.parentCode
                                        ? `  ↳ [Insumo: ${ep.code}] ${ep.description.slice(0, 34)}`
                                        : `🌟 [Oficial: ${ep.code}] ${ep.description.slice(0, 34)} (OC: ${ep.quantity})`}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="p-2">
                                <Input
                                  type="number"
                                  step="any"
                                  className="h-8 w-24 text-xs text-right"
                                  value={item?.unitPrice ?? 0}
                                  onChange={(e) => {
                                    const newPrice = Number(e.target.value);
                                    const newItems = [...(editingTransaction.items || [])];
                                    newItems[idx] = { ...item, unitPrice: newPrice, lineTotal: Number(((item?.quantity || 0) * newPrice).toFixed(2)) };
                                    setEditingTransaction({ ...editingTransaction, items: newItems });
                                  }}
                                />
                              </td>
                              <td className="p-2">
                                <Input
                                  type="number"
                                  step="any"
                                  className="h-8 w-24 text-xs text-right font-bold"
                                  value={Number(currentLineTotal.toFixed(2))}
                                  onChange={(e) => {
                                    const newTotal = Number(e.target.value);
                                    const qty = Number(item?.quantity) || 1;
                                    const newItems = [...(editingTransaction.items || [])];
                                    newItems[idx] = {
                                      ...item,
                                      lineTotal: newTotal,
                                      unitPrice: qty > 0 ? Number((newTotal / qty).toFixed(4)) : Number(item?.unitPrice || 0),
                                    };
                                    setEditingTransaction({ ...editingTransaction, items: newItems });
                                  }}
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="gap-1.5 text-xs"
                      onClick={() => {
                        const defaultCode = ocOptions[0]?.code || '';
                        const newItems = [
                          ...(editingTransaction.items || []),
                          {
                            code: 'S/C',
                            description: 'Nuevo ítem',
                            quantity: 1,
                            unitPrice: 0,
                            lineTotal: 0,
                            ...(defaultCode ? { matchedProductCode: defaultCode } : {}),
                          },
                        ];
                        setEditingTransaction({ ...editingTransaction, items: newItems });
                      }}
                    >
                      <Plus className="h-3.5 w-3.5" /> Añadir Línea a esta Factura
                    </Button>

                    <div className="w-full sm:w-[270px] space-y-1.5 border border-border p-3 rounded-lg bg-muted/30 text-[11px]">
                      <div className="flex justify-between text-muted-foreground">
                        <span>{isFcf ? 'Subtotal (IVA inc.):' : 'Subtotal:'}</span>
                        <span className="text-foreground font-mono">
                          ${liveSubtotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      </div>
                      {(isCcfOrNc || isFcf) && (
                        <div className="flex justify-between text-muted-foreground">
                          <span>{isFcf ? 'IVA (13% incluido):' : 'IVA (13%):'}</span>
                          <span className="text-foreground font-mono">
                            ${liveTax.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                        </div>
                      )}
                      <div className="flex justify-between text-sm font-black text-foreground border-t border-border pt-1.5 mt-1.5">
                        <span>TOTAL FACTURA:</span>
                        <span className="font-mono">
                          ${liveTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      </div>
                    </div>
                  </div>
                </>
              );
            })()}
          </div>

          <DialogFooter className="mt-2 border-t border-border pt-3 flex justify-between gap-2 shrink-0">
            <Button variant="outline" size="sm" onClick={() => { setEditingTransaction(null); setBoxMultiplierInputs({}); }}>
              Cancelar
            </Button>
            <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold gap-1.5" onClick={handleEditTransactionSave}>
              <CheckCircle2 className="h-4 w-4" /> Guardar Cambios en Base de Datos
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal: Detalle de Entregas e Historial por Producto + Vinculador Manual de Facturas/Ítems */}
      <Dialog
        open={!!viewingProductDetail}
        onOpenChange={(open) => {
          if (!open) {
            setViewingProductDetail(null)
            setIsLinkingInvoicePanelOpen(false)
            setLinkInvoiceTxId('')
            setLinkInvoiceSearch('')
            setLinkItemFilter('')
          }
        }}
      >
        <DialogContent className="sm:max-w-[920px] w-[96vw] max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pr-6">
              <div>
                <DialogTitle className="flex items-center gap-2 text-lg font-bold">
                  <Eye className="h-5 w-5 text-primary" />
                  Desglose y Vinculación de Facturas del Renglón
                </DialogTitle>
                <CardDescription className="text-xs mt-0.5">
                  {viewingProductDetail?.code ? `[${viewingProductDetail.code}] ` : ''}{viewingProductDetail?.description}
                </CardDescription>
              </div>
              <Button
                type="button"
                size="sm"
                variant={isLinkingInvoicePanelOpen ? "secondary" : "default"}
                className="h-8 text-xs font-bold gap-1.5 shrink-0"
                onClick={() => setIsLinkingInvoicePanelOpen(!isLinkingInvoicePanelOpen)}
              >
                <Link2 className="h-3.5 w-3.5" />
                {isLinkingInvoicePanelOpen ? 'Ocultar Selector de Facturas' : '+ Seleccionar Factura / Ítem'}
              </Button>
            </div>
          </DialogHeader>

          {viewingProductDetail && currentProject && (
            <div className="space-y-4 text-xs">
              {/* Panel Manual: Seleccionar cualquier factura del proyecto (aunque no esté vinculada) y elegir sus ítems */}
              {isLinkingInvoicePanelOpen && (() => {
                const allPurchaseTxs = projectTransactions.filter(t => t.type === 'purchase');
                const txQuery = stripAccents(linkInvoiceSearch);
                const filteredTxs = allPurchaseTxs.filter(tx => {
                  if (!txQuery) return true;
                  return (
                    stripAccents(tx.entityName || '').includes(txQuery) ||
                    stripAccents(tx.invoiceNumber || '').includes(txQuery) ||
                    (tx.items || []).some(it => stripAccents(it.description || '').includes(txQuery))
                  );
                });
                const selectedTx = allPurchaseTxs.find(t => t.id === linkInvoiceTxId);
                const selectedTxTaxMult = getTxItemTaxMultiplier(selectedTx);
                const itemQuery = stripAccents(linkItemFilter);
                const selectedTxFilteredItems = selectedTx
                  ? (selectedTx.items || [])
                      .map((it, idx) => ({ it, idx }))
                      .filter(({ it }) => {
                        if (!itemQuery) return true;
                        return (
                          stripAccents(it.description || '').includes(itemQuery) ||
                          stripAccents(it.code || '').includes(itemQuery)
                        );
                      })
                  : [];

                return (
                  <div className="p-3.5 rounded-xl border-2 border-blue-500/40 bg-blue-500/5 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                      <span className="font-bold text-xs text-blue-600 dark:text-blue-400 flex items-center gap-1.5">
                        <Link2 className="h-4 w-4" />
                        Vincular Factura e Ítem manualmente al Renglón [{viewingProductDetail.code}]
                      </span>
                      <span className="text-[10px] text-muted-foreground">
                        {allPurchaseTxs.length} factura(s) de compra disponibles en el proyecto
                      </span>
                    </div>

                    {/* Paso 1: Elegir factura (aunque aún no esté vinculada a este producto) */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <Input
                        placeholder="Filtrar factura por proveedor, N° o producto..."
                        value={linkInvoiceSearch}
                        onChange={(e) => setLinkInvoiceSearch(e.target.value)}
                        className="h-8 text-xs bg-background"
                      />
                      <select
                        value={linkInvoiceTxId}
                        onChange={(e) => {
                          setLinkInvoiceTxId(e.target.value);
                          setLinkItemFilter('');
                        }}
                        className="sm:col-span-2 h-8 text-xs rounded-md border bg-background px-2 text-foreground font-medium"
                      >
                        <option value="">-- 1. Selecciona la Factura de Compra del proyecto --</option>
                        {filteredTxs.map(tx => (
                          <option key={tx.id} value={tx.id}>
                            {tx.entityName} | {tx.invoiceNumber} ({new Date(tx.issueDate).toLocaleDateString()}) — {(tx.items || []).length} ítem(s) • ${Number(tx.totalAmount || 0).toFixed(2)}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Paso 2: Mostrar TODOS los ítems de la factura elegida para seleccionar cuál(es) vincular */}
                    {selectedTx && (
                      <div className="space-y-2 pt-1">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <Input
                            placeholder="2. Filtrar ítem dentro de esta factura (ej. bota, talla, tornillo)..."
                            value={linkItemFilter}
                            onChange={(e) => setLinkItemFilter(e.target.value)}
                            className="h-7 text-[11px] bg-background sm:max-w-xs"
                          />
                          {selectedTxFilteredItems.length > 1 && (
                            <Button
                              type="button"
                              size="sm"
                              className="h-7 text-[10px] font-bold bg-blue-600 hover:bg-blue-700 text-white gap-1 shrink-0"
                              onClick={() =>
                                handleLinkInvoiceItemsToOc(
                                  selectedTx,
                                  selectedTxFilteredItems.map(x => x.idx),
                                  viewingProductDetail.code
                                )
                              }
                            >
                              <Link2 className="h-3 w-3" />
                              Vincular todos los visibles ({selectedTxFilteredItems.length}) a [{viewingProductDetail.code}]
                            </Button>
                          )}
                        </div>

                        <div className="border rounded-lg bg-card max-h-[230px] overflow-y-auto divide-y">
                          {selectedTxFilteredItems.length === 0 ? (
                            <div className="p-4 text-center text-muted-foreground italic text-[11px]">
                              No hay ítems que coincidan con ese filtro en esta factura.
                            </div>
                          ) : (
                            selectedTxFilteredItems.map(({ it, idx }) => {
                              const currentMatched = getMatchingExpectedProduct(it, currentProject.expectedProducts);
                              const isAlreadyHere =
                                currentMatched &&
                                (currentMatched.code === viewingProductDetail.code ||
                                  currentMatched.description === viewingProductDetail.description);
                              const netTotal = Number(it.lineTotal ?? ((it.quantity || 0) * (it.unitPrice || 0)));
                              const realTotal = netTotal * selectedTxTaxMult;

                              return (
                                <div
                                  key={idx}
                                  className={cn(
                                    "p-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px]",
                                    isAlreadyHere && "bg-emerald-500/10"
                                  )}
                                >
                                  <div className="min-w-0 flex-1 space-y-0.5">
                                    <div className="font-semibold text-foreground truncate" title={it.description}>
                                      {it.description}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground font-mono">
                                      <span>Cant: <strong className="text-foreground">{it.quantity}</strong></span>
                                      <span>Total: <strong className="text-foreground">${realTotal.toFixed(2)}</strong>{selectedTxTaxMult > 1.001 ? ' (IVA inc.)' : ''}</span>
                                      {isAlreadyHere ? (
                                        <Badge className="bg-emerald-600 text-white text-[9px] py-0 px-1.5">
                                          ✓ Ya vinculado aquí
                                        </Badge>
                                      ) : it.matchedProductCode === '__UNMATCHED__' || !currentMatched ? (
                                        <Badge variant="outline" className="text-[9px] py-0 px-1.5 text-amber-600 border-amber-500/40">
                                          Sin vincular
                                        </Badge>
                                      ) : (
                                        <Badge variant="outline" className="text-[9px] py-0 px-1.5">
                                          Actual: Renglón [{currentMatched.code}]
                                        </Badge>
                                      )}
                                    </div>
                                  </div>
                                  <div className="shrink-0">
                                    {isAlreadyHere ? (
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        className="h-7 px-2.5 text-[10px] font-bold border-rose-500/50 text-rose-500 hover:bg-rose-600 hover:text-white"
                                        onClick={() => handleLinkInvoiceItemsToOc(selectedTx, [idx], '__UNMATCHED__')}
                                      >
                                        Quitar de aquí
                                      </Button>
                                    ) : (
                                      <Button
                                        type="button"
                                        size="sm"
                                        className="h-7 px-2.5 text-[10px] font-bold bg-blue-600 hover:bg-blue-700 text-white gap-1"
                                        onClick={() => handleLinkInvoiceItemsToOc(selectedTx, [idx], viewingProductDetail.code)}
                                      >
                                        <Link2 className="h-3 w-3" /> Vincular a [{viewingProductDetail.code}]
                                      </Button>
                                    )}
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
              {(() => {
                const projectTxs = transactions.filter(t => t.projectId === currentProject.id && !t.isVoided);
                const matchingEvents = projectTxs.flatMap(tx => {
                  const taxMult = getTxItemTaxMultiplier(tx);
                  return (tx.items || [])
                    .map((item, itemIndex) => ({ item, itemIndex }))
                    .filter(({ item }) => {
                      if (!item) return false;
                      const match = getMatchingExpectedProduct(item, currentProject.expectedProducts);
                      return match && (match.code === viewingProductDetail.code || match.description === viewingProductDetail.description);
                    })
                    .map(({ item, itemIndex }) => {
                      const netLineTotal = item.lineTotal !== undefined && item.lineTotal !== null
                        ? Number(item.lineTotal)
                        : (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0);
                      const qty = Number(item.quantity) || 0;
                      const effectiveNetUnit = qty !== 0 ? netLineTotal / qty : (Number(item.unitPrice) || 0);
                      return {
                        tx,
                        txId: tx.id,
                        itemIndex,
                        date: tx.issueDate,
                        docNum: tx.invoiceNumber || 'S/N',
                        entityName: tx.entityName || '',
                        itemCode: item.code || '',
                        itemDescription: item.description || '',
                        docType: tx.documentType,
                        type: tx.type,
                        quantity: qty,
                        taxMult,
                        netUnitPrice: effectiveNetUnit,
                        netLineTotal,
                        unitPrice: effectiveNetUnit * taxMult,
                        lineTotal: netLineTotal * taxMult,
                      };
                    });
                });

                const purchaseEvents = matchingEvents.filter(e => e.type === 'purchase');
                const totalBoughtQty = purchaseEvents.reduce((acc, e) => acc + e.quantity, 0);
                const totalBoughtCost = purchaseEvents.reduce((acc, e) => acc + e.lineTotal, 0);
                const avgBoughtUnit = totalBoughtQty > 0 ? totalBoughtCost / totalBoughtQty : 0;
                const totalRemittedQty = matchingEvents.filter(e => e.type === 'remission').reduce((acc, e) => acc + e.quantity, 0);
                const totalSaleQty = matchingEvents.filter(e => e.type === 'sale').reduce((acc, e) => acc + e.quantity, 0);

                return (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-muted/40 p-3 rounded-lg border text-center">
                      <div>
                        <span className="text-[10px] text-muted-foreground uppercase font-bold block">Cotizado (OC)</span>
                        <span className="text-sm font-bold text-foreground">{viewingProductDetail.expectedQty} u.</span>
                        {viewingProductDetail.expectedPrice > 0 && (
                          <span className="text-[10px] text-muted-foreground block font-mono">
                            OC: ${viewingProductDetail.expectedPrice.toFixed(2)} c/u
                          </span>
                        )}
                      </div>
                      <div className="border-l border-border/60">
                        <span className="text-[10px] text-muted-foreground uppercase font-bold block">Comprado (Real)</span>
                        <span className="text-sm font-bold text-rose-500 font-mono">{totalBoughtQty} u.</span>
                        {totalBoughtQty > 0 && (
                          <span className="text-[10px] text-emerald-600 dark:text-emerald-400 block font-mono font-bold">
                            Prom: ${avgBoughtUnit.toFixed(avgBoughtUnit < 0.1 ? 4 : 2)} c/u (${totalBoughtCost.toFixed(2)})
                          </span>
                        )}
                      </div>
                      <div className="border-l border-border/60">
                        <span className="text-[10px] text-muted-foreground uppercase font-bold block">Remitido (Físico)</span>
                        <span className="text-sm font-bold text-blue-600">{totalRemittedQty} u.</span>
                      </div>
                      <div className="border-l border-border/60">
                        <span className="text-[10px] text-muted-foreground uppercase font-bold block">Facturado (Fiscal)</span>
                        <span className="text-sm font-bold text-green-600">{totalSaleQty} u.</span>
                      </div>
                    </div>

                    <div className="border rounded-lg overflow-hidden">
                      <Table>
                        <TableHeader className="bg-muted/60">
                          <TableRow>
                            <TableHead>Fecha</TableHead>
                            <TableHead>Factura / Doc</TableHead>
                            <TableHead>Descripción en Factura / Proveedor</TableHead>
                            <TableHead className="text-center">Tipo</TableHead>
                            <TableHead className="text-right">Cant.</TableHead>
                            <TableHead className="text-right">P. Unit</TableHead>
                            <TableHead className="text-right font-bold">Total ($)</TableHead>
                            <TableHead className="text-center">Manual</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {matchingEvents.length === 0 ? (
                            <TableRow>
                              <TableCell colSpan={8} className="h-24 text-center text-muted-foreground italic">
                                No hay productos de facturas ni movimientos unificados en este renglón aún.
                              </TableCell>
                            </TableRow>
                          ) : (
                            matchingEvents.map((evt, idx) => {
                              const rowKey = `${evt.txId}:${evt.itemIndex}`;
                              const customVal = detailConvertInputs[rowKey] ?? '';
                              const splitVal = detailSplitInputs[rowKey] ?? '';
                              const hasIvaAdded = evt.taxMult > 1.001;
                              const otherBoughtQty = totalBoughtQty - (evt.type === 'purchase' ? evt.quantity : 0);
                              const suggestedKeepForOc = Math.max(0, viewingProductDetail.expectedQty - otherBoughtQty);
                              const hasExcessOverOc = evt.type === 'purchase' && evt.quantity > 1 && totalBoughtQty > viewingProductDetail.expectedQty;

                              return (
                                <React.Fragment key={rowKey || idx}>
                                  <TableRow>
                                    <TableCell className="text-muted-foreground whitespace-nowrap">{new Date(evt.date).toLocaleDateString()}</TableCell>
                                    <TableCell className="font-mono font-bold text-foreground text-[10px]">
                                      <div>{evt.docNum}</div>
                                      {evt.entityName && <div className="text-[9px] text-muted-foreground font-sans font-normal truncate max-w-[120px]">{evt.entityName}</div>}
                                    </TableCell>
                                    <TableCell className="text-xs font-medium text-foreground max-w-[230px]">
                                      <div className="truncate" title={evt.itemDescription}>{evt.itemDescription}</div>
                                      {evt.itemCode && <div className="text-[9px] font-mono text-muted-foreground">Cód: {evt.itemCode}</div>}
                                    </TableCell>
                                    <TableCell className="text-center">
                                      {evt.type === 'remission' && <Badge className="bg-blue-500 text-[9px]">Remisión</Badge>}
                                      {evt.type === 'sale' && <Badge className="bg-green-600 text-[9px]">{evt.docType === '03' ? 'CCF Venta' : 'FAC Venta'}</Badge>}
                                      {evt.type === 'purchase' && (
                                        <Badge variant="outline" className="text-[9px] border-blue-500/40 text-blue-500">
                                          {evt.docType === '03' ? 'CCF +13% IVA' : evt.docType === '01' ? 'FCF Compra' : evt.docType === 'internal' ? 'Traslado' : 'Compra'}
                                        </Badge>
                                      )}
                                    </TableCell>
                                    <TableCell className="text-right font-bold font-mono text-primary">{evt.quantity}</TableCell>
                                    <TableCell className="text-right text-muted-foreground font-mono">
                                      <div className="font-bold text-foreground">${evt.unitPrice.toFixed(evt.unitPrice < 0.1 ? 4 : 2)}</div>
                                      {hasIvaAdded && (
                                        <div className="text-[9px] text-muted-foreground/70">Neto: ${evt.netUnitPrice.toFixed(evt.netUnitPrice < 0.1 ? 4 : 2)}</div>
                                      )}
                                    </TableCell>
                                    <TableCell className="text-right font-bold text-foreground font-mono">
                                      <div>${evt.lineTotal.toFixed(2)}</div>
                                      {hasIvaAdded && (
                                        <div className="text-[9px] font-normal text-emerald-600 dark:text-emerald-400">Neto ${evt.netLineTotal.toFixed(2)} + IVA</div>
                                      )}
                                    </TableCell>
                                    <TableCell className="text-center">
                                      <div className="flex items-center justify-center gap-1">
                                        <Button
                                          type="button"
                                          variant="outline"
                                          size="sm"
                                          className="h-7 px-2 text-[10px] gap-1 font-bold"
                                          onClick={() => {
                                            setViewingProductDetail(null)
                                            setEditingTransaction(evt.tx)
                                          }}
                                        >
                                          <Pencil className="h-3 w-3" /> Factura
                                        </Button>
                                        {evt.type === 'purchase' && (
                                          <Button
                                            type="button"
                                            variant="outline"
                                            size="icon"
                                            className="h-7 w-7 border-rose-500/40 text-rose-500 hover:bg-rose-600 hover:text-white"
                                            onClick={() => handleLinkInvoiceItemsToOc(evt.tx, [evt.itemIndex], '__UNMATCHED__')}
                                            title="Desvincular este ítem de este renglón"
                                          >
                                            <X className="h-3.5 w-3.5" />
                                          </Button>
                                        )}
                                      </div>
                                    </TableCell>
                                  </TableRow>
                                  {evt.type === 'purchase' && (
                                    <TableRow className="bg-amber-500/5 border-b">
                                      <TableCell colSpan={8} className="py-2 px-3 space-y-2">
                                        {/* Fila 1: Desglosar Set / Caja / Paquete en Unidades (divide el precio unitario manteniendo el total exacto) */}
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                          <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400">
                                            📦 ¿Viene en Set / Paquete? Divide el precio entre unidades (total ${evt.lineTotal.toFixed(2)} exacto):
                                          </span>
                                          <div className="flex flex-wrap items-center gap-1">
                                            {[
                                              { mult: 2, label: '×2' },
                                              { mult: 3, label: '×3' },
                                              { mult: 4, label: '×4' },
                                              { mult: 5, label: '×5' },
                                              { mult: 6, label: '×6' },
                                              { mult: 12, label: '×12' },
                                              { mult: 100, label: '×100' },
                                              { mult: 1000, label: '×1000' },
                                            ].map(btn => (
                                              <Button
                                                key={btn.mult}
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                className="h-6 px-1.5 text-[10px] font-bold font-mono border-amber-500/40 text-amber-600 dark:text-amber-400 hover:bg-amber-500 hover:text-white"
                                                onClick={() => handleQuickConvertPurchaseItem(evt.tx, evt.itemIndex, 'multiply', btn.mult)}
                                                title={`Desglosar set de ${btn.mult} piezas: ${evt.quantity} × ${btn.mult} = ${evt.quantity * btn.mult} u. (P.U. baja a $${(evt.unitPrice / btn.mult).toFixed(2)})`}
                                              >
                                                {btn.label}
                                              </Button>
                                            ))}
                                            <div className="flex items-center gap-1 pl-1.5 border-l border-border">
                                              <Input
                                                type="number"
                                                step="any"
                                                placeholder="Piezas o Unid."
                                                value={customVal}
                                                onChange={(e) => setDetailConvertInputs(prev => ({ ...prev, [rowKey]: e.target.value }))}
                                                className="h-6 w-20 text-[10px] px-1.5 bg-background font-mono"
                                              />
                                              <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                disabled={!Number(customVal) || Number(customVal) <= 0}
                                                className="h-6 px-2 text-[10px] font-bold border-amber-500/50 text-amber-600 dark:text-amber-400 hover:bg-amber-600 hover:text-white"
                                                onClick={() => {
                                                  const n = Number(customVal);
                                                  if (n > 0) {
                                                    handleQuickConvertPurchaseItem(evt.tx, evt.itemIndex, 'multiply', n);
                                                    setDetailConvertInputs(prev => ({ ...prev, [rowKey]: '' }));
                                                  }
                                                }}
                                                title="Multiplicar cantidad por piezas que trae cada set/paquete (divide el precio unitario)"
                                              >
                                                × Set
                                              </Button>
                                              <Button
                                                type="button"
                                                size="sm"
                                                disabled={!Number(customVal) || Number(customVal) <= 0}
                                                className="h-6 px-2 text-[10px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white"
                                                onClick={() => {
                                                  const n = Number(customVal);
                                                  if (n > 0) {
                                                    handleQuickConvertPurchaseItem(evt.tx, evt.itemIndex, 'set', n);
                                                    setDetailConvertInputs(prev => ({ ...prev, [rowKey]: '' }));
                                                  }
                                                }}
                                                title="Fijar esta cantidad total exacta de unidades manteniendo el monto total intacto"
                                              >
                                                = Unid.
                                              </Button>
                                            </div>
                                          </div>
                                        </div>

                                        {/* Fila 2: Separar sobrante si sobran unidades que no van a este renglón */}
                                        {evt.quantity > 1 && (
                                          <div className={cn(
                                            "flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-border/50",
                                            hasExcessOverOc && "bg-blue-500/5 -mx-1 px-2 py-1 rounded"
                                          )}>
                                            <span className="text-[10px] text-muted-foreground">
                                              ✂️ ¿Solo usas parte de estas <strong className="text-foreground">{evt.quantity} u.</strong> en este renglón? Separa el sobrante para no inflar el costo:
                                            </span>
                                            <div className="flex items-center gap-1.5">
                                              {suggestedKeepForOc > 0 && suggestedKeepForOc < evt.quantity && (
                                                <Button
                                                  type="button"
                                                  size="sm"
                                                  variant="outline"
                                                  className="h-6 px-2 text-[10px] font-bold border-blue-500/50 text-blue-600 dark:text-blue-400 hover:bg-blue-600 hover:text-white"
                                                  onClick={() => handleSplitPurchaseItemForOc(evt.tx, evt.itemIndex, suggestedKeepForOc, viewingProductDetail.code)}
                                                  title={`Asignar solo las ${suggestedKeepForOc} u. necesarias para completar la OC ($${(suggestedKeepForOc * evt.unitPrice).toFixed(2)}) y dejar ${evt.quantity - suggestedKeepForOc} u. como sobrante`}
                                                >
                                                  Usar solo {suggestedKeepForOc} u. (${(suggestedKeepForOc * evt.unitPrice).toFixed(2)})
                                                </Button>
                                              )}
                                              <Input
                                                type="number"
                                                step="any"
                                                placeholder="Ej: 50"
                                                value={splitVal}
                                                onChange={(e) => setDetailSplitInputs(prev => ({ ...prev, [rowKey]: e.target.value }))}
                                                className="h-6 w-16 text-[10px] px-1.5 bg-background font-mono"
                                              />
                                              <Button
                                                type="button"
                                                size="sm"
                                                variant="secondary"
                                                disabled={!Number(splitVal) || Number(splitVal) <= 0 || Number(splitVal) >= evt.quantity}
                                                className="h-6 px-2 text-[10px] font-bold"
                                                onClick={() => {
                                                  const n = Number(splitVal);
                                                  if (n > 0 && n < evt.quantity) {
                                                    handleSplitPurchaseItemForOc(evt.tx, evt.itemIndex, n, viewingProductDetail.code);
                                                    setDetailSplitInputs(prev => ({ ...prev, [rowKey]: '' }));
                                                  }
                                                }}
                                                title="Asignar solo esta cantidad a este renglón y separar el resto como sobrante sin alterar la factura"
                                              >
                                                ✂️ Separar
                                              </Button>
                                            </div>
                                          </div>
                                        )}
                                      </TableCell>
                                    </TableRow>
                                  )}
                                </React.Fragment>
                              );
                            })
                          )}
                        </TableBody>
                      </Table>
                    </div>
                  </>
                );
              })()}
            </div>
          )}

          <DialogFooter className="mt-2">
            <Button variant="outline" size="sm" onClick={() => setViewingProductDetail(null)}>
              Cerrar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal: Editar / Añadir Manualmente un Renglón de la OC */}
      <Dialog open={editingOcLine !== null} onOpenChange={(open) => !open && setEditingOcLine(null)}>
        <DialogContent className="sm:max-w-[520px] w-[95vw]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg font-bold">
              <Pencil className="h-4 w-4 text-primary" />
              {editingOcLine?.isNew ? 'Añadir Renglón a la Orden de Compra' : `Editar Renglón [${editingOcLine?.originalCode}]`}
            </DialogTitle>
            <CardDescription className="text-xs">
              Ajusta manualmente el código, descripción, unidad, cantidad contratada o precio unitario del renglón.
            </CardDescription>
          </DialogHeader>

          {editingOcLine && (
            <div className="space-y-3 py-2 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Código / N° Renglón</Label>
                  <Input
                    value={editingOcLine.code}
                    onChange={(e) => setEditingOcLine({ ...editingOcLine, code: e.target.value })}
                    className="h-9 text-xs font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Unidad de Medida</Label>
                  <Input
                    value={editingOcLine.unit}
                    onChange={(e) => setEditingOcLine({ ...editingOcLine, unit: e.target.value })}
                    placeholder="Unidad, Galón, Cubeta..."
                    className="h-9 text-xs"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Descripción Oficial del Renglón</Label>
                <Textarea
                  value={editingOcLine.description}
                  onChange={(e) => setEditingOcLine({ ...editingOcLine, description: e.target.value })}
                  className="text-xs min-h-[80px]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Cantidad Contratada</Label>
                  <Input
                    type="number"
                    step="any"
                    value={editingOcLine.quantity}
                    onChange={(e) => setEditingOcLine({ ...editingOcLine, quantity: Number(e.target.value) })}
                    className="h-9 text-xs font-bold"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Precio Unitario Venta ($)</Label>
                  <Input
                    type="number"
                    step="any"
                    value={editingOcLine.unitPrice}
                    onChange={(e) => setEditingOcLine({ ...editingOcLine, unitPrice: Number(e.target.value) })}
                    className="h-9 text-xs font-bold"
                  />
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-muted/40 border flex justify-between items-center text-xs">
                <span className="text-muted-foreground">Subtotal de este renglón:</span>
                <strong className="font-mono text-sm text-primary">
                  ${((Number(editingOcLine.quantity) || 0) * (Number(editingOcLine.unitPrice) || 0)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </strong>
              </div>
            </div>
          )}

          <DialogFooter className="flex flex-col sm:flex-row justify-between gap-2 pt-2 border-t">
            <div>
              {editingOcLine && !editingOcLine.isNew && (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  className="gap-1.5 text-xs"
                  onClick={() => handleDeleteOcLineManual(editingOcLine.originalCode)}
                >
                  <Trash2 className="h-3.5 w-3.5" /> Eliminar Renglón
                </Button>
              )}
            </div>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => setEditingOcLine(null)}>
                Cancelar
              </Button>
              <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold gap-1.5" onClick={() => handleSaveOcLineManual(true)}>
                <CheckCircle2 className="h-3.5 w-3.5" /> Guardar Renglón
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal: Gestor Manual de Todas las Facturas del Proyecto */}
      <Dialog open={isProjectInvoicesModalOpen} onOpenChange={setIsProjectInvoicesModalOpen}>
        <DialogContent className="sm:max-w-[880px] w-[95vw] max-h-[85vh] flex flex-col p-6 overflow-hidden">
          <DialogHeader className="pb-3 border-b shrink-0">
            <DialogTitle className="flex items-center gap-2 text-lg font-bold">
              <ReceiptText className="h-5 w-5 text-amber-500" />
              Facturas y Documentos del Proyecto ({projectTransactions.length})
            </DialogTitle>
            <CardDescription className="text-xs">
              Haz clic en <strong>Editar Ítems / Cajas</strong> en cualquier factura para ajustar cantidades, convertir cajas a unidades, reasignar renglones de la OC o quitar líneas manualmente.
            </CardDescription>
          </DialogHeader>

          <div className="py-2 shrink-0 flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Buscar por proveedor, código de generación, N° control, fecha, monto o producto..."
                value={projectInvoicesSearch}
                onChange={(e) => setProjectInvoicesSearch(e.target.value)}
                className="h-9 pl-9 text-xs"
              />
            </div>
            <div className="flex items-center gap-1 flex-wrap">
              {[
                { id: 'all', label: `Todas (${projectTransactions.length})` },
                { id: 'purchase', label: `Compras (${projectTransactions.filter(t => t.type === 'purchase').length})` },
                { id: 'sale', label: `Ventas (${projectTransactions.filter(t => t.type === 'sale').length})` },
                { id: 'remission', label: `Remisiones (${projectTransactions.filter(t => t.type === 'remission').length})` },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setProjectInvoicesTypeFilter(tab.id as any)}
                  className={cn(
                    "px-2.5 h-9 rounded-md text-[11px] font-bold border transition-colors",
                    projectInvoicesTypeFilter === tab.id
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-background text-muted-foreground border-border hover:text-foreground"
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto border rounded-lg">
            <Table className="text-xs">
              <TableHeader className="bg-muted/60 sticky top-0 z-10">
                <TableRow>
                  <TableHead>Fecha</TableHead>
                  <TableHead>Tipo</TableHead>
                  <TableHead>Proveedor / Entidad</TableHead>
                  <TableHead>Factura / Resumen de Ítems</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="text-right">Acciones Manuales</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(() => {
                  const q = stripAccents(projectInvoicesSearch)
                  const filtered = projectTransactions.filter(tx => {
                    if (projectInvoicesTypeFilter !== 'all' && tx.type !== projectInvoicesTypeFilter) return false
                    if (!q) return true
                    return (
                      stripAccents(tx.entityName || '').includes(q) ||
                      stripAccents(tx.invoiceNumber || '').includes(q) ||
                      stripAccents(tx.numeroControl || '').includes(q) ||
                      (tx.issueDate && new Date(tx.issueDate).toLocaleDateString().includes(q)) ||
                      String(Number(tx.totalAmount || 0).toFixed(2)).includes(q) ||
                      (tx.items || []).some(it =>
                        stripAccents(it.description || '').includes(q) ||
                        stripAccents(it.code || '').includes(q)
                      )
                    )
                  })

                  if (filtered.length === 0) {
                    return (
                      <TableRow>
                        <TableCell colSpan={6} className="h-24 text-center text-muted-foreground italic">
                          No hay facturas registradas en este proyecto que coincidan con la búsqueda.
                        </TableCell>
                      </TableRow>
                    )
                  }

                  return filtered.map((tx) => (
                    <TableRow key={tx.id} className="hover:bg-muted/30">
                      <TableCell className="whitespace-nowrap text-muted-foreground text-[11px]">
                        {tx.issueDate ? new Date(tx.issueDate).toLocaleDateString() : '—'}
                      </TableCell>
                      <TableCell>
                        {tx.type === 'purchase' && (
                          <Badge className={cn("text-[9px]", tx.documentType === '05' ? "bg-amber-600" : "bg-rose-600")}>
                            {tx.documentType === '05' ? 'NC Compra' : 'Compra'}
                          </Badge>
                        )}
                        {tx.type === 'sale' && <Badge className="bg-emerald-600 text-[9px]">Venta</Badge>}
                        {tx.type === 'remission' && <Badge className="bg-blue-600 text-[9px]">Remisión</Badge>}
                      </TableCell>
                      <TableCell className="font-semibold max-w-[170px] truncate" title={tx.entityName}>
                        {tx.entityName || '—'}
                      </TableCell>
                      <TableCell className="max-w-[260px]">
                        <div className="font-mono text-[10px] text-foreground truncate" title={tx.invoiceNumber}>
                          {tx.invoiceNumber}
                        </div>
                        <div className="text-[10px] text-muted-foreground truncate">
                          {(tx.items || []).length} ítem(s): {(tx.items || []).slice(0, 2).map(i => `${i.quantity}x ${i.description}`).join(' • ')}
                        </div>
                      </TableCell>
                      <TableCell className="text-right font-mono font-bold">
                        ${Number(tx.totalAmount || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            type="button"
                            size="icon"
                            variant="outline"
                            className="h-7 w-7 text-muted-foreground hover:text-primary"
                            onClick={() => setViewingInvoice(tx)}
                            title="Ver representación gráfica de esta factura"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 px-2.5 text-[11px] font-bold gap-1 border-amber-500/50 text-amber-600 hover:bg-amber-500 hover:text-white"
                            onClick={() => {
                              setEditingTransaction(tx)
                            }}
                          >
                            <Pencil className="h-3 w-3" /> Editar
                          </Button>
                          <Button
                            type="button"
                            size="icon"
                            variant="outline"
                            className="h-7 w-7 bg-rose-600/10 border-rose-500/40 text-rose-500 hover:bg-rose-600 hover:text-white"
                            onClick={async () => {
                              if (!confirm(`¿Eliminar permanentemente la factura ${tx.invoiceNumber} ($${tx.totalAmount.toFixed(2)})?`)) return
                              await deleteTransaction(db, tx.id)
                              toast({ title: "🗑️ Factura eliminada" })
                            }}
                            title="Eliminar esta factura"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                })()}
              </TableBody>
            </Table>
          </div>

          <DialogFooter className="pt-3 border-t shrink-0">
            <Button variant="outline" size="sm" onClick={() => setIsProjectInvoicesModalOpen(false)}>
              Cerrar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal: Unir Proyectos */}
      <Dialog open={isMergeDialogOpen} onOpenChange={setIsMergeDialogOpen}>
        <DialogContent className="sm:max-w-[500px] w-[95vw]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg font-bold">
              <GitMerge className="h-5 w-5 text-blue-600" />
              Unir / Fusionar Proyectos
            </DialogTitle>
            <CardDescription className="text-xs">
              Consolide dos entregas o presupuestos en un solo proyecto principal manteniendo el historial de remisiones y comprobantes DTE.
            </CardDescription>
          </DialogHeader>

          {sourceProjectToMerge && (
            <div className="space-y-4 py-2 text-xs">
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-900 space-y-1">
                <span className="font-bold block">Proyecto Origen a Consolidar:</span>
                <span className="font-semibold block text-sm">{sourceProjectToMerge.name}</span>
                <span className="text-[10px] text-amber-700">Monto OC: ${sourceProjectToMerge.targetSaleAmount.toLocaleString()} • OC: {sourceProjectToMerge.purchaseOrder}</span>
              </div>

              <div className="space-y-2">
                <Label>Seleccionar Proyecto Destino (Principal)</Label>
                <Select value={targetProjectIdToMerge} onValueChange={setTargetProjectIdToMerge}>
                  <SelectTrigger className="h-10 text-xs">
                    <SelectValue placeholder="Seleccione el proyecto que conservará todo" />
                  </SelectTrigger>
                  <SelectContent>
                    {projects
                      .filter(p => p.id !== sourceProjectToMerge.id)
                      .map(p => (
                        <SelectItem key={p.id} value={p.id} className="text-xs">
                          {p.name} ({p.purchaseOrder}) - ${p.targetSaleAmount.toLocaleString()}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
                <p className="text-[10px] text-muted-foreground mt-1">
                  * Todas las facturas, remisiones y productos del proyecto origen pasarán a formar parte de este proyecto. El proyecto origen se eliminará.
                </p>
              </div>
            </div>
          )}

          <DialogFooter className="mt-4 gap-2">
            <Button variant="outline" size="sm" onClick={() => setIsMergeDialogOpen(false)} disabled={isMerging}>
              Cancelar
            </Button>
            <Button
              size="sm"
              className="bg-blue-600 hover:bg-blue-700 gap-2"
              disabled={!targetProjectIdToMerge || isMerging}
              onClick={handleConfirmMerge}
            >
              {isMerging ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <GitMerge className="h-3.5 w-3.5" />}
              Confirmar Fusión
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal: Importar Orden de Compra / Licitación desde Word o PDF con IA */}
      <Dialog open={isTenderModalOpen} onOpenChange={setIsTenderModalOpen}>
        <DialogContent className="sm:max-w-[900px] w-[95vw] max-h-[92vh] flex flex-col p-6 overflow-hidden">
          <DialogHeader className="pb-3 border-b">
            <DialogTitle className="flex items-center gap-2 text-xl font-bold font-headline text-foreground">
              <Sparkles className="h-5 w-5 text-blue-500" />
              Cargar Orden de Compra / Licitación (Word Prioritario o PDF) con IA
            </DialogTitle>
            <CardDescription>
              Suba el archivo <strong>Word (.docx / .doc) [Prioridad Recomendada]</strong> o PDF de la Orden de Compra. Gemini extraerá los requisitos, plazos, institución y renglones para crear el proyecto automáticamente.
            </CardDescription>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto space-y-4 py-2 pr-1">
            {/* Dropzone */}
            <div
              className={cn(
                "border-2 border-dashed rounded-xl p-6 flex flex-col items-center justify-center gap-3 cursor-pointer transition-all",
                isDraggingTender ? "border-blue-500 bg-blue-500/15 scale-[0.99]" : tenderFile ? "bg-blue-50/20 border-blue-500/40" : "hover:border-blue-500/50 bg-muted/20"
              )}
              onClick={() => tenderFileInputRef.current?.click()}
              onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setIsDraggingTender(true); }}
              onDragLeave={(e) => { e.preventDefault(); e.stopPropagation(); setIsDraggingTender(false); }}
              onDrop={handleTenderDrop}
            >
              <input
                type="file"
                ref={tenderFileInputRef}
                className="hidden"
                accept=".docx,.doc,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword,.pdf,application/pdf"
                onChange={handleTenderPdfUpload}
              />
              {isAnalyzingTender ? (
                <div className="flex flex-col items-center gap-3 py-4 text-center">
                  <Loader2 className="h-10 w-10 text-blue-500 animate-spin" />
                  <div>
                    <p className="font-bold text-sm text-foreground">Analizando Requisitos de la Orden de Compra...</p>
                    <p className="text-xs text-muted-foreground mt-0.5">Gemini está extrayendo renglones, plazos de entrega, condiciones y precios del documento.</p>
                  </div>
                </div>
              ) : tenderFile ? (
                <div className="flex items-center justify-between w-full">
                  <div className="flex items-center gap-3 overflow-hidden">
                    <div className={cn(
                      "h-10 w-10 rounded-lg flex items-center justify-center shrink-0",
                      tenderFile.name.toLowerCase().endsWith('.doc') || tenderFile.name.toLowerCase().endsWith('.docx')
                        ? "bg-blue-100 dark:bg-blue-950/40 text-blue-600"
                        : "bg-red-100 dark:bg-red-950/40 text-red-600"
                    )}>
                      <FileText className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="font-bold text-xs text-foreground truncate">{tenderFile.name}</p>
                        <Badge variant="outline" className="text-[9px] font-bold">
                          {tenderFile.name.toLowerCase().endsWith('.doc') || tenderFile.name.toLowerCase().endsWith('.docx') ? 'WORD (Prioritario)' : 'PDF'}
                        </Badge>
                      </div>
                      <p className="text-[10px] text-muted-foreground">{(tenderFile.size / 1024).toFixed(1)} KB • Documento listo</p>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="text-xs gap-1.5 shrink-0"
                    onClick={(e) => {
                      e.stopPropagation();
                      tenderFileInputRef.current?.click();
                    }}
                  >
                    <Upload className="h-3 w-3" /> Cambiar Archivo
                  </Button>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2 py-4 text-center">
                  <div className="flex items-center gap-2">
                    <div className="h-12 w-12 rounded-full bg-blue-100 dark:bg-blue-950/40 flex items-center justify-center text-blue-600 shadow-sm">
                      <FileText className="h-6 w-6" />
                    </div>
                    <div className="h-10 w-10 rounded-full bg-emerald-100 dark:bg-emerald-950/40 flex items-center justify-center text-emerald-600">
                      <Upload className="h-5 w-5" />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-center gap-1.5">
                      <Badge className="bg-blue-600 hover:bg-blue-700 text-white text-[10px] px-2 py-0">PRIORIDAD: WORD (.DOCX / .DOC)</Badge>
                      <Badge variant="outline" className="text-[10px] px-2 py-0">También acepta .PDF</Badge>
                    </div>
                    <p className="font-bold text-sm text-foreground pt-1">Haga clic para seleccionar el archivo Word o PDF de la Orden de Compra</p>
                    <p className="text-xs text-muted-foreground">Se creará el proyecto automáticamente de acuerdo a los requisitos y renglones de la OC</p>
                  </div>
                </div>
              )}
            </div>

            {/* Resultado de la IA */}
            {tenderParsedData && (
              <div className="space-y-4 animate-in fade-in duration-300">
                {tenderParsedData.summary && (
                  <div className="p-3 bg-blue-500/10 border border-blue-500/30 rounded-lg text-xs flex items-start gap-2">
                    <Sparkles className="h-4 w-4 text-blue-500 shrink-0 mt-0.5" />
                    <p className="text-foreground leading-relaxed">{tenderParsedData.summary}</p>
                  </div>
                )}

                {/* Datos generales extraídos */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-muted/30 p-3 rounded-lg border">
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold">Nombre del Proyecto / Suministro</Label>
                    <Input
                      value={tenderParsedData.projectName || ''}
                      onChange={(e) => setTenderParsedData({ ...tenderParsedData, projectName: e.target.value })}
                      className="h-8 text-xs"
                      placeholder="Nombre según Orden de Compra"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold">No. Orden de Compra (OC)</Label>
                    <Input
                      value={tenderParsedData.purchaseOrder || ''}
                      onChange={(e) => setTenderParsedData({ ...tenderParsedData, purchaseOrder: e.target.value })}
                      className="h-8 text-xs font-mono font-bold"
                      placeholder="Ej: OC-01/2026"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold">Cliente / Institución Compradora</Label>
                    <Input
                      value={tenderParsedData.customerName || ''}
                      onChange={(e) => setTenderParsedData({ ...tenderParsedData, customerName: e.target.value })}
                      className="h-8 text-xs"
                      placeholder="Ej: Ministerio de Salud"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <Label className="text-[11px] font-bold">Monto Total OC ($)</Label>
                      {(() => {
                        const sumItems = (tenderParsedData.items || []).reduce(
                          (acc, it) => acc + (Number(it.lineTotal) || (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0)),
                          0
                        );
                        if (sumItems > 0 && Math.abs((tenderParsedData.totalBudget || 0) - sumItems) > 0.05) {
                          return (
                            <button
                              type="button"
                              onClick={() => setTenderParsedData({ ...tenderParsedData, totalBudget: Number(sumItems.toFixed(2)) })}
                              className="text-[9px] text-emerald-500 hover:underline font-bold"
                              title="Igualar al total exacto de la suma de renglones"
                            >
                              Usar suma (${sumItems.toFixed(2)})
                            </button>
                          );
                        }
                        return null;
                      })()}
                    </div>
                    <Input
                      type="number"
                      step="0.01"
                      value={tenderParsedData.totalBudget ?? ''}
                      onChange={(e) => setTenderParsedData({ ...tenderParsedData, totalBudget: Number(e.target.value) })}
                      className="h-8 text-xs font-bold text-emerald-500 font-mono"
                      placeholder="0.00"
                    />
                  </div>
                </div>

                {/* Requisitos de la Orden de Compra */}
                <div className="bg-blue-950/15 border border-blue-500/25 p-3 rounded-lg space-y-2.5">
                  <Label className="text-xs font-bold flex items-center gap-1.5 text-blue-400">
                    <FileSearch className="h-3.5 w-3.5" />
                    Requisitos Extraídos de la Orden de Compra
                  </Label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <Label className="text-[10px] text-muted-foreground font-semibold">Plazo / Fecha de Entrega</Label>
                      <Input
                        value={tenderParsedData.deliveryDeadline || ''}
                        onChange={(e) => setTenderParsedData({ ...tenderParsedData, deliveryDeadline: e.target.value })}
                        className="h-7 text-xs"
                        placeholder="Ej: 15 días hábiles"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10px] text-muted-foreground font-semibold">Lugar / Bodega de Entrega</Label>
                      <Input
                        value={tenderParsedData.deliveryAddress || ''}
                        onChange={(e) => setTenderParsedData({ ...tenderParsedData, deliveryAddress: e.target.value })}
                        className="h-7 text-xs"
                        placeholder="Bodega institucional o dirección"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10px] text-muted-foreground font-semibold">Condiciones de Pago / Garantía</Label>
                      <Input
                        value={tenderParsedData.paymentTerms || ''}
                        onChange={(e) => setTenderParsedData({ ...tenderParsedData, paymentTerms: e.target.value })}
                        className="h-7 text-xs"
                        placeholder="Ej: Crédito 30 días / Quedan"
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[10px] text-muted-foreground font-semibold">Requisitos Especiales / Administrador de OC / Notas</Label>
                    <Input
                      value={tenderParsedData.orderRequirements || ''}
                      onChange={(e) => setTenderParsedData({ ...tenderParsedData, orderRequirements: e.target.value })}
                      className="h-7 text-xs"
                      placeholder="Documentos requeridos al entregar, contacto de administrador de contrato, etc."
                    />
                  </div>
                </div>

                {/* Destino de la Orden de Compra */}
                <div className="bg-card p-3 rounded-lg border space-y-2">
                  <Label className="text-xs font-bold">Acción con la Orden de Compra:</Label>
                  <Select value={tenderTargetProjectId} onValueChange={setTenderTargetProjectId}>
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue placeholder="Seleccione el destino" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="new" className="text-xs font-bold text-emerald-600">
                        ✨ Crear automáticamente NUEVO Proyecto con los requisitos de esta OC
                      </SelectItem>
                      {projects.map((p) => (
                        <SelectItem key={p.id} value={p.id} className="text-xs">
                          Actualizar requisitos y productos en: {p.name} ({p.purchaseOrder})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {/* Tabla de Productos Clasificados */}
                <div className="space-y-2">
                  <div className="flex justify-between items-center">
                    <Label className="text-xs font-bold flex items-center gap-1.5">
                      <Package className="h-3.5 w-3.5 text-primary" />
                      Renglones y Productos Clasificados ({tenderParsedData.items?.length || 0})
                    </Label>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 text-[10px] gap-1"
                      onClick={() => {
                        const newItems = [...(tenderParsedData.items || [])];
                        newItems.push({
                          code: `Renglón ${newItems.length + 1}`,
                          description: 'Nuevo Producto',
                          quantity: 1,
                          unitPrice: 0,
                          lineTotal: 0,
                          unit: 'Galón',
                        });
                        setTenderParsedData({ ...tenderParsedData, items: newItems });
                      }}
                    >
                      <Plus className="h-3 w-3" /> Añadir Renglón
                    </Button>
                  </div>

                  <ScrollArea className="h-[230px] rounded-lg border">
                    <Table className="text-[11px]">
                      <TableHeader className="bg-muted sticky top-0">
                        <TableRow>
                          <TableHead className="w-[100px]">Renglón/Cód</TableHead>
                          <TableHead>Descripción Técnica</TableHead>
                          <TableHead className="w-[90px] text-center">Unidad</TableHead>
                          <TableHead className="w-[80px] text-right">Cant.</TableHead>
                          <TableHead className="w-[90px] text-right">Precio ($)</TableHead>
                          <TableHead className="w-[90px] text-right">Total ($)</TableHead>
                          <TableHead className="w-[50px]"></TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {tenderParsedData.items?.map((it, idx) => (
                          <TableRow key={idx}>
                            <TableCell className="p-1.5">
                              <Input
                                value={it.code}
                                onChange={(e) => {
                                  const updated = [...(tenderParsedData.items || [])];
                                  updated[idx] = { ...updated[idx], code: e.target.value };
                                  setTenderParsedData({ ...tenderParsedData, items: updated });
                                }}
                                className="h-7 text-[10px] font-mono font-bold"
                              />
                            </TableCell>
                            <TableCell className="p-1.5">
                              <Input
                                value={it.description}
                                onChange={(e) => {
                                  const updated = [...(tenderParsedData.items || [])];
                                  updated[idx] = { ...updated[idx], description: e.target.value };
                                  setTenderParsedData({ ...tenderParsedData, items: updated });
                                }}
                                className="h-7 text-[10px]"
                              />
                            </TableCell>
                            <TableCell className="p-1.5 text-center">
                              <Input
                                value={it.unit || ''}
                                onChange={(e) => {
                                  const updated = [...(tenderParsedData.items || [])];
                                  updated[idx] = { ...updated[idx], unit: e.target.value };
                                  setTenderParsedData({ ...tenderParsedData, items: updated });
                                }}
                                placeholder="Cubeta, Galón"
                                className="h-7 text-[10px] text-center"
                              />
                            </TableCell>
                            <TableCell className="p-1.5 text-right">
                              <Input
                                type="number"
                                step="any"
                                value={it.quantity}
                                onChange={(e) => {
                                  const qty = Number(e.target.value);
                                  const updated = [...(tenderParsedData.items || [])];
                                  const up = Number(updated[idx].unitPrice) || 0;
                                  const newLt = Number((qty * up).toFixed(2));
                                  updated[idx] = { ...updated[idx], quantity: qty, lineTotal: newLt };
                                  const newSum = Number(updated.reduce((acc, r) => acc + (Number(r.lineTotal) || (Number(r.quantity) || 0) * (Number(r.unitPrice) || 0)), 0).toFixed(2));
                                  setTenderParsedData({ ...tenderParsedData, items: updated, totalBudget: newSum });
                                }}
                                className="h-7 text-[10px] text-right font-bold"
                              />
                            </TableCell>
                            <TableCell className="p-1.5 text-right">
                              <Input
                                type="number"
                                step="0.01"
                                value={it.unitPrice ?? 0}
                                onChange={(e) => {
                                  const pr = Number(e.target.value);
                                  const updated = [...(tenderParsedData.items || [])];
                                  const q = Number(updated[idx].quantity) || 0;
                                  const newLt = Number((q * pr).toFixed(2));
                                  updated[idx] = { ...updated[idx], unitPrice: pr, lineTotal: newLt };
                                  const newSum = Number(updated.reduce((acc, r) => acc + (Number(r.lineTotal) || (Number(r.quantity) || 0) * (Number(r.unitPrice) || 0)), 0).toFixed(2));
                                  setTenderParsedData({ ...tenderParsedData, items: updated, totalBudget: newSum });
                                }}
                                className="h-7 text-[10px] text-right font-mono"
                              />
                            </TableCell>
                            <TableCell className="p-1.5 text-right">
                              <Input
                                type="number"
                                step="0.01"
                                value={it.lineTotal ?? Number(((it.quantity || 0) * (it.unitPrice || 0)).toFixed(2))}
                                onChange={(e) => {
                                  const lt = Number(e.target.value);
                                  const updated = [...(tenderParsedData.items || [])];
                                  const q = Number(updated[idx].quantity) || 1;
                                  const calcUp = q > 0 ? Number((lt / q).toFixed(4)) : 0;
                                  updated[idx] = { ...updated[idx], lineTotal: lt, unitPrice: calcUp };
                                  const newSum = Number(updated.reduce((acc, r) => acc + (Number(r.lineTotal) || (Number(r.quantity) || 0) * (Number(r.unitPrice) || 0)), 0).toFixed(2));
                                  setTenderParsedData({ ...tenderParsedData, items: updated, totalBudget: newSum });
                                }}
                                className="h-7 text-[10px] text-right font-mono font-bold text-emerald-500"
                              />
                            </TableCell>
                            <TableCell className="p-1.5 text-center">
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-6 w-6 text-destructive hover:bg-destructive/10"
                                onClick={() => {
                                  const updated = (tenderParsedData.items || []).filter((_, i) => i !== idx);
                                  const newSum = Number(updated.reduce((acc, r) => acc + (Number(r.lineTotal) || (Number(r.quantity) || 0) * (Number(r.unitPrice) || 0)), 0).toFixed(2));
                                  setTenderParsedData({ ...tenderParsedData, items: updated, totalBudget: newSum });
                                }}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </ScrollArea>

                  {/* Barra de Verificación Matemática de Renglones vs Monto de la Orden */}
                  {(() => {
                    const sumRows = Number(
                      (tenderParsedData.items || [])
                        .reduce((acc, r) => acc + (Number(r.lineTotal) || (Number(r.quantity) || 0) * (Number(r.unitPrice) || 0)), 0)
                        .toFixed(2)
                    );
                    const sumRowsPlusIva = Number((sumRows * 1.13).toFixed(2));
                    return (
                      <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-muted/40 border text-xs">
                        <div className="flex items-center gap-3 font-mono">
                          <span className="text-muted-foreground">
                            Suma de Renglones: <strong className="text-foreground">${sumRows.toFixed(2)}</strong>
                          </span>
                          <span className="text-muted-foreground">
                            Monto Total OC: <strong className="text-emerald-500">${Number(tenderParsedData.totalBudget || 0).toFixed(2)}</strong>
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 text-[10px] font-mono"
                            onClick={() => setTenderParsedData({ ...tenderParsedData, totalBudget: sumRows })}
                          >
                            = Igualar OC a Suma (${sumRows.toFixed(2)})
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 text-[10px] font-mono text-blue-500 border-blue-500/30"
                            onClick={() => {
                              const itemsWithIva = (tenderParsedData.items || []).map(r => {
                                const q = Number(r.quantity) || 1;
                                const upIva = Number(((Number(r.unitPrice) || 0) * 1.13).toFixed(4));
                                const ltIva = Number((q * upIva).toFixed(2));
                                return { ...r, unitPrice: upIva, lineTotal: ltIva };
                              });
                              const totalIva = Number(itemsWithIva.reduce((acc, r) => acc + (r.lineTotal || 0), 0).toFixed(2));
                              setTenderParsedData({ ...tenderParsedData, items: itemsWithIva, totalBudget: totalIva });
                            }}
                            title="Si los precios de la tabla están sin IVA, multiplica cada precio por 1.13 y actualiza el total"
                          >
                            + Sumar 13% IVA a Precios (${sumRowsPlusIva.toFixed(2)})
                          </Button>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>
            )}
          </div>

          <DialogFooter className="mt-4 gap-2 pt-3 border-t flex-wrap">
            <Button
              variant="outline"
              size="sm"
              disabled={isSavingTenderProject}
              onClick={() => setIsTenderModalOpen(false)}
            >
              Cancelar
            </Button>
            {(tenderTargetProjectId === 'new' || !tenderTargetProjectId) && tenderParsedData && (
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5 text-xs border-blue-500/40 text-blue-500 hover:bg-blue-500/10 font-bold"
                disabled={!tenderParsedData || isSavingTenderProject}
                onClick={() => handleApplyTenderToProject('form')}
              >
                <Pencil className="h-3.5 w-3.5" />
                Pasar al Formulario (Revisar)
              </Button>
            )}
            <Button
              size="sm"
              className="bg-emerald-600 hover:bg-emerald-700 text-white gap-2 font-bold"
              disabled={!tenderParsedData || isSavingTenderProject}
              onClick={() => handleApplyTenderToProject('direct')}
            >
              {isSavingTenderProject ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              {tenderTargetProjectId === 'new' || !tenderTargetProjectId
                ? 'Crear Proyecto con Requisitos de la OC'
                : 'Actualizar Requisitos en el Proyecto'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal: Auditoría IA de Licitación */}
      <Dialog open={isAuditModalOpen} onOpenChange={setIsAuditModalOpen}>
        <DialogContent className="sm:max-w-[700px] w-[95vw] max-h-[85vh] flex flex-col p-6 overflow-hidden">
          <DialogHeader className="pb-3 border-b">
            <DialogTitle className="flex items-center gap-2 text-xl font-bold font-headline text-foreground">
              <Bot className="h-5 w-5 text-emerald-500" />
              Auditoría y Diagnóstico de Licitación con IA
            </DialogTitle>
            <CardDescription>
              Evaluación inteligente de compras vinculadas, remisiones al cliente y saldos pendientes por suministrar.
            </CardDescription>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto space-y-4 py-3 pr-1">
            {isAuditingTender ? (
              <div className="flex flex-col items-center justify-center py-16 gap-3 text-center">
                <Loader2 className="h-10 w-10 text-emerald-500 animate-spin" />
                <p className="font-bold text-sm text-foreground">Auditando cumplimiento de licitación...</p>
                <p className="text-xs text-muted-foreground">Analizando facturas de compras, remisiones y márgenes presupuestarios.</p>
              </div>
            ) : auditResult ? (
              <div className="space-y-4 animate-in fade-in duration-300">
                {/* Score y Estado */}
                <div className="flex items-center justify-between p-4 bg-muted/30 rounded-xl border">
                  <div>
                    <span className="text-[10px] uppercase font-bold text-muted-foreground">Estado General</span>
                    <p className="text-base font-bold text-foreground mt-0.5">{auditResult.overallStatus}</p>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] uppercase font-bold text-muted-foreground">Cumplimiento Global</span>
                    <p className="text-2xl font-black text-emerald-600">{auditResult.completionPercentage}%</p>
                  </div>
                </div>

                {/* Resumen Ejecutivo */}
                <div className="p-4 bg-card rounded-xl border shadow-sm space-y-1.5">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <Info className="h-3.5 w-3.5 text-primary" />
                    Resumen Ejecutivo
                  </h4>
                  <p className="text-xs text-foreground leading-relaxed">{auditResult.executiveSummary}</p>
                </div>

                {/* Alertas por Renglón */}
                {auditResult.itemAlerts && auditResult.itemAlerts.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Diagnóstico por Renglón
                    </h4>
                    <div className="space-y-2">
                      {auditResult.itemAlerts.map((alt, idx) => (
                        <div
                          key={idx}
                          className={cn(
                            "p-3 rounded-lg border text-xs flex items-start gap-2.5",
                            alt.status === 'OK' && "bg-emerald-50/40 border-emerald-300 text-emerald-900 dark:text-emerald-200 dark:bg-emerald-950/20",
                            alt.status === 'PENDIENTE' && "bg-amber-50/40 border-amber-300 text-amber-900 dark:text-amber-200 dark:bg-amber-950/20",
                            (alt.status === 'CRITICO' || alt.status === 'EXCESO') && "bg-rose-50/40 border-rose-300 text-rose-900 dark:text-rose-200 dark:bg-rose-950/20"
                          )}
                        >
                          <Badge
                            className={cn(
                              "text-[9px] font-mono font-bold shrink-0",
                              alt.status === 'OK' && "bg-emerald-600 text-white",
                              alt.status === 'PENDIENTE' && "bg-amber-500 text-white",
                              (alt.status === 'CRITICO' || alt.status === 'EXCESO') && "bg-rose-600 text-white"
                            )}
                          >
                            {alt.code}: {alt.status}
                          </Badge>
                          <p className="flex-1 leading-relaxed">{alt.observation}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Recomendaciones Accionables */}
                {auditResult.actionRecommendations && auditResult.actionRecommendations.length > 0 && (
                  <div className="p-4 bg-primary/5 rounded-xl border border-primary/20 space-y-2">
                    <h4 className="text-xs font-bold text-primary flex items-center gap-1.5 uppercase tracking-wider">
                      <Sparkles className="h-3.5 w-3.5" />
                      Recomendaciones Accionables
                    </h4>
                    <ul className="space-y-1.5 text-xs text-foreground">
                      {auditResult.actionRecommendations.map((rec, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
                          <span>{rec}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : null}
          </div>

          <DialogFooter className="mt-3 pt-3 border-t">
            <Button size="sm" onClick={() => setIsAuditModalOpen(false)}>
              Entendido
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Botón Flotante del Copiloto IA (solo cuando el mini-chat está cerrado) */}
      {currentProject && !isProjectChatOpen && (
        <div className="fixed bottom-5 right-5 z-50 animate-in fade-in slide-in-from-bottom-4">
          <Button
            onClick={() => {
              setCustomInstructionsDraft(currentProject.aiInstructions || '')
              setIsProjectChatOpen(true)
            }}
            className="shadow-2xl bg-gradient-to-r from-purple-600 via-indigo-600 to-blue-600 hover:from-purple-700 hover:to-blue-700 text-white font-bold rounded-full px-4 py-2.5 h-auto gap-2 border-2 border-white/20 hover:scale-105 transition-all"
          >
            <div className="relative">
              <Bot className="h-4 w-4 text-white" />
              {currentProject.aiInstructions && (
                <span className="absolute -top-1 -right-1 w-2 h-2 bg-emerald-400 rounded-full border border-card" />
              )}
            </div>
            <span className="text-xs font-bold">Mini-Chat IA</span>
            <Sparkles className="h-3 w-3 text-amber-300" />
          </Button>
        </div>
      )}

      {/* Mini-Chat IA Flotante Compacto (no tapa la tabla del proyecto y escribe sin lag) */}
      {currentProject && isProjectChatOpen && (
        <div className="fixed bottom-4 right-4 z-50 w-[calc(100vw-2rem)] sm:w-[390px] h-[510px] max-h-[76vh] flex flex-col rounded-2xl border border-purple-500/40 bg-card shadow-2xl overflow-hidden animate-in fade-in slide-in-from-bottom-4">
          {/* Header compacto */}
          <div className="bg-gradient-to-r from-purple-950 via-indigo-950 to-slate-900 text-white px-3.5 py-2.5 border-b border-purple-500/20 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="p-1.5 bg-purple-600/30 border border-purple-400/40 rounded-lg text-purple-300 shrink-0">
                  <Bot className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h3 className="font-bold text-xs text-white truncate">Copiloto IA</h3>
                    <Badge className="bg-purple-600/50 text-purple-200 border-purple-400/30 text-[9px] px-1.5 py-0 font-mono shrink-0">
                      {currentProject.purchaseOrder || 'OC'}
                    </Badge>
                  </div>
                  <p className="text-[10px] text-purple-200/75 truncate">
                    {currentProject.name}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setIsEditingInstructions(!isEditingInstructions)}
                  className={cn(
                    "h-7 px-2 text-[10px] gap-1",
                    currentProject.aiInstructions ? "text-emerald-300 hover:bg-emerald-950/40" : "text-purple-200 hover:bg-purple-800/40"
                  )}
                  title="Ver o editar reglas guardadas"
                >
                  <BookmarkCheck className="h-3.5 w-3.5" />
                  <span>Reglas</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={handleClearProjectChat}
                  className="h-7 w-7 text-purple-300/70 hover:text-rose-300 hover:bg-rose-950/30"
                  title="Vaciar chat"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => setIsProjectChatOpen(false)}
                  className="h-7 w-7 text-purple-200 hover:text-white hover:bg-white/10"
                  title="Minimizar chat"
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </div>

            {/* Barra de Auto-Ejecución */}
            <div className="mt-2 flex items-center justify-between text-[10px] bg-black/25 rounded-lg px-2 py-1 border border-white/10">
              <label className="flex items-center gap-1.5 cursor-pointer select-none text-purple-100">
                <input
                  type="checkbox"
                  checked={autoApplyChatActions}
                  onChange={(e) => setAutoApplyChatActions(e.target.checked)}
                  className="h-3 w-3 accent-emerald-500 rounded cursor-pointer"
                />
                <span>Aplicar cambios automáticamente</span>
              </label>
              <span className={cn("font-bold", autoApplyChatActions ? "text-emerald-400" : "text-amber-300")}>
                {autoApplyChatActions ? '⚡ Activo' : 'Manual'}
              </span>
            </div>

            {/* Panel compacto de Reglas Guardadas */}
            {isEditingInstructions && (
              <div className="mt-2 p-2.5 bg-black/45 border border-purple-500/40 rounded-xl space-y-2">
                <Textarea
                  value={customInstructionsDraft}
                  onChange={(e) => setCustomInstructionsDraft(e.target.value)}
                  placeholder="Ej: Cada caja de barras trae 20 unidades. Los productos Wadfow van al ítem 1..."
                  className="text-[11px] bg-slate-900 border-purple-500/30 text-white min-h-[70px] p-2"
                />
                <div className="flex justify-end gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setCustomInstructionsDraft(currentProject.aiInstructions || '')
                      setIsEditingInstructions(false)
                    }}
                    className="h-6 text-[10px] px-2"
                  >
                    Cerrar
                  </Button>
                  <Button
                    size="sm"
                    onClick={handleSaveCustomInstructions}
                    className="h-6 text-[10px] px-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                  >
                    Guardar
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Mensajes compactos */}
          <div className="flex-1 overflow-y-auto p-3 space-y-2.5 bg-muted/20">
            {(!currentProject.aiChatHistory || currentProject.aiChatHistory.length === 0) && !pendingUserChatMsg ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-2 space-y-2.5">
                <Sparkles className="h-6 w-6 text-purple-500" />
                <p className="text-[11px] text-muted-foreground leading-snug">
                  Dime qué corregir en tus facturas o renglones y <strong>aplicaré el cambio directo en el proyecto</strong>.
                </p>
                <div className="w-full space-y-1.5 text-left">
                  <button
                    type="button"
                    onClick={() => setChatMessageInput("En la factura del proveedor cada caja trae 20 unidades, corrígelo")}
                    className="w-full p-2 rounded-lg border border-amber-500/30 bg-amber-50/40 dark:bg-amber-950/20 text-[11px] text-foreground hover:border-amber-500/60 transition-all text-left"
                  >
                    📦 &ldquo;En la factura cada caja trae 20 u, corrígelo&rdquo;
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSendProjectChatMessage("¿Qué productos faltan por comprar en este proyecto?")}
                    className="w-full p-2 rounded-lg border border-border bg-card text-[11px] text-foreground hover:border-primary/50 transition-all text-left"
                  >
                    📋 &ldquo;¿Qué productos faltan por comprar?&rdquo;
                  </button>
                </div>
              </div>
            ) : (
              [...(currentProject.aiChatHistory || []), ...(pendingUserChatMsg ? [pendingUserChatMsg] : [])].map((msg) => {
                const isUser = msg.sender === 'user'
                const pendingActionsCount = (msg.actions || []).filter(a => !a.applied).length
                return (
                  <div
                    key={msg.id}
                    className={cn(
                      "flex flex-col max-w-[92%]",
                      isUser ? "ml-auto items-end" : "mr-auto items-start"
                    )}
                  >
                    <div
                      className={cn(
                        "px-3 py-2 rounded-2xl text-[11px] leading-relaxed shadow-xs",
                        isUser
                          ? "bg-gradient-to-r from-purple-600 to-indigo-600 text-white rounded-br-xs"
                          : "bg-card border border-border/80 text-foreground rounded-bl-xs"
                      )}
                    >
                      {msg.isInstruction && (
                        <div className="flex items-center gap-1 mb-1 pb-1 border-b border-emerald-500/20 text-emerald-600 dark:text-emerald-400 font-bold text-[10px]">
                          <BookmarkCheck className="h-3 w-3 shrink-0" />
                          <span>Regla guardada</span>
                        </div>
                      )}
                      <div className="whitespace-pre-line">{msg.text}</div>

                      {/* Tarjetas compactas de cambios ejecutados / ejecutables */}
                      {msg.actions && msg.actions.length > 0 && (
                        <div className="mt-2 pt-2 border-t border-border/60 space-y-1.5">
                          {pendingActionsCount > 1 && (
                            <Button
                              size="sm"
                              onClick={() => handleExecuteAllChatActions(msg.id)}
                              className="w-full h-6 text-[10px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white gap-1"
                            >
                              <CheckCircle2 className="h-3 w-3" /> Aplicar Todos ({pendingActionsCount})
                            </Button>
                          )}
                          {msg.actions.map((act) => (
                            <div
                              key={act.id}
                              className={cn(
                                "p-2 rounded-lg border text-[10px] space-y-1.5",
                                act.applied
                                  ? "bg-emerald-500/10 border-emerald-500/35"
                                  : "bg-amber-500/10 border-amber-500/40"
                              )}
                            >
                              <p className="font-semibold text-foreground leading-tight">{act.summary}</p>
                              {act.type === 'update_invoice_item' && (
                                <div className="flex flex-wrap gap-2 font-mono text-[9px] text-muted-foreground">
                                  <span>Cant: <b className="text-emerald-500">{act.originalQuantity ?? '-'}→{act.newQuantity ?? act.originalQuantity}</b></span>
                                  <span>PU: <b className="text-emerald-500">${(act.newUnitPrice ?? act.originalUnitPrice ?? 0).toFixed(2)}</b></span>
                                  <span>Tot: <b>${(act.newLineTotal ?? act.originalLineTotal ?? 0).toFixed(2)}</b></span>
                                </div>
                              )}
                              <div className="flex items-center justify-between gap-1">
                                {act.applied ? (
                                  <span className="text-emerald-600 dark:text-emerald-400 font-bold flex items-center gap-1">
                                    <CheckCircle2 className="h-3 w-3" /> Aplicado{act.affectedCount ? ` (${act.affectedCount})` : ''}
                                  </span>
                                ) : (
                                  <Button
                                    size="sm"
                                    onClick={() => handleExecuteChatAction(msg.id, act.id)}
                                    className="h-6 text-[10px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white gap-1 px-2"
                                  >
                                    <Check className="h-3 w-3" /> Aplicar Cambio
                                  </Button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )
              })
            )}

            {isSendingChatMessage && (
              <div className="flex items-center gap-2 text-[11px] text-muted-foreground px-3 py-2 bg-card border rounded-2xl w-fit mr-auto">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-purple-600" />
                <span>Ejecutando...</span>
              </div>
            )}
            <div ref={chatMessagesEndRef} />
          </div>

          {/* Input aislado (0 lag al teclear) */}
          <div className="p-2.5 border-t bg-card shrink-0 space-y-1.5">
            {currentProject.aiInstructions && (
              <div className="flex items-center justify-between text-[10px] px-0.5">
                <span className="text-emerald-600 dark:text-emerald-400 font-medium flex items-center gap-1 truncate">
                  <Check className="h-3 w-3 shrink-0" /> Reglas activas
                </span>
                <button
                  type="button"
                  onClick={() => handleBatchUnifyProjectInvoicesWithAI()}
                  disabled={isBatchUnifyingProject}
                  className="text-blue-600 dark:text-blue-400 font-bold hover:underline shrink-0"
                >
                  {isBatchUnifyingProject ? 'Unificando...' : 'Re-unificar todo →'}
                </button>
              </div>
            )}
            <MiniChatInputForm
              onSend={(txt) => handleSendProjectChatMessage(txt)}
              disabled={isSendingChatMessage}
              externalDraft={chatMessageInput}
              onClearExternalDraft={() => setChatMessageInput('')}
            />
          </div>
        </div>
      )}

    </AppLayout>
  )
}
