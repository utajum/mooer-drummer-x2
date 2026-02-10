// MOOER DRUMMER X2 - Device State Store (Zustand Vanilla)
// Manages WebHID device state

import { createStore } from "zustand/vanilla";
import {
  NUM_BANKS,
  NUM_SLOTS,
  MIN_BPM,
  MAX_BPM,
} from "../lib/protocol/constants";

export type DeviceState = "RUNNING" | "STOPPED" | null;

// Tempo mode: Global = single BPM for all slots, Parts = per-slot BPM
export type TempoMode = "global" | "parts";

// Slot info structure - contains the genre/pattern assignment for a slot
export type SlotInfo = {
  genreNum: number;
  patternNum: number;
  genreName: string;
  timeSig: string;
  barLength: number; // 1, 2, 4, or 8 bars
  tempo: number; // Per-slot tempo (used in Parts mode)
  isLoaded: boolean; // Whether this slot's data has been loaded from device
};

// Pattern metadata from Type 0x69 packet
// Stores per-pattern default settings (tempo, time sig, bar length)
// Key format: "genre-pattern" (e.g., "9-5" for Country pattern 5)
export type PatternMetadata = {
  genreNum: number;
  patternNum: number;
  timeSig: string;
  barLength: number;
  tempo: number;
};

// Slot enumeration state
export type EnumerationState = "idle" | "running" | "complete" | "error";

export type DeviceStoreState = {
  // WebHID device reference
  device: HIDDevice | null;

  // Device information
  deviceName: string | null;
  firmwareVersion: string | null;

  // Playback state
  currentState: DeviceState;
  connectionComplete: boolean;
  isPlaying: boolean;

  // BPM and timing
  currentBpm: number | null;
  targetBpm: number | null; // User-requested BPM (for UI controls)
  beatPosition: number | null;
  maxBeatPosition: number;

  // Pattern information
  currentGenre: string | null;
  currentGenreNum: number | null;
  currentPattern: number | null;
  currentTimeSig: string | null;
  currentBarLength: number | null;
  currentBank: number | null;
  currentSlot: number | null;

  // Tempo mode (Global vs Parts)
  // Global: single BPM applies to all slots
  // Parts: each slot can have its own BPM
  tempoMode: TempoMode;

  // Slot grid (11 banks x 7 slots = 77 total slots)
  // CORRECTED: Device has 11 banks, not 7
  slotGrid: SlotInfo[][];

  // Pattern metadata from Type 0x69 (per-pattern settings)
  // Key format: "genre-pattern" (e.g., "9-5" for Country pattern 5)
  patternMetadata: Map<string, PatternMetadata>;

  // Slot enumeration state (for populating grid on connect)
  enumerationState: EnumerationState;
  enumerationProgress: number; // 0-77 (number of slots queried)
  enumerationTotal: number; // 77 total slots

  // UI selection state (for clicking on grid)
  selectedBank: number | null;
  selectedSlot: number | null;

  // Playing slot info (which slot is currently playing - green indicator)
  // This only changes when beat position jumps backward (actual slot switch)
  playingBank: number | null;
  playingSlot: number | null;
  playingProgress: number; // 0-100 percentage (legacy, kept for compatibility)

  // Pending slot (queued to play when current pattern ends - yellow indicator)
  // When user clicks a new slot while playing, it's queued here
  // and promoted to playing when the beat position jumps backward
  pendingPlayingBank: number | null;
  pendingPlayingSlot: number | null;

  // Progress tracking
  // progressBank/progressSlot: where progress data is calculated (follows device beat position)
  // displayProgressBank/displayProgressSlot: where progress bar is DRAWN (stays on old slot during transition)
  progressBank: number | null;
  progressSlot: number | null;
  progressValue: number; // 0-100 percentage
  progressMaxBeat: number; // Max beat position seen for current progress slot
  
  // Display progress slot - this is where the progress bar is VISUALLY shown
  // During transitions, this stays on the OLD slot while progressBank/Slot may change
  displayProgressBank: number | null;
  displayProgressSlot: number | null;
  
  // Transition state - when pending slot exists, we continue local timer
  // until progress reaches 100% or times out, then switch display to new slot
  transitionStartTime: number | null; // Timestamp when transition started (pending slot was set)
  transitionFrozenProgress: number; // Progress value when transition started (to continue from)
};

export type DeviceStoreActions = {
  // Device connection
  setDevice: (device: HIDDevice | null) => void;
  setDeviceInfo: (name: string, firmware: string) => void;
  setConnectionComplete: (complete: boolean) => void;

  // State updates
  setState: (state: DeviceState) => void;
  setIsPlaying: (isPlaying: boolean) => void;
  setBpm: (bpm: number) => void;
  setTargetBpm: (bpm: number) => void; // Central BPM change from UI
  setBeatPosition: (position: number) => void;
  setMaxBeatPosition: (max: number) => void;

  // Pattern updates
  setGenrePattern: (
    genreNum: number,
    genre: string,
    pattern: number,
    timeSig: string
  ) => void;
  setTimeSig: (timeSig: string) => void;
  setBarLength: (barLength: number) => void;
  setBank: (bank: number) => void;
  setSlot: (slot: number) => void;
  setBankSlot: (bank: number, slot: number) => void;

  // Slot grid updates
  setSlotInfo: (bank: number, slot: number, info: SlotInfo) => void;
  initializeSlotGrid: () => void;
  populateSlotGrid: (grid: SlotInfo[][]) => void;
  markSlotLoaded: (bank: number, slot: number) => void;

  // Pattern metadata updates (from Type 0x69)
  setPatternMetadata: (
    genreNum: number,
    patternNum: number,
    meta: Omit<PatternMetadata, "genreNum" | "patternNum">
  ) => void;
  getPatternMetadata: (
    genreNum: number,
    patternNum: number
  ) => PatternMetadata | undefined;
  clearPatternMetadata: () => void;

  // Slot enumeration
  setEnumerationState: (state: EnumerationState) => void;
  setEnumerationProgress: (progress: number) => void;
  incrementEnumerationProgress: () => void;

  // Tempo mode
  setTempoMode: (mode: TempoMode) => void;

  // UI selection
  setSelectedBankSlot: (bank: number | null, slot: number | null) => void;

  // Playing state (green indicator - only changes on beat jump)
  setPlayingBankSlot: (bank: number | null, slot: number | null) => void;
  setPlayingProgress: (progress: number) => void;

  // Pending playing slot (yellow indicator - queued to play next)
  setPendingPlayingBankSlot: (bank: number | null, slot: number | null) => void;
  clearPendingPlayingBankSlot: () => void;

  // Progress tracking
  setProgressSlot: (bank: number | null, slot: number | null) => void;
  setProgressValue: (value: number) => void;
  setProgressMaxBeat: (maxBeat: number) => void;
  clearProgress: () => void;
  
  // Display progress (where the progress bar is drawn)
  setDisplayProgressSlot: (bank: number | null, slot: number | null) => void;
  
  // Transition management
  startTransition: () => void; // Called when pending slot is set - freezes current progress
  completeTransition: () => void; // Called when progress reaches 100% or timeout - switches to pending slot
  cancelTransition: () => void; // Called on stop - clears transition state

  // Reset
  reset: () => void;
};

// Create default slot grid with unloaded slots
// Grid is 11 banks x 7 slots = 77 total slots
function createDefaultSlotGrid(): SlotInfo[][] {
  const grid: SlotInfo[][] = [];
  for (let bank = 0; bank < NUM_BANKS; bank++) {
    const bankSlots: SlotInfo[] = [];
    for (let slot = 0; slot < NUM_SLOTS; slot++) {
      // Default all slots to "not loaded" state
      // Will be populated during slot enumeration
      bankSlots.push({
        genreNum: -1, // -1 indicates not loaded
        patternNum: -1, // -1 indicates not loaded
        genreName: "", // Empty until loaded
        timeSig: "?/?", // Unknown until loaded
        barLength: 0, // Unknown until loaded
        tempo: 0, // Unknown until loaded
        isLoaded: false, // Not yet queried from device
      });
    }
    grid.push(bankSlots);
  }
  return grid;
}

const initialState: DeviceStoreState = {
  device: null,
  deviceName: null,
  firmwareVersion: null,
  currentState: null,
  connectionComplete: false,
  isPlaying: false,
  currentBpm: null,
  targetBpm: null,
  beatPosition: null,
  maxBeatPosition: 0,
  currentGenre: null,
  currentGenreNum: null,
  currentPattern: null,
  currentTimeSig: null,
  currentBarLength: null,
  currentBank: null,
  currentSlot: null,
  tempoMode: "global", // Default to Global tempo mode
  slotGrid: createDefaultSlotGrid(),
  patternMetadata: new Map(),
  enumerationState: "idle",
  enumerationProgress: 0,
  enumerationTotal: NUM_BANKS * NUM_SLOTS, // 77
  selectedBank: null,
  selectedSlot: null,
  playingBank: null,
  playingSlot: null,
  playingProgress: 0,
  pendingPlayingBank: null,
  pendingPlayingSlot: null,
  progressBank: null,
  progressSlot: null,
  progressValue: 0,
  progressMaxBeat: 0,
  displayProgressBank: null,
  displayProgressSlot: null,
  transitionStartTime: null,
  transitionFrozenProgress: 0,
};

export const deviceStore = createStore<DeviceStoreState & DeviceStoreActions>(
  (set, get) => ({
    ...initialState,

    setDevice: (device) => set({ device }),

    setDeviceInfo: (deviceName, firmwareVersion) =>
      set({ deviceName, firmwareVersion }),

    setConnectionComplete: (connectionComplete) => set({ connectionComplete }),

    setState: (currentState) => {
      const isPlaying = currentState === "RUNNING";
      set({ currentState, isPlaying });
    },

    setIsPlaying: (isPlaying) => set({ isPlaying }),

    setBpm: (currentBpm) => set({ currentBpm, targetBpm: null }), // Clear targetBpm when device reports actual BPM

    setTargetBpm: (bpm) => {
      const clampedBpm = Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(bpm)));
      set({ targetBpm: clampedBpm });
    },

    setBeatPosition: (beatPosition) =>
      set((state) => {
        // Calculate global progress percentage (legacy)
        const maxBeat = state.maxBeatPosition > 0 ? state.maxBeatPosition : 1;
        const legacyProgress = Math.round((beatPosition / maxBeat) * 100);
        
        // Update progress for the current progress slot
        let newProgressValue = state.progressValue;
        let newProgressMaxBeat = state.progressMaxBeat;
        
        if (state.progressBank !== null && state.progressSlot !== null) {
          // Track max beat position for this slot
          newProgressMaxBeat = Math.max(beatPosition, state.progressMaxBeat);
          
          // Calculate progress percentage
          // Use slot's max beat if known, otherwise use global max as fallback
          let effectiveMaxBeat = state.progressMaxBeat;
          if (effectiveMaxBeat === 0 || effectiveMaxBeat < beatPosition) {
            // First playback or max not yet established - use global max as fallback
            effectiveMaxBeat = state.maxBeatPosition > beatPosition 
              ? state.maxBeatPosition 
              : newProgressMaxBeat;
          }
          
          // Ensure we have a valid denominator
          const maxForCalc = effectiveMaxBeat > 0 ? effectiveMaxBeat : 1;
          newProgressValue = Math.min(Math.round((beatPosition / maxForCalc) * 100), 100);
        }
        
        return {
          beatPosition,
          maxBeatPosition: Math.max(beatPosition, state.maxBeatPosition),
          playingProgress: legacyProgress,
          progressValue: newProgressValue,
          progressMaxBeat: newProgressMaxBeat,
        };
      }),

    setMaxBeatPosition: (maxBeatPosition) => set({ maxBeatPosition }),

    setGenrePattern: (
      currentGenreNum,
      currentGenre,
      currentPattern,
      currentTimeSig
    ) => {
      const state = get();
      // Also update the slot grid if we have a current bank/slot
      if (state.currentBank !== null && state.currentSlot !== null) {
        const newGrid = [...state.slotGrid];
        newGrid[state.currentBank] = [...newGrid[state.currentBank]];
        const existingSlot = newGrid[state.currentBank][state.currentSlot];
        newGrid[state.currentBank][state.currentSlot] = {
          genreNum: currentGenreNum,
          patternNum: currentPattern,
          genreName: currentGenre,
          // Preserve existing timeSig from Type 0x69 - Mode 0x94 will update if needed
          timeSig: existingSlot?.timeSig ?? currentTimeSig,
          barLength: existingSlot?.barLength ?? 4,
          tempo: existingSlot?.tempo ?? state.currentBpm ?? 110,
          isLoaded: true,
        };
        set({
          currentGenreNum,
          currentGenre,
          currentPattern,
          currentTimeSig,
          currentBarLength: null,
          slotGrid: newGrid,
        });
      } else {
        set({
          currentGenreNum,
          currentGenre,
          currentPattern,
          currentTimeSig,
          currentBarLength: null,
        });
      }
    },

    setTimeSig: (currentTimeSig) => set({ currentTimeSig }),

    setBarLength: (currentBarLength) => set({ currentBarLength }),

    setBank: (currentBank) => set({ currentBank }),

    setSlot: (currentSlot) => set({ currentSlot }),

    setBankSlot: (bank, slot) =>
      set({
        currentBank: bank,
        currentSlot: slot,
        selectedBank: bank,
        selectedSlot: slot,
      }),

    setSlotInfo: (bank, slot, info) => {
      const state = get();
      const newGrid = [...state.slotGrid];
      newGrid[bank] = [...newGrid[bank]];
      newGrid[bank][slot] = info;
      set({ slotGrid: newGrid });
    },

    initializeSlotGrid: () => {
      set({ slotGrid: createDefaultSlotGrid() });
    },

    populateSlotGrid: (grid) => {
      // Populate slot grid from device data (e.g., from Type 0x69 packet)
      // Validate grid dimensions
      if (
        grid.length === NUM_BANKS &&
        grid.every((bank) => bank.length === NUM_SLOTS)
      ) {
        set({ slotGrid: grid });
      } else {
        console.warn(
          "Invalid slot grid dimensions, expected",
          NUM_BANKS,
          "x",
          NUM_SLOTS
        );
      }
    },

    markSlotLoaded: (bank, slot) => {
      const state = get();
      if (bank >= 0 && bank < NUM_BANKS && slot >= 0 && slot < NUM_SLOTS) {
        const newGrid = [...state.slotGrid];
        newGrid[bank] = [...newGrid[bank]];
        newGrid[bank][slot] = { ...newGrid[bank][slot], isLoaded: true };
        set({ slotGrid: newGrid });
      }
    },

    // Pattern metadata (from Type 0x69)
    setPatternMetadata: (genreNum, patternNum, meta) => {
      const state = get();
      const key = `${genreNum}-${patternNum}`;
      const newMap = new Map(state.patternMetadata);
      newMap.set(key, {
        genreNum,
        patternNum,
        ...meta,
      });
      set({ patternMetadata: newMap });
    },

    getPatternMetadata: (genreNum, patternNum) => {
      const state = get();
      const key = `${genreNum}-${patternNum}`;
      return state.patternMetadata.get(key);
    },

    clearPatternMetadata: () => {
      set({ patternMetadata: new Map() });
    },

    // Slot enumeration
    setEnumerationState: (enumerationState) => set({ enumerationState }),

    setEnumerationProgress: (enumerationProgress) =>
      set({ enumerationProgress }),

    incrementEnumerationProgress: () => {
      const state = get();
      set({ enumerationProgress: state.enumerationProgress + 1 });
    },

    setTempoMode: (tempoMode) => {
      set({ tempoMode });
      // Note: Tempo mode commands are sent via tempoModeControl.ts sendTempoModeCommand()
      // This setter is for UI state - the actual device command is handled separately
    },

    setSelectedBankSlot: (selectedBank, selectedSlot) =>
      set({ selectedBank, selectedSlot }),

    setPlayingBankSlot: (playingBank, playingSlot) => {
      set({ playingBank, playingSlot });
    },

    setPlayingProgress: (playingProgress) => set({ playingProgress }),

    setPendingPlayingBankSlot: (pendingPlayingBank, pendingPlayingSlot) => {
      set({ pendingPlayingBank, pendingPlayingSlot });
    },

    clearPendingPlayingBankSlot: () =>
      set({ pendingPlayingBank: null, pendingPlayingSlot: null }),

    // Progress tracking
    setProgressSlot: (progressBank, progressSlot) => {
      const state = get();
      // When switching to a new progress slot, reset max beat
      // Also update display slot if NOT in transition
      if (state.transitionStartTime === null) {
        set({ 
          progressBank, 
          progressSlot, 
          progressMaxBeat: 0,
          displayProgressBank: progressBank,
          displayProgressSlot: progressSlot,
        });
      } else {
        // During transition, only update progress tracking, not display
        set({ progressBank, progressSlot, progressMaxBeat: 0 });
      }
    },

    setProgressValue: (progressValue) => {
      set({ progressValue });
    },

    setProgressMaxBeat: (progressMaxBeat) => {
      set({ progressMaxBeat });
    },

    clearProgress: () => {
      set({
        progressBank: null,
        progressSlot: null,
        progressValue: 0,
        progressMaxBeat: 0,
        displayProgressBank: null,
        displayProgressSlot: null,
      });
    },
    
    setDisplayProgressSlot: (displayProgressBank, displayProgressSlot) => {
      set({ displayProgressBank, displayProgressSlot });
    },

    // Transition management
    startTransition: () => {
      const state = get();
      // Freeze current progress value and start transition timer
      set({
        transitionStartTime: Date.now(),
        transitionFrozenProgress: state.progressValue,
      });
    },

    completeTransition: () => {
      const state = get();
      // Switch progress to pending slot
      if (state.pendingPlayingBank !== null && state.pendingPlayingSlot !== null) {
        console.log(`[Progress] Completing transition to Bank ${state.pendingPlayingBank + 1} Slot ${state.pendingPlayingSlot + 1}`);
        set({
          // Move playing indicator to new slot
          playingBank: state.pendingPlayingBank,
          playingSlot: state.pendingPlayingSlot,
          // Move progress to new slot (both tracking AND display)
          progressBank: state.pendingPlayingBank,
          progressSlot: state.pendingPlayingSlot,
          progressValue: 0,
          progressMaxBeat: 0,
          displayProgressBank: state.pendingPlayingBank,
          displayProgressSlot: state.pendingPlayingSlot,
          // Clear pending and transition state
          pendingPlayingBank: null,
          pendingPlayingSlot: null,
          transitionStartTime: null,
          transitionFrozenProgress: 0,
        });
      }
    },

    cancelTransition: () => {
      set({
        transitionStartTime: null,
        transitionFrozenProgress: 0,
      });
    },

    reset: () =>
      set({
        ...initialState,
        slotGrid: createDefaultSlotGrid(),
        patternMetadata: new Map(),
        pendingPlayingBank: null,
        pendingPlayingSlot: null,
        progressBank: null,
        progressSlot: null,
        progressValue: 0,
        progressMaxBeat: 0,
        displayProgressBank: null,
        displayProgressSlot: null,
        transitionStartTime: null,
        transitionFrozenProgress: 0,
      }),
  })
);

// Export getState and subscribe for direct access
export const getDeviceState = () => deviceStore.getState();
export const subscribeDevice = deviceStore.subscribe;

// Type alias for device state snapshot (used in UI components)
export type DeviceStateSnapshot = ReturnType<typeof getDeviceState>;

// Helper to check if device is fully connected and initialized
export function isFullyConnected(): boolean {
  const state = deviceStore.getState();
  return !!(state.device?.opened && state.connectionComplete);
}
