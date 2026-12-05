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

export function classifyInvoiceRisk(
  dueDateStr: string | null | undefined,
  criteria: RiskCriteria
): { bucket: 'low' | 'medium' | 'high'; daysOverdue: number } {
  if (!dueDateStr) return { bucket: 'low', daysOverdue: 0 };
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const due = new Date(dueDateStr);
  due.setHours(0, 0, 0, 0);
  const diffDays = Math.floor((today.getTime() - due.getTime()) / (1000 * 60 * 60 * 24));

  if (diffDays <= criteria.lowRiskDays) {
    return { bucket: 'low', daysOverdue: Math.max(0, diffDays) };
  }
  if (diffDays <= criteria.highRiskDays) {
    return { bucket: 'medium', daysOverdue: diffDays };
  }
  return { bucket: 'high', daysOverdue: diffDays };
}
