import { useEffect, useEffectEvent, useState, type ComponentType, type SVGProps } from 'react'
import './App.css'
import { BrandLogo } from './components/brand/BrandLogo'
import { IconBack, IconBulk, IconChart, IconHome, IconKey, IconList, IconLogout, IconRegister, IconScan, IconSearch, IconSettings, IconTasks } from './components/icons'
import { ChinaView } from './views/ChinaView'
import { DispatchesView } from './views/DispatchesView'
import { DispatchView } from './views/DispatchView'
import { OrderView } from './views/OrderView'
import { QuoteView } from './views/QuoteView'
import { ReceiveView } from './views/ReceiveView'
import { CHINA_RECEPTION } from './lib/features'
import { SalesView } from './views/SalesView'
import { LogoutDialog } from './components/LogoutDialog'
import { forgetView, lastView, onOpenView, rememberView, takeLaunchView, type LaunchView } from './pwa/launchView'
import { PwaBanners } from './pwa/PwaBanners'
import { releasePushOnLogout, setPushLinked, syncPushOnLogin } from './pwa/push'
import { localBlockers, useUnsavedWork } from './pwa/workGuard'
import { initialsOf } from './lib/format'
import { useRegistrationQueue } from './lib/registrationQueue'
import type { TaskSummary } from './lib/tasks'
import { useLoad } from './lib/useLoad'
import { useViewHistory } from './lib/viewHistory'
import { canDispatch, canOperate, canSell, hasCostAccess, operatesAccessories, roleLabel, useSession } from './session/session-context'
import { AdminView } from './views/AdminView'
import { BulkReadView, type BulkChips } from './views/BulkReadView'
import { ViewErrorBoundary } from './components/ViewErrorBoundary'
import { RequestUpdatesNotice } from './components/RequestUpdatesNotice'
import { useRequestUpdates } from './lib/requestUpdates'
import { BundleDetailView } from './views/BundleDetailView'
import { BundlesView } from './views/BundlesView'
import { HomeView } from './views/HomeView'
import { LoginView } from './views/LoginView'
import { FindChipView } from './views/FindChipView'
import { LookupView } from './views/LookupView'
import type { View } from './views/navigation'
import { RegisterBundleView } from './views/RegisterBundleView'
import { SummaryView } from './views/SummaryView'
import { TasksView } from './views/TasksView'
import { BillingView } from './views/BillingView'
import { MaterialRequestsView } from './views/MaterialRequestsView'
import { MaterialRequestView } from './views/MaterialRequestView'
import { AccessoriesView } from './views/AccessoriesView'
import { BasketRegisterView } from './views/BasketRegisterView'
import { BasketView } from './views/BasketView'
import { AccessoryVoucherFormView } from './views/AccessoryVoucherFormView'
import { AccessoryVouchersView, AccessoryVoucherView } from './views/AccessoryVouchersView'
import { ReturnFormView } from './views/ReturnFormView'
import { ReturnView } from './views/ReturnView'
import { ChangePasswordView } from './views/ChangePasswordView'
import { PackingListDetailView, PackingListsView } from './views/PackingListView'

function App() {
  const { user } = useSession()
  return (
    <>
      {/* Connection and new-version notices, also on the login screen. */}
      <PwaBanners />
      {/* Remount on user change so no state survives a logout/login. */}
      {/* With the initial password (ID number), only changing it. */}
      {!user ? (
        <LoginView />
      ) : user.mustChangePassword ? (
        <ChangePasswordView forced key={user.id} />
      ) : user.role === 'CHINA_OPERATOR' ? (
        <ChinaWorkspace key={user.id} />
      ) : (
        <Workspace key={user.id} />
      )}
    </>
  )
}

interface NavTab {
  name: Exclude<View['name'], 'bundle' | 'quote' | 'order' | 'dispatch' | 'basket' | 'basketNew' | 'voucher' | 'voucherNew' | 'return' | 'returnNew' | 'password' | 'packingList'>
  label: string
  short: string
  icon: ComponentType<SVGProps<SVGSVGElement>>
  bottom?: false
}


// Supplier operator in China: one screen (English), no internal menus.
function ChinaWorkspace() {
  const { user, logout } = useSession()
  return (
    <div className="china-shell">
      <header className="topbar china-topbar">
        <span className="topbar-brand">
          <BrandLogo className="topbar-logo" variant="minimal" tone="negative" title="WeTracking" />
          <span className="topbar-client">
            <small>Solualuminios</small>
            <strong>China</strong>
          </span>
        </span>
        <div className="topbar-user">
          <span className="topbar-user-text">
            <strong>{user?.name}</strong>
            <small>Supplier operator</small>
          </span>
          <button type="button" className="icon-button" aria-label="Sign out" title="Sign out" onClick={() => logout()}>
            <IconLogout />
          </button>
        </div>
      </header>
      <main className="content">
        <ChinaView />
      </main>
    </div>
  )
}

const VIEW_LABELS: Record<LaunchView, string> = {
  home: 'Inicio',
  receive: 'Recepción China',
  sales: 'Ventas',
  dispatches: 'Despachos',
  register: 'Registrar paquete',
  lookup: 'Consultar chip',
  bulk: 'Lectura masiva',
  find: 'Buscar chip',
  packingLists: 'Packing list',
  bundles: 'Paquetes',
  summary: 'Resumen',
  tasks: 'Tareas',
  admin: 'Administración',
  accessories: 'Canastas de accesorios',
  vouchers: 'Comprobantes de accesorios',
}

function Workspace() {
  const { user, logout, request } = useSession()
  const operator = canOperate(user?.role)
  // Billing role: its orders to invoice and its tasks, nothing else.
  const billing = user?.role === 'BILLING'
  // Accessories role: its baskets, vouchers and tasks only
  // (docs/bitacora.md#canastas-de-accesorios). The administrator and «Ventas y accesorios»
  // also open those screens.
  const accessories = user?.role === 'ACCESSORIES'
  const accessoryScreens = user?.role === 'ADMIN' || operatesAccessories(user)
  // Pending registration list (not saved yet), shared by the register view,
  // the menu badge and the logout prompt.
  const queue = useRegistrationQueue(user?.id ?? 'anonymous')
  const pending = queue.items.length
  const [logoutPrompt, setLogoutPrompt] = useState(false)
  // Bulk reading session: survives navigation (e.g. opening a bundle), not
  // the logout (Workspace remounts per user).
  const [bulkChips, setBulkChips] = useState<BulkChips>(() => new Map())

  // Closing or reloading the tab with unsaved bundles asks for confirmation.
  useEffect(() => {
    if (pending === 0) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [pending])

  // Pending tasks for the menu badge, refreshed every minute.
  const taskSummary = useLoad<TaskSummary>('/tasks/summary')
  const { reload: reloadTaskSummary } = taskSummary
  useEffect(() => {
    const id = window.setInterval(reloadTaskSummary, 60_000)
    return () => window.clearInterval(id)
  }, [reloadTaskSummary])
  const openTasks = taskSummary.data?.pending ?? 0
  // Answers of an administrator to this user's requests not seen yet.
  const requestUpdates = useRequestUpdates(canSell(user?.role))
  const newAnswers = requestUpdates.data?.count ?? 0

  // Views this user may open from a URL, a shortcut or a notification.
  const allowed = (name: LaunchView) =>
    (!billing || name === 'home' || name === 'tasks') &&
    (!accessories || ['home', 'tasks', 'accessories', 'vouchers', 'sales', 'dispatches'].includes(name)) &&
    ((name !== 'accessories' && name !== 'vouchers') || accessoryScreens) &&
    (name !== 'register' || operator) &&
    (name !== 'receive' || (operator && CHINA_RECEPTION)) &&
    (name !== 'sales' || canSell(user?.role)) &&
    (name !== 'dispatches' || canDispatch(user?.role)) &&
    (name !== 'admin' || user?.role === 'ADMIN')
  const [view, setView] = useState<View>(() => {
    // A shortcut or notification first; otherwise, after a reload, the
    // section this tab was on.
    const launch = takeLaunchView() ?? lastView(user?.id ?? '')
    return { name: launch && allowed(launch) ? launch : 'home' }
  })
  useEffect(() => rememberView(user?.id ?? '', view.name), [user?.id, view.name])
  // A notification asked for a view while there is work in progress: offered
  // instead of navigating (changing view could interrupt a reading or a form).
  const [viewRequest, setViewRequest] = useState<LaunchView | null>(null)

  // Work that a reload (app update) would lose; see pwa/workGuard.ts.
  useUnsavedWork(pending > 0 ? `Lista de registro con ${pending} ${pending === 1 ? 'paquete' : 'paquetes'} sin guardar` : null)
  useUnsavedWork(bulkChips.size > 0 ? `Lectura masiva con ${bulkChips.size} chips en pantalla` : null)

  // This device's notifications: a subscription left by another account is
  // dropped here, so this account never receives someone else's notices.
  useEffect(() => {
    let active = true
    syncPushOnLogin(request)
      .then((linked) => active && setPushLinked(linked))
      .catch(() => active && setPushLinked(null))
    return () => {
      active = false
      setPushLinked(null)
    }
  }, [request])

  // Logging out unlinks this device's notifications from the account first.
  const [loggingOut, setLoggingOut] = useState(false)
  const endSession = () => {
    if (loggingOut) return
    setLoggingOut(true)
    forgetView()
    void releasePushOnLogout(request).finally(() => logout())
  }
  const requestLogout = () => (pending > 0 ? setLogoutPrompt(true) : endSession())
  // Remount register/bundles when they receive initial values (EPC, filters).
  const [remountKey, setRemountKey] = useState(0)

  const show = (next: View) => {
    if (next.name === 'register' || next.name === 'bundles') setRemountKey((k) => k + 1)
    setView(next)
    setViewRequest(null)
    window.scrollTo({ top: 0 })
  }
  const { visit: navigate, back } = useViewHistory(user?.id ?? '', view, show)

  // Notification clicked while the app is open.
  const openRequested = useEffectEvent((name: LaunchView) => {
    if (!allowed(name)) return
    if (localBlockers().length > 0) setViewRequest(name)
    else navigate({ name })
  })
  useEffect(() => onOpenView((name) => openRequested(name)), [])

  const tabs: NavTab[] = accessories
    ? [
        { name: 'home', label: 'Inicio', short: 'Inicio', icon: IconHome },
        { name: 'accessories', label: 'Canastas', short: 'Canastas', icon: IconScan },
        { name: 'vouchers', label: 'Comprobantes', short: 'Comprobantes', icon: IconList },
        { name: 'tasks', label: 'Tareas', short: 'Tareas', icon: IconTasks },
        // Counter sales of accessories and their dispatches.
        { name: 'sales', label: 'Ventas de mostrador', short: 'Ventas', icon: IconChart, bottom: false },
        { name: 'dispatches', label: 'Despachos', short: 'Despachos', icon: IconList, bottom: false },
      ]
    : billing
    ? [
        { name: 'home', label: 'Inicio', short: 'Inicio', icon: IconHome },
        { name: 'billing', label: 'Facturación', short: 'Facturación', icon: IconList },
        { name: 'tasks', label: 'Tareas', short: 'Tareas', icon: IconTasks },
      ]
    : [
    { name: 'home', label: 'Inicio', short: 'Inicio', icon: IconHome },
    ...(operator ? [{ name: 'register' as const, label: 'Registrar paquete', short: 'Registrar', icon: IconRegister }] : []),
    { name: 'lookup', label: 'Consultar chip', short: 'Chip', icon: IconScan },
    // Not in the phone bottom bar (already full): reached from Inicio and
    // from "Consultar chip".
    { name: 'bulk', label: 'Lectura masiva', short: 'Masiva', icon: IconBulk, bottom: false },
    { name: 'find', label: 'Buscar chip', short: 'Buscar', icon: IconSearch, bottom: false },
    ...(operator ? [{ name: 'packingLists' as const, label: 'Packing list', short: 'Packing', icon: IconList, bottom: false as const }] : []),
    { name: 'bundles', label: 'Paquetes', short: 'Paquetes', icon: IconList },
    { name: 'summary', label: 'Resumen', short: 'Resumen', icon: IconChart },
    { name: 'tasks', label: 'Tareas', short: 'Tareas', icon: IconTasks },
    ...(canSell(user?.role) ? [{ name: 'sales' as const, label: 'Ventas', short: 'Ventas', icon: IconChart, bottom: false as const }] : []),
    ...(canDispatch(user?.role) ? [{ name: 'dispatches' as const, label: 'Despachos', short: 'Despachos', icon: IconList, bottom: false as const }] : []),
    ...(user && ['ADMIN', 'SALES', 'WAREHOUSE'].includes(user.role)
      ? [{ name: 'requests' as const, label: 'Solicitudes a bodega', short: 'Solicitudes', icon: IconList, bottom: false as const }]
      : []),
    ...(operator && CHINA_RECEPTION ? [{ name: 'receive' as const, label: 'Recepción China', short: 'Recepción', icon: IconScan, bottom: false as const }] : []),
    ...(accessoryScreens && !accessories ? [{ name: 'accessories' as const, label: 'Accesorios', short: 'Accesorios', icon: IconScan, bottom: false as const }] : []),
    // UI hint only: the API enforces ADMIN on every admin endpoint.
    ...(user?.role === 'ADMIN' ? [{ name: 'admin' as const, label: 'Administración', short: 'Admin', icon: IconSettings }] : []),
  ]
  // The bundle detail belongs to the section the user came from; highlight lookup.
  const current =
    view.name === 'bundle'
      ? 'lookup'
      : view.name === 'packingList'
        ? 'packingLists'
      : view.name === 'order' && billing
        ? 'billing'
        : view.name === 'quote' || view.name === 'order' || view.name === 'returnNew' || (view.name === 'return' && canSell(user?.role))
          ? 'sales'
          : view.name === 'return'
            ? 'tasks'
          : view.name === 'dispatch'
            ? 'dispatches'
            : view.name === 'basket' || view.name === 'basketNew' || view.name === 'voucherNew'
              ? 'accessories'
              : view.name === 'voucher'
                ? accessories
                  ? 'vouchers'
                  : 'accessories'
                : view.name === 'vouchers' && !accessories
                  ? 'accessories'
                  : view.name

  const navButtons = (variant: 'side' | 'bottom' | 'top') =>
    tabs.filter((tab) => variant !== 'bottom' || tab.bottom !== false).map((tab) => {
      const Icon = tab.icon
      const active = current === tab.name
      return (
        <button
          key={tab.name}
          type="button"
          className={`nav-${variant}-item${active ? ' active' : ''}`}
          aria-current={active ? 'page' : undefined}
          onClick={() => navigate({ name: tab.name })}
        >
          <Icon />
          <span>{variant === 'bottom' ? tab.short : tab.label}</span>
          {tab.name === 'register' && pending > 0 ? (
            <span className="nav-badge" title={`${pending} paquetes sin guardar`}>
              {pending}
              <span className="sr-only"> sin guardar</span>
            </span>
          ) : null}
          {tab.name === 'sales' && newAnswers > 0 ? (
            <span className="nav-badge nav-badge-info" title={`${newAnswers} respuestas nuevas a tus solicitudes`}>
              {newAnswers}
              <span className="sr-only"> respuestas nuevas</span>
            </span>
          ) : null}
          {tab.name === 'tasks' && openTasks > 0 ? (
            <span className="nav-badge nav-badge-info" title={`${openTasks} tareas pendientes`}>
              {openTasks}
              <span className="sr-only"> pendientes</span>
            </span>
          ) : null}
        </button>
      )
    })

  return (
    <div className="shell">
      <aside className="sidebar" aria-label="Navegación principal">
        <button type="button" className="sidebar-brand" onClick={() => navigate({ name: 'home' })} aria-label="WeTracking · Ir al inicio">
          <BrandLogo variant="full" tone="negative" title="WeTracking" />
        </button>
        <div className="sidebar-client">
          <small>Inventario</small>
          <strong>Solualuminios</strong>
        </div>
        <nav className="nav-side">{navButtons('side')}</nav>
        {/* Who is signed in (name, user name, role: one line each, cut with
            «…» when long) and two labelled actions below. */}
        <div className="sidebar-user">
          <div className="sidebar-user-id" title={user ? `${user.name} · ${user.username} · ${roleLabel(user)}` : undefined}>
            <span className="avatar" aria-hidden="true">{initialsOf(user?.name ?? '')}</span>
            <span className="sidebar-user-text">
              <strong>{user?.name}</strong>
              <small>{user?.username}</small>
              <small className="sidebar-user-role">{user ? roleLabel(user) : ''}</small>
            </span>
          </div>
          <div className="sidebar-user-actions">
            <button type="button" className="sidebar-user-action" onClick={() => navigate({ name: 'password' })}>
              <IconKey />
              Contraseña
            </button>
            <button type="button" className="sidebar-user-action" onClick={requestLogout}>
              <IconLogout />
              Salir
            </button>
          </div>
        </div>
      </aside>

      <header className="topbar">
        <button type="button" className="topbar-brand" onClick={() => navigate({ name: 'home' })} aria-label="WeTracking · Ir al inicio">
          <BrandLogo className="topbar-logo" variant="minimal" tone="negative" title="WeTracking" />
          <BrandLogo className="topbar-mark" variant="mark" tone="negative" title="WeTracking" />
          <span className="topbar-client">
            <small>Inventario</small>
            <strong>Solualuminios</strong>
          </span>
        </button>
        <div className="topbar-user">
          <span className="topbar-user-text">
            <strong>{user?.name}</strong>
            <small>{user ? roleLabel(user) : ''}</small>
          </span>
          <span className="avatar" aria-hidden="true">{initialsOf(user?.name ?? '')}</span>
          <button type="button" className="icon-button" aria-label="Cambiar mi contraseña" title="Cambiar mi contraseña" onClick={() => navigate({ name: 'password' })}>
            <IconKey />
          </button>
          <button type="button" className="icon-button" aria-label="Cerrar sesión" title="Cerrar sesión" onClick={requestLogout}>
            <IconLogout />
          </button>
        </div>
        <nav className="nav-top" aria-label="Secciones">{navButtons('top')}</nav>
      </header>

      <main className="content">
        {/* Every page but Inicio, where the app starts. */}
        {view.name !== 'home' ? (
          <button type="button" className="back-button" onClick={back}>
            <IconBack />
            Atrás
          </button>
        ) : null}
        {viewRequest ? (
          <div className="notice notice-info view-request" role="status">
            Te llegó un aviso para <strong>{VIEW_LABELS[viewRequest]}</strong>. Ábrelo cuando termines lo que estás haciendo.{' '}
            <button type="button" className="link" onClick={() => navigate({ name: viewRequest })}>
              Abrir ahora
            </button>{' '}
            <button type="button" className="link" onClick={() => setViewRequest(null)}>
              Cerrar
            </button>
          </div>
        ) : null}
        <ViewErrorBoundary key={viewKey(view)} onHome={() => navigate({ name: 'home' })}>
        {view.name === 'home' ? (
          <RequestUpdatesNotice updates={requestUpdates.data} onOpen={(id) => navigate({ name: 'quote', id })} />
        ) : null}
        {view.name === 'home' ? (
          <HomeView
            name={user?.name ?? ''}
            operator={operator}
            admin={user?.role === 'ADMIN'}
            seller={canSell(user?.role)}
            dispatcher={canDispatch(user?.role)}
            billing={billing}
            accessories={accessories}
            pendingQueue={pending}
            openTasks={openTasks}
            navigate={navigate}
          />
        ) : null}
        {view.name === 'register' ? (
          <RegisterBundleView key={remountKey} initialEpc={view.epc} initialChip={view.chip} navigate={navigate} queue={queue} />
        ) : null}
        {view.name === 'lookup' ? <LookupView navigate={navigate} /> : null}
        {view.name === 'bulk' ? <BulkReadView navigate={navigate} chips={bulkChips} setChips={setBulkChips} /> : null}
        {view.name === 'find' ? <FindChipView key={view.epc ?? ''} navigate={navigate} initialEpc={view.epc} /> : null}
        {view.name === 'bundles' ? (
          <BundlesView key={remountKey} navigate={navigate} initialCatalog={view.catalog} />
        ) : null}
        {view.name === 'summary' ? <SummaryView navigate={navigate} /> : null}
        {view.name === 'packingLists' && operator ? <PackingListsView navigate={navigate} /> : null}
        {view.name === 'packingList' && operator ? <PackingListDetailView key={view.id} id={view.id} warnings={view.warnings} navigate={navigate} /> : null}
        {view.name === 'tasks' ? (
          <TasksView
            onChanged={reloadTaskSummary}
            onOpenDispatch={(id) => navigate({ name: 'dispatch', id })}
            onOpenQuote={(id) => navigate({ name: 'quote', id })}
            onOpenRequest={(id) => navigate({ name: 'request', id })}
            onOpenOrder={(id) => navigate({ name: 'order', id })}
            onOpenVoucher={accessoryScreens ? (id) => navigate({ name: 'voucher', id }) : undefined}
            onOpenPricing={hasCostAccess(user) ? (purchaseId) => navigate({ name: 'admin', section: 'pricing', purchaseId }) : undefined}
            onOpenReturn={(id) => navigate({ name: 'return', id })}
          />
        ) : null}
        {view.name === 'billing' && billing ? <BillingView navigate={navigate} /> : null}
        {accessoryScreens ? (
          <>
            {view.name === 'accessories' ? <AccessoriesView navigate={navigate} /> : null}
            {view.name === 'basketNew' ? <BasketRegisterView key={view.epc ?? ''} initialEpc={view.epc} navigate={navigate} /> : null}
            {view.name === 'basket' ? <BasketView key={view.id} id={view.id} navigate={navigate} /> : null}
            {view.name === 'voucherNew' ? <AccessoryVoucherFormView key={view.kind} kind={view.kind} navigate={navigate} /> : null}
            {view.name === 'vouchers' ? <AccessoryVouchersView navigate={navigate} /> : null}
            {view.name === 'voucher' ? <AccessoryVoucherView key={view.id} id={view.id} navigate={navigate} /> : null}
          </>
        ) : null}
        {view.name === 'requests' ? <MaterialRequestsView navigate={navigate} /> : null}
        {view.name === 'request' ? <MaterialRequestView key={view.id ?? 'new'} id={view.id} navigate={navigate} /> : null}
        {view.name === 'receive' && operator && CHINA_RECEPTION ? <ReceiveView navigate={navigate} /> : null}
        {view.name === 'sales' && canSell(user?.role) ? <SalesView key={view.tab ?? 'quotes'} navigate={navigate} initialTab={view.tab} /> : null}
        {view.name === 'quote' ? <QuoteView key={view.id ?? 'new'} id={view.id} navigate={navigate} /> : null}
        {view.name === 'order' ? <OrderView key={view.id} id={view.id} navigate={navigate} onChanged={reloadTaskSummary} /> : null}
        {view.name === 'return' ? <ReturnView key={view.id} id={view.id} navigate={navigate} onChanged={reloadTaskSummary} /> : null}
        {view.name === 'returnNew' && canSell(user?.role) ? <ReturnFormView key={view.orderId} orderId={view.orderId} navigate={navigate} /> : null}
        {view.name === 'dispatches' ? <DispatchesView navigate={navigate} /> : null}
        {view.name === 'dispatch' ? <DispatchView key={view.id} id={view.id} navigate={navigate} onChanged={reloadTaskSummary} /> : null}
        {view.name === 'admin' && user?.role === 'ADMIN' ? (
          <AdminView key={`${view.section ?? ''}:${view.purchaseId ?? ''}`} initialSection={view.section} purchaseId={view.purchaseId} />
        ) : null}
        {view.name === 'password' ? <ChangePasswordView /> : null}
        {view.name === 'bundle' ? <BundleDetailView key={view.id} id={view.id} navigate={navigate} /> : null}
        </ViewErrorBoundary>
      </main>

      <nav className="nav-bottom" aria-label="Secciones">{navButtons('bottom')}</nav>

      {logoutPrompt ? (
        <LogoutDialog
          pending={pending}
          canKeep={queue.status !== 'unavailable'}
          onCancel={() => setLogoutPrompt(false)}
          onReview={() => {
            setLogoutPrompt(false)
            navigate({ name: 'register' })
          }}
          onKeep={endSession}
          onDiscard={() => {
            queue.clear()
            endSession()
          }}
        />
      ) : null}
    </div>
  )
}

// One error boundary per screen: a failure stays on that screen.
function viewKey(view: View): string {
  if (view.name === 'returnNew') return `${view.name}:${view.orderId}`
  return 'id' in view && view.id ? `${view.name}:${view.id}` : view.name
}

export default App
