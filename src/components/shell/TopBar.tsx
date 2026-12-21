"use client";

import Link from "next/link";
import { Bell, Database, Moon, Radio, Sun } from "lucide-react";
import { useApp } from "@/state/AppContext";
import { getAllDomains } from "@/lib/domains";

const ROLES = [
  { value: "admin", label: "Admin" },
  { value: "customer", label: "Customer" },
  { value: "reviewer", label: "Reviewer" },
  { value: "auditor", label: "Auditor" },
] as const;

export function TopBar() {
  const { state, dispatch, toggleTheme, escalationCount, tenant } = useApp();
  const allDomains = getAllDomains();
  const domainId = state.mode === "live" ? tenant?.domain : state.domain;
  const activeDomain = allDomains.find((d) => d.id === domainId);

  return (
    <header
      style={{
        height: 56,
        borderBottom: "1px solid var(--border)",
        display: "flex",
        alignItems: "center",
        padding: "0 20px",
        gap: 12,
        background: "var(--surface)",
        flexShrink: 0,
      }}
    >
      {/* Domain badge */}
      {activeDomain ? (
        <span
          style={{
            fontSize: 12,
            fontWeight: 500,
            padding: "4px 10px",
            borderRadius: 999,
            background: "var(--accent-soft)",
            color: "var(--accent)",
          }}
          aria-label={`Active domain: ${activeDomain.name}`}
        >
          {activeDomain.name}
        </span>
      ) : (
        <span
          style={{
            fontSize: 12,
            fontWeight: 500,
            padding: "4px 10px",
            borderRadius: 999,
            background: "var(--surface-2)",
            color: "var(--text-faint)",
          }}
        >
          No domain
        </span>
      )}

      {/* Spacer */}
      <div style={{ flex: 1 }} />

      {/* Company switcher — only when domain is set. In Live mode the company is fixed by
          the signed-in user's tenant. */}
      {state.mode === "live" ? (
        tenant && (
          <span style={{ fontSize: 13, color: "var(--text)" }}>{tenant.name}</span>
        )
      ) : activeDomain && (
        <select
          aria-label="Company"
          value={state.companyId ?? ""}
          onChange={(e) =>
            dispatch({ type: "SET_COMPANY", companyId: e.target.value })
          }
          style={{
            height: 32,
            padding: "0 8px",
            borderRadius: 8,
            border: "1px solid var(--border)",
            background: "var(--surface)",
            color: "var(--text)",
            fontSize: 13,
            cursor: "pointer",
          }}
        >
          <option value="" disabled>
            Select company
          </option>
          {activeDomain.companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      )}

      {/* Role switcher */}
      <select
        aria-label="Role"
        value={state.role}
        onChange={(e) =>
          dispatch({
            type: "SET_ROLE",
            role: e.target.value as typeof state.role,
          })
        }
        style={{
          height: 32,
          padding: "0 8px",
          borderRadius: 8,
          border: "1px solid var(--border)",
          background: "var(--surface)",
          color: "var(--text)",
          fontSize: 13,
          cursor: "pointer",
        }}
      >
        {ROLES.map((r) => (
          <option key={r.value} value={r.value}>
            {r.label}
          </option>
        ))}
      </select>

      {/* Mock / Live status control */}
      <button
        onClick={() =>
          dispatch({
            type: "SET_MODE",
            mode: state.mode === "mock" ? "live" : "mock",
          })
        }
        aria-label={`Mode: ${state.mode}. Click to switch.`}
        style={{
          height: 32,
          padding: "0 12px",
          borderRadius: 8,
          border: "1px solid var(--border)",
          background: "var(--surface-2)",
          color: "var(--text)",
          fontSize: 12,
          fontWeight: 500,
          cursor: "pointer",
          display: "inline-flex",
          alignItems: "center",
          gap: 8,
        }}
      >
        {state.mode === "mock" ? (
          <Database size={14} strokeWidth={1.5} color="var(--warning)" />
        ) : (
          <Radio size={14} strokeWidth={1.5} color="var(--success)" />
        )}
        <span>{state.mode === "mock" ? "Mock mode" : "Live mode"}</span>
      </button>

      {/* Notification bell */}
      <Link
        href="/reviews"
        aria-label={`Human review escalations (${escalationCount} open)`}
        style={{
          position: "relative",
          width: 32,
          height: 32,
          borderRadius: 8,
          border: "none",
          background: "transparent",
          color: "var(--text-muted)",
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          textDecoration: "none",
        }}
      >
        <Bell size={16} strokeWidth={1.5} />
        {escalationCount > 0 && (
          <span
            style={{
              position: "absolute",
              top: 2,
              right: 2,
              minWidth: 16,
              height: 16,
              padding: "0 4px",
              borderRadius: 999,
              background: "var(--warning)",
              color: "var(--on-accent)",
              fontSize: 10,
              fontWeight: 600,
              fontFamily: "var(--font-mono)",
              fontVariantNumeric: "tabular-nums",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {escalationCount}
          </span>
        )}
      </Link>

      {/* Theme toggle */}
      <button
        onClick={toggleTheme}
        aria-label={`Switch to ${state.theme === "light" ? "dark" : "light"} theme`}
        style={{
          width: 32,
          height: 32,
          borderRadius: 8,
          border: "none",
          background: "transparent",
          color: "var(--text-muted)",
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {state.theme === "light" ? (
          <Moon size={16} strokeWidth={1.5} />
        ) : (
          <Sun size={16} strokeWidth={1.5} />
        )}
      </button>
    </header>
  );
}
