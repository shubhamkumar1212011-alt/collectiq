export interface Customer {
  id: string;
  name: string;
  business_name: string;
  phone: string;
  email?: string;
  address?: string;
  payment_terms_days: number;
  notes?: string;
}

export interface Invoice {
  id: string;
  customer_id: string;
  invoice_number: string;
  amount: number;
  amount_paid: number;
  invoice_date: string;
  due_date: string;
  status: string;
}

export interface PromiseRecord {
  id: string;
  customer_id: string;
  invoice_id?: string | null;
  promised_date: string;
  promised_amount: number;
  notes?: string;
  status: 'pending' | 'fulfilled' | 'missed';
}

export function formatINR(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function getOverdueDays(dueDate: string, outstanding: number): number {
  if (outstanding <= 0) return 0;
  const due = new Date(dueDate);
  const today = new Date();
  due.setHours(0, 0, 0, 0);
  today.setHours(0, 0, 0, 0);
  const diff = Math.floor((today.getTime() - due.getTime()) / (1000 * 60 * 60 * 24));
  return diff > 0 ? diff : 0;
}

export function calculateCustomerRisk(
  invoices: Invoice[],
  promises: PromiseRecord[]
): { level: 'High' | 'Medium' | 'Low'; score: number; reasons: string[] } {
  const reasons: string[] = [];
  let score = 0;

  const missedPromises = promises.filter((p) => p.status === 'missed').length;
  if (missedPromises > 0) {
    score += missedPromises * 3;
    reasons.push(`${missedPromises} missed payment promise(s)`);
  }

  let maxOverdue = 0;
  let overdueCount = 0;
  invoices.forEach((inv) => {
    const out = Number(inv.amount) - Number(inv.amount_paid);
    const days = getOverdueDays(inv.due_date, out);
    if (days > 0) {
      overdueCount++;
      if (days > maxOverdue) maxOverdue = days;
    }
  });

  if (maxOverdue >= 15) {
    score += 3;
    reasons.push(`Bill overdue by ${maxOverdue} days`);
  } else if (maxOverdue > 0) {
    score += 1;
    reasons.push(`Bill overdue by ${maxOverdue} days`);
  }

  if (overdueCount >= 2) {
    score += 2;
    reasons.push(`${overdueCount} unpaid overdue invoices`);
  }

  if (reasons.length === 0) {
    reasons.push('No overdue invoices or missed commitments');
  }

  if (score >= 4) return { level: 'High', score, reasons };
  if (score >= 2) return { level: 'Medium', score, reasons };
  return { level: 'Low', score, reasons };
}
