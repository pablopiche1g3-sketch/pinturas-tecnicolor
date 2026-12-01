
"use client"

import * as React from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { 
  LayoutDashboard, 
  Users, 
  Truck, 
  Zap, 
  History, 
  ChevronLeft, 
  ChevronRight,
  Palette,
  Package,
  Menu,
  ShieldCheck,
  CalendarDays,
  Calculator
} from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { ThemeToggle } from "@/components/ThemeToggle"
import { Sheet, SheetContent, SheetTrigger, SheetTitle } from "@/components/ui/sheet"
import { useIsMobile } from "@/hooks/use-mobile"
import { useFirestore } from "@/firebase"
import { useLedgerStore } from "@/lib/store"

const navItems = [
  { label: "Panel de Control", icon: LayoutDashboard, href: "/" },
  { label: "Institucional", icon: Zap, href: "/institutional", highlight: true },
  { label: "Cotizador", icon: Calculator, href: "/quotations" },
  { label: "Inventario Global", icon: Package, href: "/inventory" },
  { label: "Calendario", icon: CalendarDays, href: "/calendar" },
  { label: "Proveedores", icon: Truck, href: "/suppliers" },
  { label: "Clientes", icon: Users, href: "/customers" },
  { label: "Libro Mayor", icon: History, href: "/ledger" },
]

export function AppLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const isMobile = useIsMobile()
  const [isCollapsed, setIsCollapsed] = React.useState(false)
  const [isMobileMenuOpen, setIsMobileMenuOpen] = React.useState(false)
  
  const db = useFirestore()
  const { initListeners } = useLedgerStore()

  // Sincronización en tiempo real con Firestore sin requerir Auth
  React.useEffect(() => {
    if (db) {
      const unsub = initListeners(db)
      return () => unsub()
    }
  }, [db, initListeners])

  const getPageTitle = (path: string) => {
    switch (path) {
      case "/": return "Panel de Control";
      case "/institutional": return "Gestión Institucional";
      case "/quotations": return "Cotizador Institucional";
      case "/inventory": return "Inventario de Excedentes";
      case "/calendar": return "Calendario y Notas";
      case "/suppliers": return "Directorio de Proveedores";
      case "/customers": return "Directorio de Clientes";
      case "/ledger": return "Libro de Transacciones";
      default: return "Tecnicolor Institucional";
    }
  }

  const NavContent = () => (
    <nav className="flex-1 space-y-1 p-4">
      {navItems.map((item) => (
        <Link key={item.href} href={item.href} onClick={() => setIsMobileMenuOpen(false)}>
          <div
            className={cn(
              "group flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium transition-all cursor-pointer",
              pathname === item.href 
                ? "bg-primary/10 text-primary shadow-sm ring-1 ring-primary/20" 
                : "text-muted-foreground hover:bg-accent hover:text-foreground",
              item.highlight && pathname !== item.href && "bg-accent/50 text-foreground"
            )}
          >
            <item.icon className={cn(
              "h-5 w-5 shrink-0 transition-colors",
              pathname === item.href ? "text-primary" : "text-muted-foreground group-hover:text-foreground"
            )} />
            {(!isCollapsed || isMobile) && <span>{item.label}</span>}
          </div>
        </Link>
      ))}
    </nav>
  )

  return (
    <div className="flex min-h-screen bg-background font-body text-foreground no-print-layout print:bg-white print:text-black">
      {!isMobile && (
        <aside 
          className={cn(
            "relative z-40 flex flex-col border-r bg-card transition-all duration-300 ease-in-out shadow-sm h-screen sticky top-0 print:hidden",
            isCollapsed ? "w-16" : "w-56"
          )}
        >
          <div className="flex h-14 items-center justify-between px-4 border-b">
            {!isCollapsed && (
              <div className="flex items-center gap-2.5">
                <div className="h-8 w-8 rounded-xl bg-gradient-to-br from-primary to-accent flex items-center justify-center shadow-md shadow-primary/20">
                  <Palette className="h-4 w-4 text-primary-foreground" />
                </div>
                <div className="flex flex-col leading-none">
                  <span className="font-headline font-bold text-base tracking-tight text-foreground">Tecnicolor</span>
                  <span className="text-[9px] font-bold text-primary uppercase tracking-widest">Institucional</span>
                </div>
              </div>
            )}
            {isCollapsed && (
              <div className="h-8 w-8 mx-auto rounded-xl bg-gradient-to-br from-primary to-accent flex items-center justify-center shadow-md shadow-primary/20">
                  <Palette className="h-4 w-4 text-primary-foreground" />
              </div>
            )}
            <Button 
              variant="ghost" 
              size="icon" 
              className="absolute -right-3.5 top-11 h-7 w-7 rounded-full border bg-card shadow-md hidden md:flex hover:bg-accent"
              onClick={() => setIsCollapsed(!isCollapsed)}
            >
              {isCollapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronLeft className="h-3.5 w-3.5" />}
            </Button>
          </div>
          <NavContent />
          <div className="p-3 border-t mt-auto">
            {!isCollapsed && (
              <Button 
                variant="outline" 
                size="sm"
                className="w-full h-8 flex items-center gap-2 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                onClick={async () => {
                  const { getAuth, signOut } = await import('firebase/auth');
                  const auth = getAuth();
                  await signOut(auth);
                }}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span className="text-[11px] font-bold uppercase">Cerrar Sesión</span>
              </Button>
            )}
          </div>
        </aside>
      )}

      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b bg-background/85 px-4 md:px-6 backdrop-blur-md print:hidden">
          <div className="flex items-center gap-3">
            {isMobile && (
              <Sheet open={isMobileMenuOpen} onOpenChange={setIsMobileMenuOpen}>
                <SheetTrigger asChild>
                  <Button variant="ghost" size="icon" className="md:hidden h-8 w-8">
                    <Menu className="h-5 w-5" />
                  </Button>
                </SheetTrigger>
                <SheetContent side="left" className="w-64 p-0">
                  <div className="h-14 flex items-center gap-2.5 px-4 border-b">
                    <div className="h-8 w-8 rounded-xl bg-gradient-to-br from-primary to-accent flex items-center justify-center shadow-md">
                      <Palette className="h-4 w-4 text-primary-foreground" />
                    </div>
                    <SheetTitle className="font-headline font-bold text-base">Tecnicolor</SheetTitle>
                  </div>
                  <NavContent />
                </SheetContent>
              </Sheet>
            )}
            <h2 className="font-headline text-base md:text-xl font-bold tracking-tight text-foreground truncate max-w-[200px] md:max-w-none">
              {getPageTitle(pathname)}
            </h2>
          </div>
          <div className="flex items-center gap-2 md:gap-3">
            <ThemeToggle />
          </div>
        </header>

        <main className="flex-1 px-3 py-4 md:px-6 md:py-5 max-w-[1720px] mx-auto w-full print:p-0 print:max-w-none">
          {children}
        </main>
      </div>
    </div>
  )
}
