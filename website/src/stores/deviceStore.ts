// MOOER DRUMMER X2 - Device State Store (Zustand Vanilla)
// Manages WebHID device state

import { createStore } from "zustand/vanilla";
import {
  NUM_BANKS,
  NUM_SLOTS,
  GENRES,
  TIME_SIGNATURES,
  createSettingsPacket,
  createStateRequestPacket,
  CMD_MODE_BPM,
  MIN_BPM,
  MAX_BPM,
} from "../lib/config";

export type DeviceState = "RUNNING" | "STOPPED" | null;

// Slot info structure
export interface SlotInfo {
  genreNum: number;
  patternNum: number;
  genreName: string;
  timeSig: string;
}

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

  // Slot grid (7 banks x 7 slots)
  slotGrid: SlotInfo[][];

  // UI selection state (for clicking on grid)
  selectedBank: number | null;
  selectedSlot: number | null;

  // Playing slot info (which slot is currently playing)
  playingBank: number | null;
  playingSlot: number | null;
  playingProgress: number; // 0-100 percentage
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
  setBarLength: (barLength: number) => void;
  setBank: (bank: number) => void;
  setSlot: (slot: number) => void;
  setBankSlot: (bank: number, slot: number) => void;

  // Slot grid updates
  setSlotInfo: (bank: number, slot: number, info: SlotInfo) => void;
  initializeSlotGrid: () => void;

  // UI selection
  setSelectedBankSlot: (bank: number | null, slot: number | null) => void;

  // Playing state
  setPlayingBankSlot: (bank: number | null, slot: number | null) => void;
  setPlayingProgress: (progress: number) => void;

  // Reset
  reset: () => void;
}

// Create default slot grid with Pop patterns
function createDefaultSlotGrid(): SlotInfo[][] {
  const grid: SlotInfo[][] = [];
  for (let bank = 0; bank < NUM_BANKS; bank++) {
    const bankSlots: SlotInfo[] = [];
    for (let slot = 0; slot < NUM_SLOTS; slot++) {
      // Default all slots to Pop genre, pattern 1
      bankSlots.push({
        genreNum: 0,
        patternNum: 0,
        genreName: GENRES[0],
        timeSig: TIME_SIGNATURES[0]?.[0] || "4/4",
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
  slotGrid: createDefaultSlotGrid(),
  selectedBank: null,
  selectedSlot: null,
  playingBank: null,
  playingSlot: null,
  playingProgress: 0,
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

    setBpm: (currentBpm) => set({ currentBpm }),

    setTargetBpm: async (bpm) => {
      const state = get();
      if (!state.device || !state.device.opened) return;

      // Clamp BPM to valid range using config constants
      const clampedBpm = Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(bpm)));

      // Update target immediately for UI responsiveness
      set({ targetBpm: clampedBpm });

      try {
        // Send BPM change to device
        const packet = createSettingsPacket(CMD_MODE_BPM, [clampedBpm, 0x00]);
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
        newGrid[state.currentBank][state.currentSlot] = {
          genreNum: currentGenreNum,
          patternNum: currentPattern,
          genreName: currentGenre,
          timeSig: currentTimeSig,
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

    setSelectedBankSlot: (selectedBank, selectedSlot) =>
      set({ selectedBank, selectedSlot }),

    setPlayingBankSlot: (playingBank, playingSlot) =>
      set({ playingBank, playingSlot }),

    setPlayingProgress: (playingProgress) => set({ playingProgress }),

    reset: () => set({ ...initialState, slotGrid: createDefaultSlotGrid() }),
  })
);

// Export getState and subscribe for direct access
export const getDeviceState = () => deviceStore.getState();
export const subscribeDevice = deviceStore.subscribe;
