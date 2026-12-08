import { RegionCode } from './region';

// Flip to true after 90 days to activate Pro subscriptions
export const ENABLE_PAYWALL = false;
export const FOUNDING_FREE_DAYS = 90;

export interface PlanPricing {
  monthlyLabel: string;
  yearlyLabel: string;
  monthlyAmount: number;
  currency: string;
}

export const PLAN_PRICING: Record<RegionCode, PlanPricing> = {
  IN: {
    monthlyLabel: '₹119 / month',
    yearlyLabel: '₹1,199 / year (Save 2 months)',
    monthlyAmount: 119,
    currency: 'INR',
  },
  ZM: {
    monthlyLabel: 'ZK 99 / month',
    yearlyLabel: 'ZK 999 / year (Save 2 months)',
    monthlyAmount: 99,
    currency: 'ZMW',
  },
  INTL: {
    monthlyLabel: '$3.99 / month',
    yearlyLabel: '$39 / year (Save 2 months)',
    monthlyAmount: 3.99,
    currency: 'USD',
  },
};

export function getTrialStatus(createdAtIso?: string) {
  const start = createdAtIso ? new Date(createdAtIso).getTime() : Date.now();
  const elapsedDays = Math.max(0, Math.floor((Date.now() - start) / 86400000));
  const daysRemaining = Math.max(0, FOUNDING_FREE_DAYS - elapsedDays);
  return {
    isFoundingFree: !ENABLE_PAYWALL || daysRemaining > 0,
    daysRemaining,
    elapsedDays,
  };
}
