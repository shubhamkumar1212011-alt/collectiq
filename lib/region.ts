export type RegionCode = 'IN' | 'ZM' | 'INTL';
export type CurrencyCode = 'INR' | 'ZMW' | 'USD';

export interface RegionConfig {
  code: RegionCode;
  label: string;
  currency: CurrencyCode;
  symbol: string;
  dialCode: string;
  paymentRailLabel: string;
  paymentPlaceholder: string;
  phonePlaceholder: string;
}

export const REGIONS: Record<RegionCode, RegionConfig> = {
  IN: {
    code: 'IN',
    label: 'India (INR ₹ • UPI)',
    currency: 'INR',
    symbol: '₹',
    dialCode: '91',
    paymentRailLabel: 'UPI ID',
    paymentPlaceholder: 'yourname@okaxis / yourfirm@upi',
    phonePlaceholder: '+91 98XXXXXXXX',
  },
  ZM: {
    code: 'ZM',
    label: 'Zambia / Lusaka (ZMW ZK • Mobile Money)',
    currency: 'ZMW',
    symbol: 'ZK ',
    dialCode: '260',
    paymentRailLabel: 'Mobile Money / Bank EFT',
    paymentPlaceholder: '097XXXXXXX (Airtel/MTN) or Bank Acc',
    phonePlaceholder: '+260 97XXXXXXX',
  },
  INTL: {
    code: 'INTL',
    label: 'International / Lusaka USD (USD $)',
    currency: 'USD',
    symbol: '$',
    dialCode: '260',
    paymentRailLabel: 'USD Account / Mobile Money / Wire',
    paymentPlaceholder: 'USD Bank Account / Swift / Mobile Money',
    phonePlaceholder: '+260 / +1 XXXXXXXXX',
  },
};

export function getSavedRegion(): RegionConfig {
  if (typeof window === 'undefined') return REGIONS.IN;
  const saved = (localStorage.getItem('collectiq_region') || 'IN') as RegionCode;
  return REGIONS[saved] || REGIONS.IN;
}

export function formatMoney(amount: number, region?: RegionConfig): string {
  const r = region || getSavedRegion();
  const num = Number(amount || 0);
  if (r.currency === 'INR') return `₹${num.toLocaleString('en-IN')}`;
  if (r.currency === 'ZMW') return `ZK ${num.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  return `$${num.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}

export function formatWhatsAppDigits(rawPhone: string, region?: RegionConfig): string {
  const r = region || getSavedRegion();
  const digits = (rawPhone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('260') || digits.startsWith('91') || digits.length > 10) return digits;
  if (r.code === 'ZM' || r.code === 'INTL') {
    if (digits.startsWith('0') && digits.length === 10) return `260${digits.slice(1)}`;
    if (digits.length === 9) return `260${digits}`;
  }
  if (digits.startsWith('0') && digits.length === 11) return `91${digits.slice(1)}`;
  if (digits.length === 10) return `${r.dialCode}${digits}`;
  return digits;
}
