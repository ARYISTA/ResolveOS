import { AlertCircle } from "lucide-react";

/** An error next to the control that caused it. */
export function InlineAlert({ children }: { children: React.ReactNode }) {
  return (
    <div
      role="alert"
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: 8,
        padding: "10px 14px",
        borderRadius: 8,
        border: "1px solid var(--danger)",
        background: "var(--danger-soft)",
        color: "var(--danger)",
        fontSize: 13,
        lineHeight: "20px",
      }}
    >
      <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
      <span>{children}</span>
    </div>
  );
}
