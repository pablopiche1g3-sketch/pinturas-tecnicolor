import { jsPDF } from "jspdf"

export interface CompanyPdfProfile {
  companyName: string
  division: string
  nit: string
  nrc: string
  giro: string
  address: string
  phone: string
  email: string
  executiveName: string
  executiveRole: string
}

export const DEFAULT_COMPANY_PDF_PROFILE: CompanyPdfProfile = {
  companyName: "PINTURAS TECNICOLOR",
  division: "DIVISIÓN INSTITUCIONAL Y PROYECTOS ESPECIALES",
  nit: "",
  nrc: "",
  giro: "Venta al por mayor y menor de pinturas, recubrimientos y suministros",
  address: "San Salvador, El Salvador",
  phone: "",
  email: "",
  executiveName: "Gerencia de Ventas Institucionales",
  executiveRole: "Firma Autorizada y Sello",
}

export interface FormalPdfLineItem {
  code: string
  description: string
  unit: string
  quantity: number
  unitPrice: number
  subtotal: number
}

export interface FormalQuotationPdfInput {
  quoteNumber: string
  quoteDate: string
  status: string
  institution: string
  contactName: string
  referenceProcess: string
  validityDays: string
  deliveryTime: string
  paymentTerms: string
  notes: string
  applyRetention1Pct: boolean
  items: FormalPdfLineItem[]
  totals: {
    subtotalSinIva: number
    iva13: number
    retencion1: number
    liquidoRecibir: number
    totalCotizado: number
  }
  company: CompanyPdfProfile
}

// Conversor exacto de monto en dólares a letras en español (formato formal El Salvador)
export function numberToSpanishDollars(amount: number): string {
  const safeAmount = Math.max(0, Number.isFinite(amount) ? amount : 0)
  const integerPart = Math.floor(safeAmount)
  const cents = Math.round((safeAmount - integerPart) * 100)
  const centsStr = String(cents === 100 ? 0 : cents).padStart(2, "0")
  const adjustedInt = cents === 100 ? integerPart + 1 : integerPart

  const UNIDADES = ["", "UN", "DOS", "TRES", "CUATRO", "CINCO", "SEIS", "SIETE", "OCHO", "NUEVE"]
  const ESPECIALES = [
    "DIEZ", "ONCE", "DOCE", "TRECE", "CATORCE", "QUINCE",
    "DIECISÉIS", "DIECISIETE", "DIECIOCHO", "DIECINUEVE",
  ]
  const DECENAS = [
    "", "DIEZ", "VEINTE", "TREINTA", "CUARENTA", "CINCUENTA",
    "SESENTA", "SETENTA", "OCHENTA", "NOVENTA",
  ]
  const CENTENAS = [
    "", "CIENTO", "DOSCIENTOS", "TRESCIENTOS", "CUATROCIENTOS", "QUINIENTOS",
    "SEISCIENTOS", "SETECIENTOS", "OCHOCIENTOS", "NOVECIENTOS",
  ]

  const convertBelow1000 = (n: number): string => {
    if (n === 0) return ""
    if (n === 100) return "CIEN"
    const c = Math.floor(n / 100)
    const rem = n % 100
    const parts: string[] = []
    if (c > 0) parts.push(CENTENAS[c])
    if (rem > 0) {
      if (rem < 10) {
        parts.push(UNIDADES[rem])
      } else if (rem < 20) {
        parts.push(ESPECIALES[rem - 10])
      } else if (rem < 30) {
        parts.push(rem === 20 ? "VEINTE" : `VEINTI${UNIDADES[rem - 20]}`)
      } else {
        const d = Math.floor(rem / 10)
        const u = rem % 10
        parts.push(u > 0 ? `${DECENAS[d]} Y ${UNIDADES[u]}` : DECENAS[d])
      }
    }
    return parts.join(" ")
  }

  const convertInt = (n: number): string => {
    if (n === 0) return "CERO"
    const millions = Math.floor(n / 1_000_000)
    const thousands = Math.floor((n % 1_000_000) / 1_000)
    const hundreds = n % 1_000
    const parts: string[] = []

    if (millions > 0) {
      parts.push(millions === 1 ? "UN MILLÓN" : `${convertBelow1000(millions)} MILLONES`)
    }
    if (thousands > 0) {
      parts.push(thousands === 1 ? "MIL" : `${convertBelow1000(thousands)} MIL`)
    }
    if (hundreds > 0) {
      parts.push(convertBelow1000(hundreds))
    }
    return parts.join(" ").trim()
  }

  const words = convertInt(adjustedInt)
  const currencyLabel = adjustedInt === 1 ? "DÓLAR" : "DÓLARES"
  return `SON: ${words} ${centsStr}/100 ${currencyLabel} DE LOS ESTADOS UNIDOS DE AMÉRICA`
}

function formatMoney(val: number): string {
  return `$${(Number(val) || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

function formatDisplayDate(dateStr: string): string {
  if (!dateStr) return new Date().toLocaleDateString("es-SV")
  const parts = dateStr.split("-")
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`
  }
  const d = new Date(dateStr)
  return Number.isNaN(d.getTime()) ? dateStr : d.toLocaleDateString("es-SV")
}

export function generateFormalQuotationPDF(data: FormalQuotationPdfInput): void {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "letter" })
  const pageW = doc.internal.pageSize.getWidth() // 215.9 mm
  const pageH = doc.internal.pageSize.getHeight() // 279.4 mm
  const marginX = 14
  const contentW = pageW - marginX * 2 // 187.9 mm

  // Paleta corporativa formal
  const NAVY: [number, number, number] = [15, 23, 42]       // #0F172A
  const BRAND: [number, number, number] = [30, 64, 175]     // #1E40AF (azul institucional)
  const ACCENT: [number, number, number] = [16, 185, 129]   // #10B981 (acento verde)
  const SLATE_700: [number, number, number] = [51, 65, 85]
  const SLATE_500: [number, number, number] = [100, 116, 139]
  const BORDER: [number, number, number] = [203, 213, 225]
  const SURFACE: [number, number, number] = [248, 250, 252]

  const company = { ...DEFAULT_COMPANY_PDF_PROFILE, ...data.company }

  // Columnas de la tabla de ítems (suma exacta = 187.9 mm)
  const colNo = { x: marginX, w: 9 }
  const colCode = { x: marginX + 9, w: 23 }
  const colDesc = { x: marginX + 32, w: 77.9 }
  const colUnit = { x: marginX + 109.9, w: 22 }
  const colQty = { x: marginX + 131.9, w: 14 }
  const colUnitPrice = { x: marginX + 145.9, w: 21 }
  const colSubtotal = { x: marginX + 166.9, w: 21 }

  // ------------------------------------------------------------------
  // 1. ENCABEZADO CORPORATIVO (Página 1)
  // ------------------------------------------------------------------
  // Franja superior delgada de marca
  doc.setFillColor(...BRAND)
  doc.rect(0, 0, pageW, 3.5, "F")
  doc.setFillColor(...ACCENT)
  doc.rect(pageW * 0.68, 0, pageW * 0.32, 3.5, "F")

  // Banda principal de membrete
  doc.setFillColor(...NAVY)
  doc.rect(0, 3.5, pageW, 34, "F")

  // Izquierda: Datos de Pinturas Tecnicolor
  doc.setTextColor(255, 255, 255)
  doc.setFont("helvetica", "bold")
  doc.setFontSize(17)
  doc.text((company.companyName || "PINTURAS TECNICOLOR").toUpperCase(), marginX, 14.5)

  doc.setTextColor(147, 197, 253) // Blue 300
  doc.setFont("helvetica", "bold")
  doc.setFontSize(8.5)
  doc.text((company.division || "DIVISIÓN INSTITUCIONAL Y PROYECTOS ESPECIALES").toUpperCase(), marginX, 19.8)

  doc.setTextColor(203, 213, 225)
  doc.setFont("helvetica", "normal")
  doc.setFontSize(7.5)
  const fiscalParts = [
    company.nit ? `NIT: ${company.nit}` : null,
    company.nrc ? `NRC: ${company.nrc}` : null,
  ].filter(Boolean)
  const contactParts = [
    company.address || "San Salvador, El Salvador",
    company.phone ? `Tel: ${company.phone}` : null,
    company.email || null,
  ].filter(Boolean)

  if (fiscalParts.length > 0) {
    doc.text(fiscalParts.join("   •   "), marginX, 25.2)
    doc.text(contactParts.join("   •   ").slice(0, 95), marginX, 29.8)
    if (company.giro) {
      doc.setTextColor(148, 163, 184)
      doc.text(`Giro: ${company.giro.slice(0, 88)}`, marginX, 34.2)
    }
  } else {
    doc.text(contactParts.join("   •   ").slice(0, 95), marginX, 26)
    if (company.giro) {
      doc.setTextColor(148, 163, 184)
      doc.text(company.giro.slice(0, 90), marginX, 31)
    }
  }

  // Derecha: Recuadro oficial de Cotización
  const badgeW = 58
  const badgeX = pageW - marginX - badgeW
  doc.setFillColor(255, 255, 255)
  doc.roundedRect(badgeX, 8.5, badgeW, 24, 2, 2, "F")

  doc.setFillColor(...BRAND)
  doc.roundedRect(badgeX, 8.5, badgeW, 7.5, 2, 2, "F")
  doc.rect(badgeX, 13.5, badgeW, 2.5, "F")

  doc.setTextColor(255, 255, 255)
  doc.setFont("helvetica", "bold")
  doc.setFontSize(8.5)
  doc.text("COTIZACIÓN FORMAL", badgeX + badgeW / 2, 13.5, { align: "center" })

  doc.setTextColor(...NAVY)
  doc.setFont("helvetica", "bold")
  doc.setFontSize(11)
  doc.text(data.quoteNumber || "COT-001", badgeX + badgeW / 2, 22, { align: "center" })

  doc.setTextColor(...SLATE_500)
  doc.setFont("helvetica", "normal")
  doc.setFontSize(7.5)
  doc.text(`Fecha: ${formatDisplayDate(data.quoteDate)}`, badgeX + badgeW / 2, 27.5, { align: "center" })
  doc.setFont("helvetica", "bold")
  doc.setTextColor(...BRAND)
  doc.text("PRECIOS EN USD ($) • IVA INCLUIDO", badgeX + badgeW / 2, 31.2, { align: "center" })

  // ------------------------------------------------------------------
  // 2. BLOQUE DE DATOS DEL CLIENTE Y PROCESO (Auto-altura sin cortes)
  // ------------------------------------------------------------------
  let y = 43.5
  const leftColW = 112
  const rightColX = marginX + leftColW + 6
  const rightColW = contentW - leftColW - 6

  const instLines = doc.splitTextToSize(data.institution || "CLIENTE INSTITUCIONAL", leftColW - 34)
  const contactLines = doc.splitTextToSize(data.contactName || "Departamento de Compras / UACI", leftColW - 34)
  const procLines = doc.splitTextToSize(data.referenceProcess || data.quoteNumber, leftColW - 34)

  const validityLines = doc.splitTextToSize(data.validityDays || "30 días calendario", rightColW - 24)
  const deliveryLines = doc.splitTextToSize(data.deliveryTime || "Inmediato", rightColW - 24)
  const paymentLines = doc.splitTextToSize(data.paymentTerms || "Crédito 30 días", rightColW - 24)

  const leftHeight = (instLines.length + contactLines.length + procLines.length) * 4.3 + 12
  const rightHeight = (validityLines.length + deliveryLines.length + paymentLines.length) * 4.3 + 12
  const clientBoxH = Math.max(26, leftHeight, rightHeight)

  doc.setFillColor(...SURFACE)
  doc.setDrawColor(...BORDER)
  doc.setLineWidth(0.35)
  doc.roundedRect(marginX, y, contentW, clientBoxH, 2, 2, "FD")

  // Separador vertical interno
  doc.setDrawColor(226, 232, 240)
  doc.line(marginX + leftColW + 2, y + 3, marginX + leftColW + 2, y + clientBoxH - 3)

  // Columna Izquierda: Cliente
  let ly = y + 6
  doc.setFontSize(8)
  doc.setFont("helvetica", "bold")
  doc.setTextColor(...SLATE_500)
  doc.text("SEÑORES:", marginX + 4, ly)
  doc.setTextColor(...NAVY)
  doc.text(instLines, marginX + 34, ly)
  ly += instLines.length * 4.3 + 2

  doc.setTextColor(...SLATE_500)
  doc.text("ATENCIÓN:", marginX + 4, ly)
  doc.setFont("helvetica", "normal")
  doc.setTextColor(...SLATE_700)
  doc.text(contactLines, marginX + 34, ly)
  ly += contactLines.length * 4.3 + 2

  doc.setFont("helvetica", "bold")
  doc.setTextColor(...SLATE_500)
  doc.text("REFERENCIA:", marginX + 4, ly)
  doc.setFont("helvetica", "normal")
  doc.setTextColor(...SLATE_700)
  doc.text(procLines, marginX + 34, ly)

  // Columna Derecha: Condiciones clave
  let ry = y + 6
  doc.setFont("helvetica", "bold")
  doc.setTextColor(...SLATE_500)
  doc.text("VALIDEZ:", rightColX, ry)
  doc.setFont("helvetica", "normal")
  doc.setTextColor(...NAVY)
  doc.text(validityLines, rightColX + 22, ry)
  ry += validityLines.length * 4.3 + 2

  doc.setFont("helvetica", "bold")
  doc.setTextColor(...SLATE_500)
  doc.text("ENTREGA:", rightColX, ry)
  doc.setFont("helvetica", "normal")
  doc.setTextColor(...NAVY)
  doc.text(deliveryLines, rightColX + 22, ry)
  ry += deliveryLines.length * 4.3 + 2

  doc.setFont("helvetica", "bold")
  doc.setTextColor(...SLATE_500)
  doc.text("PAGO:", rightColX, ry)
  doc.setFont("helvetica", "normal")
  doc.setTextColor(...NAVY)
  doc.text(paymentLines, rightColX + 22, ry)

  y += clientBoxH + 5

  // Saludo institucional breve
  doc.setFont("helvetica", "normal")
  doc.setFontSize(8.2)
  doc.setTextColor(...SLATE_700)
  doc.text(
    "Por medio de la presente sometemos a su amable consideración nuestra oferta económica de suministros conforme al siguiente detalle:",
    marginX,
    y
  )
  y += 4.5

  // ------------------------------------------------------------------
  // 3. TABLA FORMAL DE PRODUCTOS (con encabezado repetido en cada página)
  // ------------------------------------------------------------------
  const drawTableHeader = (topY: number): number => {
    doc.setFillColor(...NAVY)
    doc.rect(marginX, topY, contentW, 8, "F")
    doc.setTextColor(255, 255, 255)
    doc.setFont("helvetica", "bold")
    doc.setFontSize(7.8)

    const textY = topY + 5.2
    doc.text("N°", colNo.x + colNo.w / 2, textY, { align: "center" })
    doc.text("CÓDIGO / RENG.", colCode.x + 1.5, textY)
    doc.text("DESCRIPCIÓN TÉCNICA DEL PRODUCTO", colDesc.x + 1.5, textY)
    doc.text("UNIDAD", colUnit.x + colUnit.w / 2, textY, { align: "center" })
    doc.text("CANT.", colQty.x + colQty.w - 1.5, textY, { align: "right" })
    doc.text("P. UNIT. ($)", colUnitPrice.x + colUnitPrice.w - 1.5, textY, { align: "right" })
    doc.text("SUBTOTAL ($)", colSubtotal.x + colSubtotal.w - 1.5, textY, { align: "right" })

    return topY + 8
  }

  const drawContinuationHeader = () => {
    doc.setFillColor(...BRAND)
    doc.rect(0, 0, pageW, 2.5, "F")
    doc.setFont("helvetica", "bold")
    doc.setFontSize(9)
    doc.setTextColor(...NAVY)
    doc.text(`${company.companyName.toUpperCase()} — COTIZACIÓN ${data.quoteNumber}`, marginX, 11)
    doc.setFont("helvetica", "normal")
    doc.setFontSize(8)
    doc.setTextColor(...SLATE_500)
    doc.text((data.institution || "").slice(0, 55), pageW - marginX, 11, { align: "right" })
    doc.setDrawColor(...BORDER)
    doc.line(marginX, 13.5, pageW - marginX, 13.5)
  }

  y = drawTableHeader(y)

  const bottomLimitY = pageH - 22
  data.items.forEach((item, idx) => {
    doc.setFont("helvetica", "normal")
    doc.setFontSize(8)
    const descLines = doc.splitTextToSize(item.description || `Producto ${idx + 1}`, colDesc.w - 3)
    const codeLines = doc.splitTextToSize(item.code || `R-${idx + 1}`, colCode.w - 2.5)
    const unitLines = doc.splitTextToSize(item.unit || "Unidad", colUnit.w - 2)
    const maxLines = Math.max(descLines.length, codeLines.length, unitLines.length)
    const rowH = Math.max(7.5, maxLines * 4.1 + 3.2)

    if (y + rowH > bottomLimitY) {
      doc.addPage()
      drawContinuationHeader()
      y = drawTableHeader(17)
    }

    // Fondo alternado sutil
    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252)
      doc.rect(marginX, y, contentW, rowH, "F")
    }

    // Bordes finos de fila y laterales
    doc.setDrawColor(226, 232, 240)
    doc.setLineWidth(0.2)
    doc.rect(marginX, y, contentW, rowH, "S")

    const cellY = y + 4.8
    doc.setTextColor(...SLATE_500)
    doc.setFont("helvetica", "normal")
    doc.text(String(idx + 1), colNo.x + colNo.w / 2, cellY, { align: "center" })

    doc.setTextColor(...NAVY)
    doc.setFont("helvetica", "bold")
    doc.text(codeLines, colCode.x + 1.5, cellY)

    doc.setFont("helvetica", "normal")
    doc.setTextColor(...NAVY)
    doc.text(descLines, colDesc.x + 1.5, cellY)

    doc.setTextColor(...SLATE_700)
    doc.text(unitLines, colUnit.x + colUnit.w / 2, cellY, { align: "center" })

    doc.setFont("helvetica", "bold")
    doc.setTextColor(...NAVY)
    doc.text(String(item.quantity), colQty.x + colQty.w - 1.5, cellY, { align: "right" })

    doc.setFont("helvetica", "normal")
    doc.text(formatMoney(item.unitPrice), colUnitPrice.x + colUnitPrice.w - 1.5, cellY, { align: "right" })

    doc.setFont("helvetica", "bold")
    doc.setTextColor(...NAVY)
    doc.text(formatMoney(item.subtotal), colSubtotal.x + colSubtotal.w - 1.5, cellY, { align: "right" })

    y += rowH
  })

  // ------------------------------------------------------------------
  // 4. MONTO EN LETRAS + RESUMEN FISCAL Y CONDICIONES COMERCIALES
  // ------------------------------------------------------------------
  y += 5
  const summarySectionNeededH = 82
  if (y + summarySectionNeededH > pageH - 16) {
    doc.addPage()
    drawContinuationHeader()
    y = 20
  }

  // Banda de Monto en Letras (obligatorio / estándar en cotizaciones formales El Salvador)
  const amountInWords = numberToSpanishDollars(data.totals.totalCotizado)
  const wordsLines = doc.splitTextToSize(amountInWords, contentW - 8)
  const wordsBoxH = Math.max(8, wordsLines.length * 4.2 + 4)

  doc.setFillColor(239, 246, 255) // Blue 50
  doc.setDrawColor(191, 219, 254) // Blue 200
  doc.setLineWidth(0.3)
  doc.roundedRect(marginX, y, contentW, wordsBoxH, 1.5, 1.5, "FD")
  doc.setFont("helvetica", "bold")
  doc.setFontSize(7.6)
  doc.setTextColor(...BRAND)
  doc.text(wordsLines, marginX + 4, y + 4.8)

  y += wordsBoxH + 5

  // Bloque inferior dividido: Izquierda Condiciones (108 mm) | Derecha Totales (74 mm)
  const leftCondW = 108
  const rightTotW = contentW - leftCondW - 5
  const rightTotX = marginX + leftCondW + 5

  // Condiciones Comerciales
  const condLinesRaw = [
    `• Validez de la oferta: ${data.validityDays || "30 días calendario"}.`,
    `• Tiempo de entrega: ${data.deliveryTime || "A convenir"}.`,
    `• Condiciones de pago: ${data.paymentTerms || "Crédito 30 días"}.`,
    `• Régimen fiscal: Precios expresados en USD ($) con 13% de IVA incluido (El Salvador).`,
    ...(data.notes?.trim() ? [`• Observaciones / Garantía: ${data.notes.trim()}`] : []),
  ]
  const wrappedCondLines: string[] = []
  doc.setFont("helvetica", "normal")
  doc.setFontSize(7.6)
  condLinesRaw.forEach((line) => {
    const split = doc.splitTextToSize(line, leftCondW - 8)
    wrappedCondLines.push(...split)
  })
  const condBoxH = Math.max(30, wrappedCondLines.length * 4 + 11)
  const totBoxH = data.applyRetention1Pct ? 38 : 30
  const blockH = Math.max(condBoxH, totBoxH)

  doc.setFillColor(...SURFACE)
  doc.setDrawColor(...BORDER)
  doc.setLineWidth(0.3)
  doc.roundedRect(marginX, y, leftCondW, blockH, 2, 2, "FD")

  doc.setFont("helvetica", "bold")
  doc.setFontSize(8)
  doc.setTextColor(...NAVY)
  doc.text("CONDICIONES COMERCIALES Y GARANTÍA", marginX + 4, y + 6)
  doc.setDrawColor(226, 232, 240)
  doc.line(marginX + 4, y + 7.8, marginX + leftCondW - 4, y + 7.8)

  doc.setFont("helvetica", "normal")
  doc.setFontSize(7.6)
  doc.setTextColor(...SLATE_700)
  doc.text(wrappedCondLines, marginX + 4, y + 12)

  // Caja de Totales Fiscales (El Salvador 13% IVA)
  doc.setFillColor(255, 255, 255)
  doc.setDrawColor(...BORDER)
  doc.roundedRect(rightTotX, y, rightTotW, blockH, 2, 2, "FD")

  let ty = y + 6.5
  doc.setFont("helvetica", "normal")
  doc.setFontSize(8.2)
  doc.setTextColor(...SLATE_700)
  doc.text("Subtotal Gravado (s/IVA):", rightTotX + 4, ty)
  doc.setFont("helvetica", "bold")
  doc.setTextColor(...NAVY)
  doc.text(formatMoney(data.totals.subtotalSinIva), rightTotX + rightTotW - 4, ty, { align: "right" })

  ty += 6
  doc.setFont("helvetica", "normal")
  doc.setTextColor(...SLATE_700)
  doc.text("IVA (13% El Salvador):", rightTotX + 4, ty)
  doc.setFont("helvetica", "bold")
  doc.setTextColor(...NAVY)
  doc.text(formatMoney(data.totals.iva13), rightTotX + rightTotW - 4, ty, { align: "right" })

  if (data.applyRetention1Pct) {
    ty += 6
    doc.setFont("helvetica", "normal")
    doc.setTextColor(180, 83, 9) // Amber 700
    doc.text("(-) Retención IVA 1%:", rightTotX + 4, ty)
    doc.setFont("helvetica", "bold")
    doc.text(`-${formatMoney(data.totals.retencion1)}`, rightTotX + rightTotW - 4, ty, { align: "right" })

    ty += 5.5
    doc.setFont("helvetica", "normal")
    doc.setFontSize(7.5)
    doc.setTextColor(...SLATE_500)
    doc.text("Líquido a recibir:", rightTotX + 4, ty)
    doc.text(formatMoney(data.totals.liquidoRecibir), rightTotX + rightTotW - 4, ty, { align: "right" })
  }

  // Banda inferior destacada TOTAL OFERTA
  const totalBannerH = 10
  const totalBannerY = y + blockH - totalBannerH
  doc.setFillColor(...NAVY)
  doc.roundedRect(rightTotX, totalBannerY, rightTotW, totalBannerH, 2, 2, "F")
  doc.rect(rightTotX, totalBannerY, rightTotW, 3, "F")

  doc.setTextColor(255, 255, 255)
  doc.setFont("helvetica", "bold")
  doc.setFontSize(9.5)
  doc.text("TOTAL OFERTA:", rightTotX + 4, totalBannerY + 6.5)
  doc.setTextColor(110, 231, 183) // Emerald 300
  doc.setFontSize(11)
  doc.text(formatMoney(data.totals.totalCotizado), rightTotX + rightTotW - 4, totalBannerY + 6.7, { align: "right" })

  // ------------------------------------------------------------------
  // 5. BLOQUE FORMAL DE FIRMAS Y SELLOS
  // ------------------------------------------------------------------
  let signY = y + blockH + 26
  if (signY > pageH - 24) {
    doc.addPage()
    drawContinuationHeader()
    signY = 55
  }

  const sigLineW = 68
  const leftSigCenter = marginX + 42
  const rightSigCenter = pageW - marginX - 42

  doc.setDrawColor(...SLATE_500)
  doc.setLineWidth(0.35)
  doc.line(leftSigCenter - sigLineW / 2, signY, leftSigCenter + sigLineW / 2, signY)
  doc.line(rightSigCenter - sigLineW / 2, signY, rightSigCenter + sigLineW / 2, signY)

  doc.setFont("helvetica", "bold")
  doc.setFontSize(8.5)
  doc.setTextColor(...NAVY)
  doc.text(company.executiveName || "Gerencia de Ventas Institucionales", leftSigCenter, signY + 5, { align: "center" })
  doc.text("Aceptación del Cliente / Institución", rightSigCenter, signY + 5, { align: "center" })

  doc.setFont("helvetica", "normal")
  doc.setFontSize(7.5)
  doc.setTextColor(...SLATE_500)
  doc.text(
    `${company.executiveRole || "Firma Autorizada y Sello"} • ${company.companyName}`,
    leftSigCenter,
    signY + 9.2,
    { align: "center" }
  )
  doc.text("Nombre, Cargo, Fecha y Sello de Recepción", rightSigCenter, signY + 9.2, { align: "center" })

  // ------------------------------------------------------------------
  // 6. PIE DE PÁGINA EN TODAS LAS PÁGINAS
  // ------------------------------------------------------------------
  const totalPages = doc.getNumberOfPages()
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p)
    doc.setDrawColor(226, 232, 240)
    doc.setLineWidth(0.25)
    doc.line(marginX, pageH - 13, pageW - marginX, pageH - 13)

    doc.setFont("helvetica", "normal")
    doc.setFontSize(7)
    doc.setTextColor(...SLATE_500)
    doc.text(
      `${company.companyName} • ${company.division} • Cotización ${data.quoteNumber}`,
      marginX,
      pageH - 8.5
    )
    doc.text(`Página ${p} de ${totalPages}`, pageW - marginX, pageH - 8.5, { align: "right" })
  }

  const safeClient = (data.institution || "Cliente")
    .replace(/[^a-zA-Z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "_")
    .slice(0, 28)

  doc.save(`Cotizacion_${data.quoteNumber}_${safeClient || "Institucional"}.pdf`)
}
