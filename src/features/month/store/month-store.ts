import { create } from 'zustand';
import { addMonths, currentYearMonth, type YearMonth } from '@/lib/year-month';

interface MonthState {
  /** Mes que se está viendo. */
  ym: YearMonth;
  /** Mes en curso. */
  current: YearMonth;
  shift: (n: number) => void;
  reset: () => void;
  goTo: (ym: YearMonth) => void;
  /** Pone al día `current`; quien miraba el mes en curso pasa también al nuevo. */
  syncCurrent: (now?: Date) => void;
}

export const useMonthStore = create<MonthState>()((set) => ({
  ym: currentYearMonth(),
  current: currentYearMonth(),
  shift: (n) => set((state) => ({ ym: addMonths(state.ym, n) })),
  reset: () => {
    const current = currentYearMonth();
    set({ ym: current, current });
  },
  goTo: (ym) => set({ ym }),
  syncCurrent: (now) => set((state) => {
    const current = currentYearMonth(now);
    if (current === state.current) return state;
    return { current, ym: state.ym === state.current ? current : state.ym };
  }),
}));
