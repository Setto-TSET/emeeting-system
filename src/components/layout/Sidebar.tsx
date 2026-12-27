"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/ui/avatar";
import { systemRoleLabels, systemRoleColors } from "@/data";
import { useCurrentUser } from "@/context/UserContext";
import { getNavGroups, getHomeRoute } from "@/lib/access";

function SidebarNav({ pathname }: { pathname: string }) {
  const router = useRouter();
  const { currentUser, signOut } = useCurrentUser();
  // เมนูขึ้นกับสิทธิ์ — ผู้เข้าร่วมเห็นแค่ หน้าหลัก / การประชุมของฉัน / เอกสาร
  const navGroups = getNavGroups(currentUser.systemRole);
  const isActive = (href: string) => {
    if (href === "/dashboard") return pathname === "/dashboard";
    if (href === "/portal") return pathname === "/portal";
    if (href === "/meetings") return pathname === "/meetings";
    if (href === "/meetings/new") return pathname === "/meetings/new";
    if (href === "/booking") return pathname === "/booking";
    if (href === "/booking/my-bookings") return pathname === "/booking/my-bookings";
    return pathname.startsWith(href);
  };

  return (
    <div className="flex h-full flex-col bg-transparent">
      {/* Logo */}
      <Link href={getHomeRoute(currentUser.systemRole)} className="block px-5 pt-5 pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-white flex-shrink-0">
            <span className="material-symbols-outlined text-2xl text-primary">event_note</span>
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold leading-tight text-sidebar-foreground">
              e-Meeting
            </p>
            <p className="text-caption opacity-90 text-sidebar-foreground/70 mt-0.5">
              ระบบบริหารการประชุม
            </p>
          </div>
        </div>
      </Link>

      <div className="mx-4 h-px bg-sidebar-border" />

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-3 custom-scrollbar space-y-4">
        {navGroups.map((group, gi) => (
          <div key={gi}>
            {group.groupLabel && (
              <p className="mb-1 px-3 text-tiny font-semibold uppercase tracking-widest text-sidebar-foreground/40 select-none">
                {group.groupLabel}
              </p>
            )}
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const active = isActive(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={cn(
                      "group flex items-center gap-3 rounded-lg px-3 py-2.5 text-compact font-medium transition-all duration-150",
                      active
                        ? "bg-sidebar-primary/10 text-sidebar-primary"
                        : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground"
                    )}
                  >
                    <span
                      className={cn(
                        "material-symbols-outlined text-xl transition-all",
                        active
                          ? "fill text-sidebar-primary"
                          : "text-sidebar-foreground/70 group-hover:text-sidebar-foreground"
                      )}
                    >
                      {item.icon}
                    </span>
                    <span className="truncate">{item.label}</span>
                    {active && (
                      <span className="ml-auto h-1.5 w-1.5 rounded-full bg-sidebar-primary" />
                    )}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="mx-4 h-px bg-sidebar-border" />

      {/* User */}
      <div className="p-4">
        <div className="flex items-center gap-3 rounded-lg p-2 hover:bg-sidebar-accent transition-colors">
          <Avatar className="h-8 w-8 bg-sidebar-accent flex items-center justify-center">
            <span className="material-symbols-outlined text-lg text-sidebar-foreground">person</span>
          </Avatar>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium truncate text-sidebar-foreground">{currentUser.name}</p>
            <div className="flex items-center gap-1 mt-0.5">
              <span className={`inline-flex items-center rounded-md border px-1 text-micro font-semibold ${systemRoleColors[currentUser.systemRole]}`}>
                {systemRoleLabels[currentUser.systemRole]}
              </span>
              <p className="text-tiny opacity-90 text-sidebar-foreground/70 truncate">{currentUser.department}</p>
            </div>
          </div>
          <button
            onClick={() => { signOut(); router.push("/"); }}
            className="flex h-9 w-9 pointer-coarse:h-11 pointer-coarse:w-11 items-center justify-center rounded-md text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground transition-colors"
            title="ออกจากระบบ"
            aria-label="ออกจากระบบ"
          >
            <span className="material-symbols-outlined text-lg">logout</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export default function Sidebar() {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <>
      {/* Desktop */}
      <aside className="fixed left-4 top-4 bottom-4 z-40 hidden w-60 flex-col overflow-hidden rounded-2xl glass-panel-primary md:flex">
        <SidebarNav pathname={pathname} />
      </aside>

      {/* Mobile trigger — TopNav เว้นที่ด้านซ้ายไว้ให้ (left-16) จึงใช้ z-50 เท่ากันได้
          ห้ามสูงกว่า Sheet (z-50) ไม่งั้นปุ่มนี้ลอยทับโลโก้ตอนเมนูเปิด */}
      <div className="fixed left-3 top-[calc(1.25rem+env(safe-area-inset-top))] z-50 md:hidden">
        <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
          <SheetTrigger asChild>
            <Button variant="outline" size="icon" className="h-11 w-11 rounded-lg shadow-sm" aria-label="เปิดเมนู">
              <span className="material-symbols-outlined text-xl">menu</span>
            </Button>
          </SheetTrigger>
          {/* bg-sidebar: ตัวอักษรในเมนูเป็นสีขาว ใช้พื้นขาวของ Sheet ไม่ได้
              onClick: layout ไม่ unmount ตอนเปลี่ยนหน้า ต้องปิดเมนูเองเมื่อกดลิงก์ */}
          <SheetContent
            side="left"
            className="w-56 bg-sidebar p-0"
            onClick={(e) => { if ((e.target as Element).closest("a")) setMenuOpen(false); }}
          >
            <SidebarNav pathname={pathname} />
          </SheetContent>
        </Sheet>
      </div>
    </>
  );
}
