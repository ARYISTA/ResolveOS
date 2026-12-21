import { CheckCircle2, AlertTriangle, AlertCircle, CircleDashed } from "lucide-react";
import type { Risk } from "@/lib/schemas";

interface RiskChipProps {
  /** Absent until the risk has been assessed. */
  risk: Risk | undefined;
  size?: "sm" | "md";
}

export function RiskChip({ risk, size = "md" }: RiskChipProps) {
  const isHigh = risk === "HIGH";
  const isMed = risk === "MEDIUM";

  const bg = isHigh
    ? "var(--danger-soft)"
    : isMed
    ? "var(--warning-soft)"
    : risk
    ? "var(--success-soft)"
    : "var(--surface-2)";

  const color = isHigh
    ? "var(--danger)"
    : isMed
    ? "var(--warning)"
    : risk
    ? "var(--success)"
    : "var(--text-muted)";

  const label = isHigh ? "High" : isMed ? "Medium" : risk ? "Low" : "Not available";
  const Icon = isHigh
    ? AlertCircle
    : isMed
    ? AlertTriangle
    : risk
    ? CheckCircle2
    : CircleDashed;

  const height = size === "sm" ? 20 : 24;
  const fontSize = size === "sm" ? 11 : 12;
  const iconSize = size === "sm" ? 12 : 13;

  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        height,
        padding: "0 8px",
        borderRadius: 999,
        fontSize,
        fontWeight: 500,
        background: bg,
        color: color,
        border: "1px solid var(--border)",
        whiteSpace: "nowrap",
        lineHeight: 1,
      }}
    >
      <Icon size={iconSize} strokeWidth={1.75} />
      <span>{label}</span>
    </span>
  );
}
