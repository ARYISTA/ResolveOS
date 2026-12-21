/** Live mode only: the signed-in user's tenant, its thresholds, customers and transactions. */

import { apiFetch } from "./client";
import {
  parseCustomers,
  parseTenant,
  parseTenantSettings,
  parseTransactions,
  type CustomerSummary,
  type TenantInfo,
  type TenantSettings,
  type TransactionSummary,
} from "./dto";

export type { CustomerSummary, TenantInfo, TenantSettings, TransactionSummary };

export async function getTenant(): Promise<TenantInfo> {
  return parseTenant(await apiFetch("/api/tenants/current"));
}

export async function getTenantSettings(): Promise<TenantSettings> {
  return parseTenantSettings(await apiFetch("/api/tenants/current/settings"));
}

export async function saveTenantSettings(settings: TenantSettings): Promise<TenantSettings> {
  return parseTenantSettings(
    await apiFetch("/api/tenants/current/settings", { method: "PUT", body: settings })
  );
}

export async function getCustomers(): Promise<CustomerSummary[]> {
  return parseCustomers(await apiFetch("/api/customers"));
}

export async function getTransactions(customerId: string): Promise<TransactionSummary[]> {
  return parseTransactions(
    await apiFetch(`/api/customers/${encodeURIComponent(customerId)}/transactions`)
  );
}
