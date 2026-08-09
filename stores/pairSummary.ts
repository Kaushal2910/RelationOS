import { create } from 'zustand';

/**
 * Pairing summary state (migration 0015 "Solo Mode"). When two solo users
 * pair, `merge_solo_data_on_pair()` auto-matches their common likes; instead
 * of N match overlays we show ONE summary popup with the count.
 */
interface PairSummaryState {
  visible: boolean;
  commonCount: number;
  show: (commonCount: number) => void;
  dismiss: () => void;
}

export const usePairSummaryStore = create<PairSummaryState>((set) => ({
  visible: false,
  commonCount: 0,
  show: (commonCount) => set({ visible: true, commonCount }),
  dismiss: () => set({ visible: false, commonCount: 0 }),
}));
