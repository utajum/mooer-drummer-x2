// MOOER DRUMMER X2 - Device State Store (Zustand Vanilla)
// Manages WebHID device state

import { createStore } from "zustand/vanilla";
import {
  NUM_BANKS,
  NUM_SLOTS,
  createBpmPacket,
  createStateRequestPacket,
  MIN_BPM,
  MAX_BPM,
} from "../lib/config";

export type DeviceState = "RUNNING" | "STOPPED" | null;

// Tempo mode: Global = single BPM for all slots, Parts = per-slot BPM
export type TempoMode = "global" | "parts";

// Slot info structure - contains the genre/pattern assignment for a slot
export interface SlotInfo {
  genreNum: number;
  patternNum: number;
  genreName: string;
  timeSig: string;
  barLength: number;  // 1, 2, 4, or 8 bars
  tempo: number;      // Per-slot tempo (used in Parts mode)
  isLoaded: boolean;  // Whether this slot's data has been loaded from device
}

// Pattern metadata from Type 0x69 packet
// Stores per-pattern default settings (tempo, time sig, bar length)
// Key format: "genre-pattern" (e.g., "9-5" for Country pattern 5)
export interface PatternMetadata {
  genreNum: number;
  patternNum: number;
  timeSig: string;
  barLength: number;
  tempo: number;
}

// Slot enumeration state
export type EnumerationState = "idle" | "running" | "complete" | "error";

export interface DeviceStoreState {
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
  enumerationTotal: number;    // 77 total slots

  // UI selection state (for clicking on grid)
  selectedBank: number | null;
  selectedSlot: number | null;

  // Playing slot info (which slot is currently playing)
  playingBank: number | null;
  playingSlot: number | null;
  playingProgress: number; // 0-100 percentage

  // Timestamp of last user-initiated action (for debouncing STATUS packet updates)
  // Used to prevent stale STATUS packets from overwriting user changes
  lastUserActionTime: number;
}

export interface DeviceStoreActions {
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
  
  // Real-time bank slot updates (from STATUS packets)
  updateCurrentBankSlots: (bankIdx: number, slots: SlotInfo[]) => void;

  // Pattern metadata updates (from Type 0x69)
  setPatternMetadata: (genreNum: number, patternNum: number, meta: Omit<PatternMetadata, 'genreNum' | 'patternNum'>) => void;
  getPatternMetadata: (genreNum: number, patternNum: number) => PatternMetadata | undefined;
  clearPatternMetadata: () => void;

  // Slot enumeration
  setEnumerationState: (state: EnumerationState) => void;
  setEnumerationProgress: (progress: number) => void;
  incrementEnumerationProgress: () => void;

  // Tempo mode
  setTempoMode: (mode: TempoMode) => void;

  // UI selection
  setSelectedBankSlot: (bank: number | null, slot: number | null) => void;

  // Playing state
  setPlayingBankSlot: (bank: number | null, slot: number | null) => void;
  setPlayingProgress: (progress: number) => void;

  // User action tracking (for debouncing)
  markUserAction: () => void;
  getTimeSinceUserAction: () => number;

  // Reset
  reset: () => void;
}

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
        genreNum: -1,        // -1 indicates not loaded
        patternNum: -1,      // -1 indicates not loaded
        genreName: "",       // Empty until loaded
        timeSig: "?/?",      // Unknown until loaded
        barLength: 0,        // Unknown until loaded
        tempo: 0,            // Unknown until loaded
        isLoaded: false,     // Not yet queried from device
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
  tempoMode: "global",  // Default to Global tempo mode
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
  lastUserActionTime: 0,  // Timestamp of last user-initiated action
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

    setTargetBpm: async (bpm) => {
      const state = get();
      if (!state.device || !state.device.opened) return;

      // Clamp BPM to valid range (40-260)
      const clampedBpm = Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(bpm)));

      // Mark user action for debouncing STATUS packet updates
      set({ targetBpm: clampedBpm, lastUserActionTime: Date.now() });

      try {
        // Send BPM change to device using 16-bit little-endian encoding
        const packet = createBpmPacket(clampedBpm);
        await state.device.sendReport(0, packet as BufferSource);

        // Wait for device to process, then request state update so UI reflects actual device state
        await new Promise((resolve) => setTimeout(resolve, 200));
        const statePacket = createStateRequestPacket();
        await state.device.sendReport(0, statePacket as BufferSource);
      } catch (err) {
        console.error("BPM send error:", err);
      }
    },

    setBeatPosition: (beatPosition) =>
      set((state) => {
        // Calculate progress percentage
        const maxBeat = state.maxBeatPosition > 0 ? state.maxBeatPosition : 1;
        const progress = Math.round((beatPosition / maxBeat) * 100);
        return {
          beatPosition,
          maxBeatPosition:
            beatPosition > state.maxBeatPosition
              ? beatPosition
              : state.maxBeatPosition,
          playingProgress: progress,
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
      if (grid.length === NUM_BANKS && grid.every(bank => bank.length === NUM_SLOTS)) {
        set({ slotGrid: grid });
      } else {
        console.warn('Invalid slot grid dimensions, expected', NUM_BANKS, 'x', NUM_SLOTS);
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
    
    // Real-time update of current bank's 7 slots from STATUS packet
    // Called every STATUS packet (~10-20 Hz) when connection is complete
    updateCurrentBankSlots: (bankIdx, slots) => {
      const state = get();
      if (bankIdx < 0 || bankIdx >= NUM_BANKS || slots.length !== NUM_SLOTS) {
        return;
      }
      
      // Only update if data actually changed (avoid unnecessary re-renders)
      const currentBank = state.slotGrid[bankIdx];
      let hasChanges = false;
      
      for (let i = 0; i < NUM_SLOTS; i++) {
        const curr = currentBank[i];
        const next = slots[i];
        if (curr.genreNum !== next.genreNum ||
            curr.patternNum !== next.patternNum ||
            curr.tempo !== next.tempo ||
            curr.barLength !== next.barLength) {
          hasChanges = true;
          break;
        }
      }
      
      if (hasChanges) {
        const newGrid = [...state.slotGrid];
        newGrid[bankIdx] = slots;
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

    setEnumerationProgress: (enumerationProgress) => set({ enumerationProgress }),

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

    setPlayingBankSlot: (playingBank, playingSlot) =>
      set({ playingBank, playingSlot }),

    setPlayingProgress: (playingProgress) => set({ playingProgress }),

    // Mark that a user action just occurred (for debouncing STATUS packet updates)
    markUserAction: () => set({ lastUserActionTime: Date.now() }),

    // Get milliseconds since last user action
    getTimeSinceUserAction: () => {
      const state = get();
      return Date.now() - state.lastUserActionTime;
    },

    reset: () => set({ 
      ...initialState, 
      slotGrid: createDefaultSlotGrid(),
      patternMetadata: new Map(),
      lastUserActionTime: 0,
    }),
  })
);

// Export getState and subscribe for direct access
export const getDeviceState = () => deviceStore.getState();
export const subscribeDevice = deviceStore.subscribe;
