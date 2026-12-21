import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import type { RefundView } from "@/lib/caseView";
import { formatINR } from "@/lib/utils";

const CONFIG = {
  processing: { label: "Refund in progress", color: "var(--accent)", Icon: Loader2 },
  executed: { label: "Refund paid", color: "var(--success)", Icon: CheckCircle2 },
  failed: { label: "Refund not confirmed", color: "var(--danger)", Icon: XCircle },
};

export function RefundStatus({ refund }: { refund: RefundView }) {
  const { label, color, Icon } = CONFIG[refund.status];
  return (
    <section
      aria-label="Refund status"
      style={{
        border: "1px solid var(--border)",
        borderRadius: 12,
        padding: 16,
        background: "var(--surface)",
        display: "flex",
        alignItems: "flex-start",
        gap: 12,
      }}
    >
      <Icon size={18} color={color} style={{ marginTop: 2, flexShrink: 0 }} />
      <div style={{ fontSize: 13, lineHeight: "20px", color: "var(--text)" }}>
        <strong style={{ color }}>{label}</strong>
        {refund.amount !== undefined && <span> · {formatINR(refund.amount)}</span>}
        {refund.status === "executed" && (
          <div style={{ color: "var(--text-muted)" }}>
            Reference:{" "}
            <span style={{ fontFamily: "var(--font-mono)" }}>{refund.ref ?? "Not available"}</span>
          </div>
        )}
        {refund.message && <div>{refund.message}</div>}
      </div>
    </section>
  );
}
