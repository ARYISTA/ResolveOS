"use client";

import { Fragment } from "react";
import { usePathname } from "next/navigation";
import { useApp } from "@/state/AppContext";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";

export function AppShell({ children }: { children: React.ReactNode }) {
  const { state, session } = useApp();
  // Pages keep what they loaded in component state. Remount them when the data source or
  // the signed-in user changes, so that mock data never stays on screen in Live mode and one
  // user's data is never shown to another. Settings is where the switch is made: keep it.
  const isSettings = usePathname() === "/settings";
  const dataSource = isSettings
    ? "settings"
    : state.mode === "mock"
      ? "mock"
      : `live:${state.apiBaseUrl}:${session.key}`;

  return (
    <div
      style={{
        display: "flex",
        minHeight: "100vh",
        background: "var(--bg)",
      }}
    >
      <Sidebar />
      <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0 }}>
        <TopBar />
        <main
          style={{
            flex: 1,
            overflowY: "auto",
            padding: "32px 32px",
          }}
        >
          <Fragment key={dataSource}>{children}</Fragment>
        </main>
      </div>
    </div>
  );
}
