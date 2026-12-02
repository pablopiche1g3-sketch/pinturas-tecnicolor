
import { create } from 'zustand';
import { 
  collection, 
  doc, 
  setDoc, 
  updateDoc, 
  deleteDoc, 
  onSnapshot, 
  query, 
  where,
  Timestamp,
  Firestore,
  addDoc,
  arrayUnion,
  writeBatch
} from 'firebase/firestore';

function sanitizeForFirestore<T>(data: T): T {
  return JSON.parse(
    JSON.stringify(data, (_key, value) => {
      if (value === undefined) return null;
      if (typeof value === 'number' && !Number.isFinite(value)) return 0;
      return value;
    })
  );
}

export interface Entity {
  id: string;
  name: string;
  type: 'supplier' | 'customer';
  email?: string;
  phone?: string;
  isGranContribuyente?: boolean;
  createdAt: string;
}

export interface ProjectProduct {
  code: string;
  description: string;
  quantity: number;
  unitPrice: number;
  unit?: string;
  parentCode?: string;
  quantityPerParent?: number;
  isKit?: boolean;
}

export interface ProjectDocument {
  id: string;
  name: string;
  type: string;
  size: number;
  data: string;
  createdAt: string;
}

export interface InventoryItem {
  id: string;
  code: string;
  description: string;
  quantity: number;
  unitPrice: number;
  sourceInvoice: string;
  dateAdded: string;
}

export interface CatalogProduct {
  id: string;
  brand?: string;               // Marca (ej. Loxon, Superpaint Interior)
  subBrand?: string;            // Sub-Marca (ej. Loxon Xp)
  code: string;                 // CODIGOS (ej. A24W451-1, A24W451-5)
  lineType?: string;            // LN / PE / NUEVO
  description: string;          // DESCRIPCION DEL PRODUCTO
  category?: string;            // Línea / Hoja Excel (ej. Linea Arquitectonica, Linea Industria)
  unit: string;                 // Presentación (Cubeta 5 Gal, Galón, Cuarto 1/4 Gal, etc.)
  padSinIva?: number;           // PAD SIN IVA (Costo Distribuidor neto)
  costoLista: number;           // PAD CON IVA (Costo Lista con 13% IVA incluido)
  psmSinIva?: number;           // PSM SIN IVA (Precio Sugerido Mercado neto)
  precioPublico: number;        // PSM CON IVA (Precio Público / Mercado con 13% IVA)
  isTightMargin?: boolean;      // Marcado explícitamente como producto de margen ajustado (exento de reglas estándar)
  manualMarginPct?: number | null; // % de margen manual preferido para este producto (opcional)
  notes?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface ProjectChatAction {
  id: string;
  type: 'update_invoice_item' | 'bulk_update_invoices' | 'update_expected_product' | 'link_kit_components';
  summary: string;
  // Campos para 'update_invoice_item'
  transactionId?: string;
  invoiceNumber?: string;
  entityName?: string;
  itemIndex?: number;
  originalDescription?: string;
  originalQuantity?: number;
  originalUnitPrice?: number;
  originalLineTotal?: number;
  originalMatchedProductCode?: string;
  newDescription?: string;
  newQuantity?: number;
  newUnitPrice?: number;
  newLineTotal?: number;
  newMatchedProductCode?: string;
  // Campos para 'bulk_update_invoices' (reglas aplicadas a múltiples facturas a la vez)
  keywordFilter?: string;
  supplierFilter?: string;
  quantityMultiplier?: number;
  affectedCount?: number;
  // Campos para 'update_expected_product'
  productCode?: string;
  deleteProduct?: boolean;
  // Campos para 'link_kit_components'
  parentCode?: string;
  childCodes?: string[];
  // Estado de ejecución
  applied?: boolean;
  appliedAt?: string;
  reverted?: boolean;
}

export interface ProjectChatMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  timestamp: string;
  isInstruction?: boolean;
  actions?: ProjectChatAction[];
}

export interface Project {
  id: string;
  name: string;
  purchaseOrder: string;
  targetSaleAmount: number;
  customerId: string;
  customerName: string;
  expectedProducts: ProjectProduct[];
  documents: ProjectDocument[];
  createdAt: string;
  status: 'active' | 'completed';
  warrantyStartDate?: string | null;
  warrantyMonths?: number | null;
  deliveryDeadline?: string | null;
  deliveryAddress?: string | null;
  paymentTerms?: string | null;
  orderRequirements?: string | null;
  aiInstructions?: string;
  aiChatHistory?: ProjectChatMessage[];
}

export interface Reminder {
  id: string;
  projectId: string;
  projectName?: string;
  title: string;
  description: string;
  date: string;
  isCompleted: boolean;
  createdAt: string;
}

export interface Note {
  id: string;
  content: string;
  createdAt: string;
}

export interface TransactionItem {
  code?: string;
  description: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  matchedProductCode?: string;
}

export interface Transaction {
  id: string;
  invoiceNumber: string;
  numeroControl?: string;
  issueDate: string;
  entityId: string;
  entityName: string;
  projectId?: string;
  type: 'purchase' | 'sale' | 'remission';
  documentType: '01' | '03' | '07' | string;
  items: TransactionItem[];
  subtotal: number;
  taxAmount: number;
  retentionAmount?: number;
  perceptionAmount?: number;
  totalAmount: number;
  costBasis: number;
  gain: number;
  isVoided?: boolean;
  voidReason?: string | null;
  relatedDocumentNumber?: string | null;
}

interface LedgerState {
  entities: Entity[];
  projects: Project[];
  transactions: Transaction[];
  inventory: InventoryItem[];
  catalogProducts: CatalogProduct[];
  reminders: Reminder[];
  notes: Note[];
  loading: boolean;
}

interface LedgerActions {
  initListeners: (db: Firestore) => () => void;
  addEntity: (db: Firestore, entity: Omit<Entity, 'id' | 'createdAt'>) => Promise<string>;
  deleteEntity: (db: Firestore, id: string) => void;
  addProject: (db: Firestore, project: Omit<Project, 'id' | 'createdAt' | 'documents'>) => Promise<string>;
  updateProject: (db: Firestore, id: string, updates: Partial<Project>) => Promise<void>;
  deleteProject: (db: Firestore, id: string) => Promise<void>;
  mergeProjects: (db: Firestore, sourceProjectId: string, targetProjectId: string, sourceProject: Project, targetProject: Project, transactions: Transaction[]) => Promise<void>;
  addTransaction: (db: Firestore, transaction: Omit<Transaction, 'id'>) => Promise<string>;
  updateTransaction: (db: Firestore, id: string, updates: Partial<Transaction>) => Promise<void>;
  voidTransaction: (db: Firestore, id: string, reason: string, relatedDoc?: string) => Promise<void>;
  deleteTransaction: (db: Firestore, id: string) => Promise<void>;
  addToInventory: (db: Firestore, items: Omit<InventoryItem, 'id' | 'dateAdded'>[]) => void;
  removeFromInventory: (db: Firestore, id: string) => void;
  updateInventoryQuantity: (db: Firestore, id: string, newQuantity: number) => void;
  addCatalogProduct: (db: Firestore, product: Omit<CatalogProduct, 'id' | 'createdAt'>) => Promise<string>;
  addCatalogProductsBatch: (db: Firestore, products: Omit<CatalogProduct, 'id' | 'createdAt'>[]) => Promise<number>;
  upsertCatalogProductsBatch: (db: Firestore, products: Omit<CatalogProduct, 'id' | 'createdAt'>[]) => Promise<{ added: number; updated: number }>;
  updateCatalogProduct: (db: Firestore, id: string, updates: Partial<CatalogProduct>) => Promise<void>;
  deleteCatalogProduct: (db: Firestore, id: string) => Promise<void>;
  clearCatalogProducts: (db: Firestore) => Promise<number>;
  addDocumentToProject: (db: Firestore, projectId: string, document: Omit<ProjectDocument, 'id' | 'createdAt'>) => void;
  deleteDocumentFromProject: (db: Firestore, projectId: string, documentId: string) => void;
  addReminder: (db: Firestore, reminder: Omit<Reminder, 'id' | 'createdAt' | 'isCompleted'>) => void;
  updateReminder: (db: Firestore, id: string, updates: Partial<Reminder>) => void;
  deleteReminder: (db: Firestore, id: string) => void;
  addNote: (db: Firestore, content: string) => void;
  deleteNote: (db: Firestore, id: string) => void;
}

export const useLedgerStore = create<LedgerState & LedgerActions>((set, get) => ({
  entities: [],
  projects: [],
  transactions: [],
  inventory: [],
  catalogProducts: [],
  reminders: [],
  notes: [],
  loading: true,

  initListeners: (db: Firestore) => {
    const unsubEntities = onSnapshot(collection(db, 'entities'), (snapshot) => {
      const entities = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as Entity));
      set({ entities });
    });

    const unsubProjects = onSnapshot(collection(db, 'projects'), (snapshot) => {
      const projects = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as Project));
      set({ projects });
    });

    const unsubTransactions = onSnapshot(collection(db, 'transactions'), (snapshot) => {
      const transactions = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as Transaction));
      set({ transactions });
    });

    const unsubInventory = onSnapshot(collection(db, 'inventory'), (snapshot) => {
      const inventory = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as InventoryItem));
      set({ inventory, loading: false });
    });

    const unsubCatalog = onSnapshot(collection(db, 'catalogProducts'), (snapshot) => {
      const catalogProducts = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as CatalogProduct));
      catalogProducts.sort((a, b) => (a.description || '').localeCompare(b.description || ''));
      set({ catalogProducts });
    });

    const unsubReminders = onSnapshot(collection(db, 'reminders'), (snapshot) => {
      const reminders = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as Reminder));
      set({ reminders });
    });

    const unsubNotes = onSnapshot(collection(db, 'notes'), (snapshot) => {
      const notes = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as Note));
      // Sort notes descending by default
      notes.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      set({ notes });
    });

    return () => {
      unsubEntities();
      unsubProjects();
      unsubTransactions();
      unsubInventory();
      unsubCatalog();
      unsubReminders();
      unsubNotes();
    };
  },

  addEntity: async (db, entity) => {
    const docRef = await addDoc(collection(db, 'entities'), {
      ...entity,
      createdAt: new Date().toISOString()
    });
    return docRef.id;
  },

  deleteEntity: (db, id) => {
    deleteDoc(doc(db, 'entities', id));
  },

  addProject: async (db, project) => {
    const cleanProject = sanitizeForFirestore({
      ...project,
      documents: [],
      createdAt: new Date().toISOString()
    });
    const docRef = await addDoc(collection(db, 'projects'), cleanProject);
    return docRef.id;
  },

  updateProject: async (db, id, updates) => {
    const cleanUpdates = sanitizeForFirestore(updates);
    // Actualización optimista inmediata en memoria para reflejo instantáneo
    set((state) => ({
      projects: state.projects.map((p) => (p.id === id ? { ...p, ...cleanUpdates } : p)),
    }));
    await updateDoc(doc(db, 'projects', id), cleanUpdates as any);
  },

  deleteProject: async (db, id) => {
    set((state) => ({
      projects: state.projects.filter((p) => p.id !== id),
    }));
    await deleteDoc(doc(db, 'projects', id));
  },

  mergeProjects: async (db, sourceProjectId, targetProjectId, sourceProject, targetProject, transactions) => {
    // 1. Update all transactions from source project to target project
    const sourceTxs = transactions.filter(t => t.projectId === sourceProjectId);
    for (const tx of sourceTxs) {
      await updateDoc(doc(db, 'transactions', tx.id), { projectId: targetProjectId });
    }

    // 2. Combine expected products
    const combinedProducts = [...(targetProject.expectedProducts || [])];
    for (const sourceProd of (sourceProject.expectedProducts || [])) {
      const existingIdx = combinedProducts.findIndex(p => 
        (p.code && sourceProd.code && p.code.trim().toLowerCase() === sourceProd.code.trim().toLowerCase()) ||
        (p.description && sourceProd.description && p.description.trim().toLowerCase() === sourceProd.description.trim().toLowerCase())
      );
      if (existingIdx >= 0) {
        combinedProducts[existingIdx] = {
          ...combinedProducts[existingIdx],
          quantity: combinedProducts[existingIdx].quantity + sourceProd.quantity,
          unitPrice: sourceProd.unitPrice || combinedProducts[existingIdx].unitPrice
        };
      } else {
        combinedProducts.push({ ...sourceProd });
      }
    }

    // 3. Combine documents
    const combinedDocs = [...(targetProject.documents || []), ...(sourceProject.documents || [])];

    // 4. Update target project with aggregated values
    const newPO = targetProject.purchaseOrder && sourceProject.purchaseOrder && !targetProject.purchaseOrder.includes(sourceProject.purchaseOrder)
      ? `${targetProject.purchaseOrder} / ${sourceProject.purchaseOrder}`
      : targetProject.purchaseOrder || sourceProject.purchaseOrder;

    await updateDoc(doc(db, 'projects', targetProjectId), {
      targetSaleAmount: (targetProject.targetSaleAmount || 0) + (sourceProject.targetSaleAmount || 0),
      expectedProducts: combinedProducts,
      documents: combinedDocs,
      purchaseOrder: newPO
    });

    // 5. Delete source project
    await deleteDoc(doc(db, 'projects', sourceProjectId));
  },

  addTransaction: async (db, transaction) => {
    const cleanTx = sanitizeForFirestore({
      ...transaction,
      isVoided: false,
    });
    const docRef = await addDoc(collection(db, 'transactions'), cleanTx);
    return docRef.id;
  },

  updateTransaction: async (db, id, updates) => {
    const { id: _ignoredId, ...restUpdates } = updates as any;
    const cleanUpdates = sanitizeForFirestore(restUpdates);
    // Actualización optimista inmediata en memoria para que la UI y acciones en cadena vean el cambio al instante
    set((state) => ({
      transactions: state.transactions.map((t) => (t.id === id ? { ...t, ...cleanUpdates, id } : t)),
    }));
    await updateDoc(doc(db, 'transactions', id), cleanUpdates);
  },

  voidTransaction: async (db, id, reason, relatedDoc) => {
    const cleanVoid = sanitizeForFirestore({
      isVoided: true,
      voidReason: reason || 'Anulado',
      relatedDocumentNumber: relatedDoc || null,
    });
    set((state) => ({
      transactions: state.transactions.map((t) => (t.id === id ? { ...t, ...cleanVoid } : t)),
    }));
    await updateDoc(doc(db, 'transactions', id), cleanVoid);
  },

  deleteTransaction: async (db, id) => {
    set((state) => ({
      transactions: state.transactions.filter((t) => t.id !== id),
    }));
    await deleteDoc(doc(db, 'transactions', id));
  },

  addToInventory: (db, items) => {
    items.forEach(item => {
      addDoc(collection(db, 'inventory'), {
        ...item,
        dateAdded: new Date().toISOString()
      });
    });
  },

  removeFromInventory: (db, id) => {
    deleteDoc(doc(db, 'inventory', id));
  },

  updateInventoryQuantity: (db, id, newQuantity) => {
    if (newQuantity <= 0) {
      deleteDoc(doc(db, 'inventory', id));
    } else {
      updateDoc(doc(db, 'inventory', id), { quantity: newQuantity });
    }
  },

  addCatalogProduct: async (db, product) => {
    const clean = sanitizeForFirestore({
      ...product,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const docRef = await addDoc(collection(db, 'catalogProducts'), clean);
    return docRef.id;
  },

  addCatalogProductsBatch: async (db, products) => {
    const CHUNK_SIZE = 400;
    const now = new Date().toISOString();
    let added = 0;
    for (let i = 0; i < products.length; i += CHUNK_SIZE) {
      const chunk = products.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const prod of chunk) {
        const ref = doc(collection(db, 'catalogProducts'));
        batch.set(
          ref,
          sanitizeForFirestore({
            ...prod,
            createdAt: now,
            updatedAt: now,
          })
        );
        added++;
      }
      await batch.commit();
    }
    return added;
  },

  upsertCatalogProductsBatch: async (db, products) => {
    const existingByCode = new Map<string, CatalogProduct>();
    const existingByDesc = new Map<string, CatalogProduct>();
    for (const ep of get().catalogProducts) {
      const cKey = (ep.code || '').trim().toUpperCase();
      if (cKey && cKey !== 'S/C') existingByCode.set(cKey, ep);
      const dKey = (ep.description || '').trim().toUpperCase();
      if (dKey) existingByDesc.set(dKey, ep);
    }

    const CHUNK_SIZE = 400;
    const now = new Date().toISOString();
    let added = 0;
    let updated = 0;

    for (let i = 0; i < products.length; i += CHUNK_SIZE) {
      const chunk = products.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const prod of chunk) {
        const cKey = (prod.code || '').trim().toUpperCase();
        const dKey = (prod.description || '').trim().toUpperCase();
        const match = (cKey && cKey !== 'S/C' ? existingByCode.get(cKey) : undefined) || existingByDesc.get(dKey);

        if (match) {
          const ref = doc(db, 'catalogProducts', match.id);
          batch.update(
            ref,
            sanitizeForFirestore({
              ...prod,
              // Preservar configuración manual previa si el Excel no trae sobreescritura
              isTightMargin: prod.isTightMargin ?? match.isTightMargin ?? false,
              manualMarginPct:
                prod.manualMarginPct !== undefined && prod.manualMarginPct !== null
                  ? prod.manualMarginPct
                  : (match.manualMarginPct ?? null),
              updatedAt: now,
            }) as any
          );
          updated++;
        } else {
          const ref = doc(collection(db, 'catalogProducts'));
          const newDocData = sanitizeForFirestore({
            ...prod,
            createdAt: now,
            updatedAt: now,
          });
          batch.set(ref, newDocData);
          if (cKey && cKey !== 'S/C') {
            existingByCode.set(cKey, { ...newDocData, id: ref.id } as CatalogProduct);
          }
          added++;
        }
      }
      await batch.commit();
    }

    return { added, updated };
  },

  updateCatalogProduct: async (db, id, updates) => {
    const { id: _ignored, ...rest } = updates as any;
    const cleanUpdates = sanitizeForFirestore({
      ...rest,
      updatedAt: new Date().toISOString(),
    });
    set((state) => ({
      catalogProducts: state.catalogProducts.map((p) => (p.id === id ? { ...p, ...cleanUpdates, id } : p)),
    }));
    await updateDoc(doc(db, 'catalogProducts', id), cleanUpdates);
  },

  deleteCatalogProduct: async (db, id) => {
    set((state) => ({
      catalogProducts: state.catalogProducts.filter((p) => p.id !== id),
    }));
    await deleteDoc(doc(db, 'catalogProducts', id));
  },

  clearCatalogProducts: async (db) => {
    const all = get().catalogProducts;
    const CHUNK_SIZE = 400;
    for (let i = 0; i < all.length; i += CHUNK_SIZE) {
      const chunk = all.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const p of chunk) {
        batch.delete(doc(db, 'catalogProducts', p.id));
      }
      await batch.commit();
    }
    set({ catalogProducts: [] });
    return all.length;
  },

  addDocumentToProject: (db, projectId, document) => {
    const newDoc = sanitizeForFirestore({
      ...document,
      id: Math.random().toString(36).substring(2, 9),
      createdAt: new Date().toISOString()
    });

    const project = get().projects.find(p => p.id === projectId);
    if (project) {
      updateDoc(doc(db, 'projects', projectId), {
        documents: [...(project.documents || []), newDoc]
      });
    } else {
      updateDoc(doc(db, 'projects', projectId), {
        documents: arrayUnion(newDoc)
      });
    }
  },

  deleteDocumentFromProject: (db, projectId, documentId) => {
    const project = get().projects.find(p => p.id === projectId);
    if (!project) return;

    updateDoc(doc(db, 'projects', projectId), {
      documents: project.documents.filter(d => d.id !== documentId)
    });
  },

  addReminder: (db, reminder) => {
    addDoc(collection(db, 'reminders'), {
      ...reminder,
      isCompleted: false,
      createdAt: new Date().toISOString()
    });
  },

  updateReminder: (db, id, updates) => {
    updateDoc(doc(db, 'reminders', id), updates);
  },

  deleteReminder: (db, id) => {
    deleteDoc(doc(db, 'reminders', id));
  },

  addNote: (db, content) => {
    addDoc(collection(db, 'notes'), {
      content,
      createdAt: new Date().toISOString()
    });
  },

  deleteNote: (db, id) => {
    deleteDoc(doc(db, 'notes', id));
  },
}));
