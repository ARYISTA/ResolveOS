import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

// Class merger used by shadcn components
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

const inrFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

const inrPaiseFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Whole rupees without decimals; paise are shown when present, never rounded away. */
export function formatINR(amount: number): string {
  return (Number.isInteger(amount) ? inrFormatter : inrPaiseFormatter).format(amount);
}

/** A latency of 0 means that nothing was measured. */
export function formatLatency(ms: number, unit: "ms" | "s" = "ms"): string {
  if (!(ms > 0)) return "No data";
  return unit === "s" ? `${(ms / 1000).toFixed(1)}s` : `${ms} ms`;
}

const istDateFormatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export function formatISTDate(isoString: string): string {
  try {
    return istDateFormatter.format(new Date(isoString));
  } catch {
    return isoString;
  }
}

