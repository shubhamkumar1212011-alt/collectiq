export type ThemeMode = 'system' | 'dark' | 'light';

export interface RiskCriteria {
  lowRiskDays: number;   // e.g. <= 15 days overdue/pending = Safe / Low Risk
  highRiskDays: number;  // e.g. > 30 days overdue = High Risk Defaulter (between = Medium / Follow-up)
  theme: ThemeMode;
}

export const DEFAULT_CRITERIA: RiskCriteria = {
  lowRiskDays: 15,
  highRiskDays: 30,
  theme: 'system',
};

const STORAGE_KEY = 'collectiq_risk_settings_v1';

export function loadRiskCriteria(): RiskCriteria {
  if (typeof window === 'undefined') return DEFAULT_CRITERIA;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_CRITERIA;
    const parsed = JSON.parse(raw);
    return {
      lowRiskDays: Math.max(1, Number(parsed.lowRiskDays) || 15),
      highRiskDays: Math.max(2, Number(parsed.highRiskDays) || 30),
      theme: ['system', 'dark', 'light'].includes(parsed.theme) ? parsed.theme : 'system',
    };
  } catch {
    return DEFAULT_CRITERIA;
  }
}

export function saveRiskCriteria(next: RiskCriteria) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {}
}

export function parseLocalDate(dateStr: string | null | undefined): Date | null {
  if (!dateStr) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr.trim());
  if (m) {
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0);
  }
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return null;
  d.setHours(0, 0, 0, 0);
  return d;
}

export function formatLocalDateInput(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function classifyInvoiceRisk(
  dueDateStr: string | null | undefined,
  criteria: RiskCriteria
): { bucket: 'low' | 'medium' | 'high'; daysOverdue: number } {
  if (!dueDateStr) return { bucket: 'low', daysOverdue: 0 };
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const due = parseLocalDate(dueDateStr);
  if (!due) return { bucket: 'low', daysOverdue: 0 };
  const diffDays = Math.floor((today.getTime() - due.getTime()) / (1000 * 60 * 60 * 24));

  if (diffDays <= criteria.lowRiskDays) {
    return { bucket: 'low', daysOverdue: Math.max(0, diffDays) };
  }
  if (diffDays <= criteria.highRiskDays) {
    return { bucket: 'medium', daysOverdue: diffDays };
  }
  return { bucket: 'high', daysOverdue: diffDays };
}
