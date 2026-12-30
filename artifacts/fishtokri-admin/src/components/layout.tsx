import { Link, useLocation } from "wouter";
import { LayoutDashboard, Warehouse, Users, LogOut, Truck, UserCircle, ShoppingBasket, ClipboardList, Handshake, ChevronLeft, ChevronRight, Boxes, ChevronDown, FolderOpen, SlidersHorizontal, FileText, Receipt, Package, History, Menu, X, FileSpreadsheet, Trash2, MessageSquare, BookUser, Smartphone, BookOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useState, useEffect, useRef } from "react";
import { useNewOrderPopup } from "@/hooks/use-new-order-popup";
import { useCancelOrderAlert } from "@/hooks/use-cancel-order-alert";
import { NewOrderPopup } from "@/components/NewOrderPopup";
import { CancelOrderPopup } from "@/components/CancelOrderPopup";
import { createPortal } from "react-dom";

// Set this to true to restore the WhatsApp sidebar module.
const WHATSAPP_NAV_ENABLED = false;

const masterAdminNavItems = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/hubs", label: "Hubs", icon: Warehouse },
  { href: "/orders", label: "Orders", icon: ClipboardList },
  { href: "/transactions", label: "Transactions", icon: Receipt },
  { href: "/porter-setup", label: "Porter Setup", icon: Smartphone },
  {
    href: "/inventory",
    label: "Inventory Management",
    icon: Boxes,
    children: [
      { href: "/inventory/products", label: "Inventory", icon: Package },
      { href: "/inventory/history", label: "History", icon: History },
      { href: "/inventory/adjustment", label: "Stock Management", icon: SlidersHorizontal },
      { href: "/inventory/purchases", label: "Purchase History", icon: BookOpen },
      { href: "/inventory/wastage", label: "Wastage Report", icon: Trash2 },
    ],
  },
  { href: "/admin-users", label: "Admin Users", icon: Users },
  { href: "/customers", label: "Customers", icon: ShoppingBasket },
  { href: "/day-end-report", label: "Day End Report", icon: FileSpreadsheet },
  { href: "/live-chat", label: "Live Chat", icon: MessageSquare },
  ...(WHATSAPP_NAV_ENABLED
    ? [{
        href: "/live-chat",
        label: "WhatsApp",
        icon: MessageSquare,
        children: [
          { href: "/live-chat", label: "Live Chat", icon: MessageSquare },
          { href: "/wa-contacts", label: "Contacts", icon: BookUser },
        ],
      }]
    : []),
];

function getAdminData() {
  try {
    const raw = localStorage.getItem("fishtokri_admin");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function ExpandableNavItem({ href, label, icon: Icon, isActive, childActive, subItems, location, sidebarOpen, sidebarWidth }: any) {
  const [hovered, setHovered] = useState(false);
  const [coords, setCoords] = useState<{ top: number } | null>(null);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const open = hovered;

  const updateCoords = () => {
    if (rowRef.current) {
      const r = rowRef.current.getBoundingClientRect();
      setCoords({ top: r.top });
    }
  };

  const handleMouseEnter = () => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    updateCoords();
    setHovered(true);
  };
  const handleMouseLeave = () => {
    timeoutRef.current = setTimeout(() => setHovered(false), 120);
  };

  return (
    <div onMouseEnter={handleMouseEnter} onMouseLeave={handleMouseLeave} className="relative">
      <Link href={href}>
        <div
          ref={rowRef}
          title={!sidebarOpen ? label : undefined}
          className={`mx-2 mb-1 flex items-center cursor-pointer transition-all text-sm font-medium border-l-4 rounded-lg ${
            sidebarOpen ? "gap-3 px-3 py-2.5" : "justify-center px-0 py-3"
          } ${
            isActive || childActive
              ? "bg-[#000035] text-white border-[#69D84F] shadow-md"
              : "text-[#000035]/80 hover:text-[#000035] hover:bg-[#C9DFF1] border-transparent"
          }`}
        >
          <Icon className="w-4 h-4 flex-shrink-0" />
          {sidebarOpen && (
            <>
              <span className="truncate flex-1">{label}</span>
              <ChevronDown
                className={`w-3 h-3 transition-all duration-200 ${open ? "-rotate-90 opacity-100" : "-rotate-90 opacity-50"}`}
              />
            </>
          )}
        </div>
      </Link>

      {/* Flyout submenu — rendered into a portal so it escapes the sidebar's
          overflow-hidden + transform clipping (transformed ancestors capture
          position: fixed children). */}
      {open && coords && createPortal(
        <div
          className="fixed z-[60]"
          style={{ top: coords.top, left: sidebarWidth }}
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
        >
          {/* small bridge so cursor can travel without losing hover */}
          <div className="absolute -left-2 top-0 h-full w-2" />
          <div className="ml-1 min-w-[200px] rounded-xl bg-[#000035] border border-white/10 shadow-2xl py-1.5 overflow-hidden">
            <div className="px-3 py-2 border-b border-white/10">
              <p className="text-[10px] font-bold uppercase tracking-widest text-[#69D84F]">{label}</p>
            </div>
            {subItems.map((child: any) => {
              const ChildIcon = child.icon;
              const isChildActive = location === child.href || location.startsWith(child.href);
              return (
                <Link key={child.href} href={child.href}>
                  <div
                    className={`flex items-center gap-2.5 px-3 py-2 cursor-pointer text-[13px] font-medium transition-colors ${
                      isChildActive
                         ? "bg-[#C9DFF1] text-[#000035]"
                         : "text-white/75 hover:text-[#000035] hover:bg-[#C9DFF1]"
                    }`}
                  >
                    <ChildIcon className="w-3.5 h-3.5 flex-shrink-0" />
                    <span className="truncate">{child.label}</span>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

export function Layout({ children }: { children: React.ReactNode }) {
  const [location, setLocation] = useLocation();
  const admin = getAdminData();
  const role = admin?.role || "master_admin";

  // New-order popup — runs on every page, replaces the old one-shot alert
  const { queue: popupQueue, acceptOrder, rejectOrder, dismissOrder } = useNewOrderPopup();
  const { queue: cancelQueue, dismiss: dismissCancel } = useCancelOrderAlert();
  const adminName = admin?.name || (role === "master_admin" ? "Master Admin" : "Super Hub");

  const [sidebarOpen, setSidebarOpen] = useState(() => {
    try {
      const stored = localStorage.getItem("fishtokri_sidebar_open");
      return stored === null ? true : stored === "true";
    } catch {
      return true;
    }
  });

  useEffect(() => {
    localStorage.setItem("fishtokri_sidebar_open", String(sidebarOpen));
  }, [sidebarOpen]);

  // Mobile drawer (separate state from desktop collapsed/expanded)
  const [mobileOpen, setMobileOpen] = useState(false);
  // Track viewport <md so we can force-expand the drawer on mobile
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const apply = () => setIsMobile(mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);
  // On mobile the drawer should always render in "expanded" mode (with labels)
  const expanded = isMobile ? true : sidebarOpen;
  // Close drawer on route change
  useEffect(() => {
    setMobileOpen(false);
  }, [location]);
  // Lock body scroll when drawer is open
  useEffect(() => {
    if (!mobileOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [mobileOpen]);

  const handleLogout = () => {
    localStorage.removeItem("fishtokri_token");
    localStorage.removeItem("fishtokri_admin");
    sessionStorage.removeItem("fishtokri_token");
    sessionStorage.removeItem("fishtokri_admin");
    setLocation("/");
  };

  // Pending password reset count (master admin only) — polled every 60s.
  const [pendingResets, setPendingResets] = useState(0);
  useEffect(() => {
    if (admin?.role !== "master_admin") return;
    let cancelled = false;
    const fetchPending = async () => {
      try {
        const base = import.meta.env.BASE_URL?.replace(/\/$/, "") || "";
        const token = localStorage.getItem("fishtokri_token") || "";
        const res = await fetch(`${base}/api/auth/password-reset-requests`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return;
        const data = await res.json();
        if (cancelled) return;
        setPendingResets((data.requests || []).filter((r: any) => r.status === "pending").length);
      } catch {}
    };
    fetchPending();
    const id = setInterval(fetchPending, 60000);
    const onFocus = () => fetchPending();
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      clearInterval(id);
      window.removeEventListener("focus", onFocus);
    };
  }, [admin?.role, location]);

  const isSuperHub = role === "super_hub";
  const isSubHub = role === "sub_hub";
  const isDelivery = role === "delivery_person";

  // Super Hub & Sub Hub now share the same Master Admin sidebar UI,
  // filtered to the sections allotted to that role.
  // Allotted sections per role (matches App.tsx route permissions):
  //   Super Hub: Dashboard, Hubs, Orders, Vendor Management, Inventory Management, Customers
  //   Sub Hub:   Dashboard, Orders, Inventory Management, Customers (+ Menu shortcut)
  const superHubAllowedHrefs = new Set([
    "/dashboard",
    "/menu",
    "/hubs",
    "/orders",
    "/inventory",
    "/customers",
    "/day-end-report",
  ]);
  const subHubAllowedHrefs = new Set([
    "/dashboard",
    "/menu",
    "/orders",
    "/inventory",
    "/customers",
    "/day-end-report",
  ]);

  const filterNavByHrefs = (items: any[], allowed: Set<string>) =>
    items.filter((it) => allowed.has(it.href));

  const subHubNavItems = [
    ...filterNavByHrefs(masterAdminNavItems, subHubAllowedHrefs),
  ];

  const deliveryNavItems = [
    { href: "/my-deliveries", label: "Orders", icon: Truck, iconSrc: "/icon-order-delivery.png" },
  ];

  const navItems = isSuperHub
    ? filterNavByHrefs(masterAdminNavItems, superHubAllowedHrefs)
    : isSubHub
    ? subHubNavItems
    : isDelivery
    ? deliveryNavItems
    : masterAdminNavItems;
  const roleLabel = isSuperHub ? "Super Hub" : isSubHub ? "Sub Hub" : isDelivery ? "Delivery" : "Master Admin";

  const sidebarW = sidebarOpen ? "220px" : "56px";

  return (
    <div className="flex h-screen overflow-hidden bg-[#F4F6FA]" style={{ ["--sidebar-w" as any]: sidebarW }}>
      {/* Mobile drawer backdrop */}
      {mobileOpen && (
        <div
          className="md:hidden fixed inset-0 bg-black/50 z-30"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Mobile close circle — floats on the right border of the sidebar, vertically centered */}
      {mobileOpen && (
        <button
          onClick={() => setMobileOpen(false)}
          className="md:hidden fixed z-50 w-10 h-10 rounded-full bg-[#000035] border-2 border-white/70 shadow-xl flex items-center justify-center hover:bg-[#17174D] transition-colors active:scale-95"
          style={{ left: "220px", top: "50%", transform: "translateY(-50%)" }}
          aria-label="Close menu"
        >
          <ChevronLeft className="w-5 h-5 text-white" />
        </button>
      )}

      {/* Sidebar — drawer on mobile, fixed column on md+ */}
      <aside
        className={`fixed inset-y-0 left-0 bg-[#DCEAF7] text-[#000035] flex flex-col overflow-hidden transition-transform md:transition-all duration-300 ease-in-out z-40 md:z-20 w-[240px] md:w-[var(--sidebar-w)] border-r border-[#BCD4E8] shadow-[5px_0_22px_rgba(0,0,53,0.07)] ${
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        } md:translate-x-0`}
      >
        {/* Brand */}
        <div className={`flex ${expanded ? "justify-center px-4" : "justify-center"} pt-5 pb-3`}>
          {expanded ? (
            <div className="w-[76px] h-[76px] rounded-xl border border-[#000035]/10 bg-white p-1.5 shadow-sm flex items-center justify-center">
              <img
                src="/fresh-stock-xchange-compass.png"
                alt="Fresh Stock Xchange"
                className="block w-full h-full object-contain"
              />
            </div>
          ) : (
            <div className="w-10 h-10 rounded-xl border border-[#000035]/10 bg-white flex items-center justify-center flex-shrink-0 shadow-sm">
              <img src="/fresh-stock-xchange-compass.png" alt="Fresh Stock Xchange" className="w-9 h-9 object-contain" />
            </div>
          )}
        </div>

        {/* Role Label — hidden for delivery */}
        {expanded && !isDelivery && (
          <div className="px-5 pt-2 pb-3">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#000035]/65">{roleLabel}</p>
          </div>
        )}
        {expanded && isDelivery && <div className="pt-4" />}

        {/* Nav */}
    <nav className={`flex-1 pb-4 ${isDelivery ? "pt-2" : "pt-2"}`} style={isDelivery && isMobile ? { fontFamily: "'DM Sans', sans-serif" } : {}}>
          {navItems.map((item: any) => {
            const { href, label, icon: Icon, matchPrefix, children, iconSrc } = item;
            const isActive =
              location === href ||
              (matchPrefix && location.startsWith(matchPrefix)) ||
              (!matchPrefix && href === "/hubs" && location.startsWith("/hubs"));
            const childActive = children?.some((c: any) => location === c.href || location.startsWith(c.href));

            if (children && children.length > 0) {
              return (
                <ExpandableNavItem
                  key={href}
                  href={href}
                  label={label}
                  icon={Icon}
                  isActive={isActive}
                  childActive={childActive}
                  subItems={children}
                  location={location}
                  sidebarOpen={expanded}
                  sidebarWidth={expanded ? (isMobile ? 240 : 220) : 56}
                />
              );
            }

            const badgeCount = href === "/admin-users" ? pendingResets : 0;

            // ── Delivery nav item — big, bold, full-width pill ──
            if (isDelivery && isMobile && expanded) {
              return (
                <Link key={href} href={href}>
                  <div
                    className={`mx-3 mb-2 flex items-center gap-4 px-4 rounded-2xl cursor-pointer transition-all active:scale-[0.97] ${
                      isActive
                        ? "bg-[#000035] border border-[#000035] border-l-4 border-l-[#69D84F] shadow-md"
                        : "text-[#000035] border border-transparent hover:bg-[#C9DFF1]"
                    }`}
                    style={{ height: "68px" }}
                  >
                    {iconSrc ? (
                      <div
                        className="w-7 h-7 flex-shrink-0"
                        style={{
                          WebkitMaskImage: `url(${iconSrc})`,
                          maskImage: `url(${iconSrc})`,
                          WebkitMaskSize: "contain",
                          maskSize: "contain",
                          WebkitMaskRepeat: "no-repeat",
                          maskRepeat: "no-repeat",
                          WebkitMaskPosition: "center",
                          maskPosition: "center",
                          backgroundColor: isActive ? "#69D84F" : "#000035",
                        }}
                      />
                    ) : (
                     <Icon className={`w-7 h-7 flex-shrink-0 ${isActive ? "text-[#69D84F]" : "text-[#000035]"}`} />
                    )}
                    <span className={`text-lg font-semibold truncate ${isActive ? "text-white" : "text-[#000035]"}`}>
                      {label}
                    </span>
                  </div>
                </Link>
              );
            }

            // ── Standard nav item ──
            return (
              <Link key={href} href={href}>
                <div
                  title={!expanded ? (badgeCount > 0 ? `${label} (${badgeCount} pending)` : label) : undefined}
                  className={`mx-2 mb-1 flex items-center cursor-pointer transition-all text-sm font-medium border-l-4 rounded-lg relative ${
                    expanded ? "gap-3 px-3 py-2.5" : "justify-center px-0 py-3"
                  } ${
                     isActive
                       ? "bg-[#000035] text-white border-[#69D84F] shadow-md"
                       : "text-[#000035]/80 hover:text-[#000035] hover:bg-[#C9DFF1] border-transparent"
                  }`}
                >
                  <div className="relative flex-shrink-0">
                    <Icon className="w-4 h-4" />
                    {!expanded && badgeCount > 0 && (
                      <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-[#000035] ring-2 ring-[#DCEAF7]" />
                    )}
                  </div>
                  {expanded && (
                    <>
                      <span className="truncate flex-1">{label}</span>
                      {badgeCount > 0 && (
                        <span className="ml-auto inline-flex items-center justify-center min-w-[18px] h-[18px] px-1.5 text-[10px] font-bold rounded-full bg-[#000035] text-white">
                          {badgeCount > 99 ? "99+" : badgeCount}
                        </span>
                      )}
                    </>
                  )}
                </div>
              </Link>
            );
          })}

          {/* Desktop-only collapse/expand toggle directly below the nav items */}
          <button
            onClick={() => setSidebarOpen((o) => !o)}
            className="hidden md:flex items-center justify-center py-3 border-t border-[#000035]/15 hover:bg-[#C9DFF1] transition-colors text-[#000035]/65 hover:text-[#000035] w-full"
            title={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"}
          >
            {sidebarOpen ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          </button>
        </nav>

        {/* Profile Section */}
        <div className={`border-t border-[#000035]/15 ${expanded ? "px-4 pt-4 pb-3" : "py-3"}`}>
          {expanded && (
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#000035]/65 mb-3 px-1">Profile</p>
          )}

          {/* User info card */}
          {expanded ? (
             <div className="flex items-center gap-3 mb-3 px-2.5 py-2.5 rounded-xl bg-[#C9DFF1] border border-[#000035]/10">
              <div className="w-9 h-9 rounded-full bg-[#000035] border border-[#000035]/20 flex items-center justify-center flex-shrink-0">
                <div
                  className="w-5 h-5 flex-shrink-0"
                  style={{
                    WebkitMaskImage: "url(/icon-account.png)",
                    maskImage: "url(/icon-account.png)",
                    WebkitMaskSize: "contain",
                    maskSize: "contain",
                    WebkitMaskRepeat: "no-repeat",
                    maskRepeat: "no-repeat",
                    WebkitMaskPosition: "center",
                    maskPosition: "center",
                    backgroundColor: "#DCEAF7",
                  }}
                />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#000035] truncate leading-tight">{adminName}</p>
                <p className="text-[10px] text-[#000035]/65 mt-0.5">{roleLabel}</p>
                {admin?.email && (
                  <p className="text-[10px] text-[#000035]/55 truncate">{admin.email}</p>
                )}
              </div>
            </div>
          ) : (
            <div className="flex justify-center mb-2">
              <div
                className="w-8 h-8 rounded-full bg-[#000035] border border-[#000035]/20 flex items-center justify-center"
                title={`${adminName} — ${roleLabel}`}
              >
                <div
                  className="w-5 h-5 flex-shrink-0"
                  style={{
                    WebkitMaskImage: "url(/icon-account.png)",
                    maskImage: "url(/icon-account.png)",
                    WebkitMaskSize: "contain",
                    maskSize: "contain",
                    WebkitMaskRepeat: "no-repeat",
                    maskRepeat: "no-repeat",
                    WebkitMaskPosition: "center",
                    maskPosition: "center",
                    backgroundColor: "#DCEAF7",
                  }}
                />
              </div>
            </div>
          )}

          {/* Logout */}
          {expanded ? (
            <button
              onClick={handleLogout}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-semibold text-[#000035] hover:bg-red-700/10 hover:text-red-950 hover:border-red-900/15 border border-transparent transition-colors"
            >
              <LogOut className="w-4 h-4 flex-shrink-0" />
              <span>Logout</span>
            </button>
          ) : (
            <div className="flex justify-center">
              <button
                onClick={handleLogout}
                title="Logout"
                 className="p-2 rounded-lg text-[#000035] hover:text-red-950 hover:bg-red-700/10 transition-colors"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col h-screen overflow-hidden transition-all duration-300 ease-in-out ml-0 md:ml-[var(--sidebar-w)] w-full min-w-0">
        {/* Header */}
        <header className="bg-white h-14 border-b border-gray-100 flex items-center px-4 md:px-8 z-10 sticky top-0 shadow-sm gap-2">
          {/* Mobile hamburger */}
          <button
            onClick={() => setMobileOpen(true)}
            className="md:hidden inline-flex items-center justify-center w-9 h-9 rounded-md text-[#000035] hover:bg-[#DCEAF7] -ml-1"
            aria-label="Open menu"
            data-testid="button-mobile-menu"
          >
            <Menu className="w-5 h-5" />
          </button>

          {/* Mobile inline brand — hidden for delivery (page injects its own title via slot) */}
          {!isDelivery && (
            <div className="md:hidden flex items-center gap-2 min-w-0">
              <span className="text-sm font-bold text-[#000035] truncate">{roleLabel}</span>
            </div>
          )}

          <div id="page-header-slot" className="flex items-center gap-3 flex-1 min-w-0" />
        </header>

        <div className={`flex-1 min-w-0 min-h-0 bg-white ${
          location.startsWith("/live-chat")
            ? "overflow-hidden p-0 flex flex-col"
            : `overflow-y-auto overflow-x-hidden ${
                location.startsWith("/day-end-report")
                  ? "p-0"
                  : location.startsWith("/orders")
                    ? "px-4 py-3"
                    : location.startsWith("/my-deliveries")
                      ? "p-4"
                      : "p-4 sm:p-6 lg:p-8"
              }`
        }`}>
          {children}
        </div>
      </main>

      <NewOrderPopup
        queue={popupQueue}
        onAccept={acceptOrder}
        onReject={rejectOrder}
        onDismiss={dismissOrder}
      />
      <CancelOrderPopup
        queue={cancelQueue}
        onDismiss={dismissCancel}
      />
    </div>
  );
}
