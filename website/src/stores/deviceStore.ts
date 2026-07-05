// MOOER DRUMMER X2 - Device State Store (Zustand Vanilla)
// Manages WebHID device state

import { createStore } from "zustand/vanilla";
import {
  NUM_BANKS,
  NUM_SLOTS,
  MIN_BPM,
  MAX_BPM,
} from "../lib/protocol/constants";
import { getMaxBeat, DEFAULT_MAX_BEAT } from "../lib/protocol/patternLengths";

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

// Slot enumeration state
export type EnumerationState = "idle" | "running" | "complete" | "error";

// Save command lifecycle (SAVE button feedback)
// idle -> saving (0x9C sent) -> saved (0x9C confirmation) | failed (timeout/error)
export type SaveStatus = "idle" | "saving" | "saved" | "failed";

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

  // AUDIBLE pattern snapshot - what is actually sounding right now.
  // During a pending transition, currentGenre/currentPattern describe the QUEUED
  // pattern (0x93 echo arrives immediately), while the old pattern keeps sounding
  // until the beat wraps. The playing slot's card must display THESE values,
  // never the queued ones - otherwise the old card flashes the next pattern name.
  playingGenreNum: number | null;
  playingPatternNum: number | null;
  playingGenreName: string | null;

  // Save command lifecycle (drives SAVE button feedback)
  saveStatus: SaveStatus;

  // Pending slot (queued to play when current pattern ends - yellow indicator)
  // When user clicks a new slot while playing, it's queued here
  // and promoted to playing when the beat position jumps backward
  pendingPlayingBank: number | null;
  pendingPlayingSlot: number | null;

  // Progress tracking
  // progressBank/progressSlot: where the progress bar is drawn and tracked
  progressBank: number | null;
  progressSlot: number | null;
  progressValue: number; // 0-100 percentage
  progressMaxBeat: number; // Max beat position for current progress slot (pre-seeded from lookup)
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
  setDeviceBankSlot: (bank: number, slot: number) => void; // Device's notion only, doesn't touch selection

  // Slot grid updates
  setSlotInfo: (bank: number, slot: number, info: SlotInfo) => void;
  initializeSlotGrid: () => void;
  populateSlotGrid: (grid: SlotInfo[][]) => void;
  markSlotLoaded: (bank: number, slot: number) => void;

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

  // Audible pattern snapshot (what is sounding right now)
  setPlayingPatternSnapshot: (
    genreNum: number,
    patternNum: number,
    genreName: string
  ) => void;
  clearPlayingPatternSnapshot: () => void;

  // Save lifecycle
  setSaveStatus: (status: SaveStatus) => void;

  // Pending playing slot (yellow indicator - queued to play next)
  setPendingPlayingBankSlot: (bank: number | null, slot: number | null) => void;
  clearPendingPlayingBankSlot: () => void;

  // Progress tracking
  setProgressSlot: (bank: number | null, slot: number | null) => void;
  setProgressValue: (value: number) => void;
  setProgressMaxBeat: (maxBeat: number) => void;
  clearProgress: () => void;
  
  // Transition management (beat-jump detection completes transitions)
  completeTransition: () => void; // Called when beat jumps back with pending slot — switches playing+progress to pending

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
  enumerationState: "idle",
  enumerationProgress: 0,
  enumerationTotal: NUM_BANKS * NUM_SLOTS, // 77
  selectedBank: null,
  selectedSlot: null,
  playingBank: null,
  playingSlot: null,
  playingProgress: 0,
  playingGenreNum: null,
  playingPatternNum: null,
  playingGenreName: null,
  saveStatus: "idle",
  pendingPlayingBank: null,
  pendingPlayingSlot: null,
  progressBank: null,
  progressSlot: null,
  progressValue: 0,
  progressMaxBeat: 0,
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
          // progressMaxBeat is stable — only changed by:
          //   setProgressSlot() / completeTransition() (pre-seed from lookup)
          //   beat-wrap calibration (in handleBeatPositionUpdate)
          //   genre/pattern change (in handleGenrePatternChange)
          // NOT ratcheted up per-tick — that caused the 100%-stuck bug where
          // Math.max(beat, max) tracked the beat exactly, giving beat/beat = 100% always
          const maxForCalc = newProgressMaxBeat > 0 ? newProgressMaxBeat : 1;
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
      // DERIVED DISPLAY PATTERN: Do NOT mutate slotGrid here.
      // slotGrid is read-only during playback — it only changes from:
      //   - Type 0x69 initial load (full grid)
      //   - Property confirmation packets (timeSig, barLength, tempo)
      // The playing slot's displayed name is derived from live state
      // (currentGenre/currentPattern) in transportPanel.ts getSlotDisplayName().
      set({
        currentGenreNum,
        currentGenre,
        currentPattern,
        currentTimeSig,
        currentBarLength: null,
      });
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

    // Update only the device's notion of bank/slot (from 0x91 echo).
    // Does NOT touch selectedBank/selectedSlot — the user may have already
    // clicked elsewhere, and device echoes for stale clicks should not
    // override the user's current selection.
    setDeviceBankSlot: (bank, slot) =>
      set({
        currentBank: bank,
        currentSlot: slot,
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

    setPlayingPatternSnapshot: (
      playingGenreNum,
      playingPatternNum,
      playingGenreName
    ) => set({ playingGenreNum, playingPatternNum, playingGenreName }),

    clearPlayingPatternSnapshot: () =>
      set({
        playingGenreNum: null,
        playingPatternNum: null,
        playingGenreName: null,
      }),

    setSaveStatus: (saveStatus) => set({ saveStatus }),

    setPendingPlayingBankSlot: (pendingPlayingBank, pendingPlayingSlot) => {
      set({ pendingPlayingBank, pendingPlayingSlot });
    },

    clearPendingPlayingBankSlot: () =>
      set({ pendingPlayingBank: null, pendingPlayingSlot: null }),

    // Progress tracking
    setProgressSlot: (progressBank, progressSlot) => {
      // When switching to a new progress slot, pre-seed maxBeat from lookup table
      // Prefer live state (device has already confirmed genre/pattern via 0x93)
      const state = get();
      let seedMaxBeat = DEFAULT_MAX_BEAT;
      if (progressBank !== null && progressSlot !== null) {
        if (state.currentGenreNum !== null && state.currentPattern !== null) {
          seedMaxBeat = getMaxBeat(state.currentGenreNum, state.currentPattern);
        } else {
          // Fallback to slotGrid if live state unavailable (e.g., initial connect)
          const slotInfo = state.slotGrid[progressBank]?.[progressSlot];
          if (slotInfo && slotInfo.genreNum >= 0 && slotInfo.patternNum >= 0) {
            seedMaxBeat = getMaxBeat(slotInfo.genreNum, slotInfo.patternNum);
          }
        }
      }
      set({ 
        progressBank, 
        progressSlot, 
        progressMaxBeat: seedMaxBeat,
        progressValue: 0,
        maxBeatPosition: 0, // Reset global max so it doesn't carry stale values
      });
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
      });
    },

    // Transition management (beat-jump detection completes transitions)
    completeTransition: () => {
      const state = get();
      // Switch playing + progress to pending slot
      if (state.pendingPlayingBank !== null && state.pendingPlayingSlot !== null) {
        console.log(`[Progress] Completing transition to Bank ${state.pendingPlayingBank + 1} Slot ${state.pendingPlayingSlot + 1}`);
        // Pre-seed maxBeat + audible snapshot: prefer live state
        // (device has already confirmed the queued genre/pattern via 0x93)
        let seedMaxBeat = DEFAULT_MAX_BEAT;
        let snapGenreNum = state.playingGenreNum;
        let snapPatternNum = state.playingPatternNum;
        let snapGenreName = state.playingGenreName;
        if (state.currentGenreNum !== null && state.currentPattern !== null) {
          seedMaxBeat = getMaxBeat(state.currentGenreNum, state.currentPattern);
          snapGenreNum = state.currentGenreNum;
          snapPatternNum = state.currentPattern;
          snapGenreName = state.currentGenre;
        } else {
          // Fallback to slotGrid if live state unavailable (shouldn't happen during playback)
          const slotInfo = state.slotGrid[state.pendingPlayingBank]?.[state.pendingPlayingSlot];
          if (slotInfo && slotInfo.genreNum >= 0 && slotInfo.patternNum >= 0) {
            seedMaxBeat = getMaxBeat(slotInfo.genreNum, slotInfo.patternNum);
            snapGenreNum = slotInfo.genreNum;
            snapPatternNum = slotInfo.patternNum;
            snapGenreName = slotInfo.genreName;
          }
        }
        set({
          // Move playing indicator to new slot
          playingBank: state.pendingPlayingBank,
          playingSlot: state.pendingPlayingSlot,
          // The queued pattern is now the audible one
          playingGenreNum: snapGenreNum,
          playingPatternNum: snapPatternNum,
          playingGenreName: snapGenreName,
          // Move progress to new slot
          progressBank: state.pendingPlayingBank,
          progressSlot: state.pendingPlayingSlot,
          progressValue: 0,
          progressMaxBeat: seedMaxBeat,
          maxBeatPosition: 0, // Reset global max so it doesn't carry stale values
          // Clear pending
          pendingPlayingBank: null,
          pendingPlayingSlot: null,
        });
      }
    },

    reset: () =>
      set({
        ...initialState,
        slotGrid: createDefaultSlotGrid(),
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
