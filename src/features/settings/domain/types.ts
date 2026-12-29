import type { AccountType } from '@/features/wealth/domain/types';

export type Frequency = 'monthly' | 'bimonthly' | 'annual' | 'installments';
export interface SettingsAccount {
  id: string; name: string; bank: string; type: AccountType; defaultSavingsPercent: number;
  /** Solo las tarjetas. */
  chargeDay: number | null; paymentAccountId: string | null;
}
export interface SettingsCategory { id: string; name: string; kind: 'income' | 'expense'; parentId: string | null }
export interface SettingsRecurring {
  id: string; name: string; kind: 'income' | 'expense';
  categoryId: string; categoryLabel: string;   // «Piso › Luz» si es subcategoría
  accountId: string; accountName: string;
  amountCents: number; frequency: Frequency; startMonth: string;
  anchorMonth: number | null; installmentsTotal: number | null; paydayDay: number | null; paydayRule: 'before' | 'after'; active: boolean;
  currentInstallment: number | null;           // cuota de este mes, si toca
  remainingInstallments: number | null;        // cuotas que faltan después de este mes
}
/** Compra con tarjeta a cuotas. */
export interface SettingsPurchase {
  id: string; name: string; categoryLabel: string; accountName: string;
  amountCents: number;                         // la cuota de este mes; antes de empezar, la primera, y al terminar, la última
  installmentsTotal: number; startMonth: string;
  currentInstallment: number | null; remainingInstallments: number;
  /** Mes que ya existe donde se ve: el de esa cuota o, si no lo hay, el actual. */
  month: string;
}
export interface SettingsPocket { id: string; name: string; accountId: string; monthlyLimitCents: number }
export interface SettingsFund { id: string; name: string; accountId: string; monthlyAllocationCents: number; balanceCents: number }
export interface Preferences { emailNotifications: boolean; pushNotifications: boolean }
/** Cómo entra el usuario en su cuenta. */
export interface Access { email: string; hasPassword: boolean; hasGoogle: boolean }
export interface SettingsView {
  accounts: SettingsAccount[]; categories: SettingsCategory[]; recurring: SettingsRecurring[]; purchases: SettingsPurchase[];
  pockets: SettingsPocket[]; funds: SettingsFund[]; preferences: Preferences; access: Access;
}
export const settingsKey = ['settings'] as const;
export const ACCOUNT_TYPE_LABEL: Record<AccountType, string> = {
  checking: 'Cuenta corriente', savings: 'Ahorro', joint: 'Conjunta', credit_card: 'Tarjeta de crédito', investment: 'Inversión',
};
/** Cuentas que pueden recibir ahorro (mismo filtro que SplitDialog). */
export const SAVINGS_TARGET = (t: AccountType) => t !== 'credit_card' && t !== 'joint';
