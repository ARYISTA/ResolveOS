"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Compass,
  LayoutDashboard,
  User,
  FileText,
  ClipboardList,
  BookOpen,
  ScrollText,
  FlaskConical,
  GitCompare,
  Settings,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { useApp } from "@/state/AppContext";

const NAV_ITEMS = [
  { href: "/", label: "Domains", icon: Compass },
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/customer", label: "Customer", icon: User },
  { href: "/cases", label: "Cases", icon: FileText },
  { href: "/reviews", label: "Reviews", icon: ClipboardList },
  { href: "/policies", label: "Policies", icon: BookOpen },
  { href: "/audit", label: "Audit log", icon: ScrollText },
  { href: "/security-lab", label: "Security lab", icon: FlaskConical },
  { href: "/compare", label: "Compare", icon: GitCompare },
  { href: "/settings", label: "Settings", icon: Settings },
] as const;

export function Sidebar() {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const { escalationCount } = useApp();

  return (
    <aside
      style={{
        width: collapsed ? 64 : 248,
        background: "var(--sidebar)",
        borderRight: "1px solid var(--border)",
        display: "flex",
        flexDirection: "column",
        flexShrink: 0,
        height: "100vh",
        position: "sticky",
        top: 0,
      }}
    >
      {/* Product name */}
      <div
        style={{
          height: 56,
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: collapsed ? "0 16px" : "0 20px",
          borderBottom: "1px solid var(--border)",
          overflow: "hidden",
          flexShrink: 0,
        }}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 18 18"
          fill="none"
          aria-hidden="true"
          style={{ flexShrink: 0 }}
        >
          <rect x="2" y="2" width="14" height="14" rx="3" stroke="var(--accent)" strokeWidth="1.5" />
          <path d="M5.5 9.2L7.8 11.5L12.5 6.5" stroke="var(--accent)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {!collapsed && (
          <span
            style={{
              fontFamily: "var(--font-serif)",
              fontSize: 18,
              fontWeight: 500,
              color: "var(--text)",
              whiteSpace: "nowrap",
            }}
          >
            ResolvOS
          </span>
        )}
      </div>

      {/* Navigation */}
      <nav
        style={{ flex: 1, padding: "12px 8px", overflowY: "auto" }}
        aria-label="Main navigation"
      >
        {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
          const active =
            href === "/"
              ? pathname === "/"
              : pathname.startsWith(href as string);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                height: 36,
                padding: "0 12px",
                borderRadius: 8,
                background: active ? "var(--accent-soft)" : "transparent",
                color: active ? "var(--text)" : "var(--text-muted)",
                textDecoration: "none",
                fontSize: 14,
                fontWeight: active ? 500 : 400,
                marginBottom: 4,
                transition: "background 150ms cubic-bezier(0.22, 1, 0.36, 1), color 150ms cubic-bezier(0.22, 1, 0.36, 1)",
                whiteSpace: "nowrap",
                overflow: "hidden",
              }}
              className={cn("sidebar-link")}
            >
              <Icon size={16} strokeWidth={1.5} style={{ flexShrink: 0 }} />
              {!collapsed && <span>{label}</span>}
              {!collapsed && label === "Reviews" && escalationCount > 0 && (
                <span
                  style={{
                    marginLeft: "auto",
                    padding: "2px 6px",
                    borderRadius: 6,
                    background: "var(--warning-soft)",
                    color: "var(--warning)",
                    fontSize: 11,
                    fontWeight: 500,
                    fontFamily: "var(--font-mono)",
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {escalationCount}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      {/* Collapse toggle */}
      <button
        onClick={() => setCollapsed((c) => !c)}
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        style={{
          margin: "8px",
          padding: "8px",
          borderRadius: 8,
          border: "1px solid var(--border)",
          background: "transparent",
          color: "var(--text-muted)",
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {collapsed ? <ChevronRight size={16} strokeWidth={1.5} /> : <ChevronLeft size={16} strokeWidth={1.5} />}
      </button>
    </aside>
  );
}
