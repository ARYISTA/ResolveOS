import { FlaskConical } from "lucide-react";

/** Labels a page whose figures are scripted, so they are not read as measured results. */
export function SimulatedNotice({ children }: { children: React.ReactNode }) {
  return (
    <div
      role="note"
      aria-label="Simulated data"
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: 10,
        padding: "10px 16px",
        borderRadius: 8,
        border: "1px solid var(--warning)",
        background: "var(--warning-soft)",
        color: "var(--text)",
        fontSize: 13,
        lineHeight: "20px",
      }}
    >
      <FlaskConical size={16} color="var(--warning)" style={{ flexShrink: 0, marginTop: 2 }} />
      <span>
        <strong>Simulated.</strong> {children}
      </span>
    </div>
  );
}
