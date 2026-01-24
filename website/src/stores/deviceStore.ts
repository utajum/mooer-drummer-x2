// MOOER DRUMMER X2 - Device State Store (Zustand Vanilla)
// Manages WebHID device state

import { createStore } from "zustand/vanilla";

export type DeviceState = "RUNNING" | "STOPPED" | null;

export interface DeviceStoreState {
  // WebHID device reference
  device: HIDDevice | null;

  // Device information
  deviceName: string | null;
  firmwareVersion: string | null;

  // Playback state
  currentState: DeviceState;
  connectionComplete: boolean;

  // BPM and timing
  currentBpm: number | null;
  beatPosition: number | null;
  maxBeatPosition: number;

  // Pattern information
  currentGenre: string | null;
  currentGenreNum: number | null;
  currentPattern: number | null;
  currentTimeSig: string | null;
  currentBarLength: number | null;
  currentBank: number | null;
}

export interface DeviceStoreActions {
  // Device connection
  setDevice: (device: HIDDevice | null) => void;
  setDeviceInfo: (name: string, firmware: string) => void;
  setConnectionComplete: (complete: boolean) => void;

  // State updates
  setState: (state: DeviceState) => void;
  setBpm: (bpm: number) => void;
  setBeatPosition: (position: number) => void;
  setMaxBeatPosition: (max: number) => void;

  // Pattern updates
  setGenrePattern: (
    genreNum: number,
    genre: string,
    pattern: number,
    timeSig: string,
  ) => void;
  setBarLength: (barLength: number) => void;
  setBank: (bank: number) => void;

  // Reset
  reset: () => void;
}

const initialState: DeviceStoreState = {
  device: null,
  deviceName: null,
  firmwareVersion: null,
  currentState: null,
  connectionComplete: false,
  currentBpm: null,
  beatPosition: null,
  maxBeatPosition: 0,
  currentGenre: null,
  currentGenreNum: null,
  currentPattern: null,
  currentTimeSig: null,
  currentBarLength: null,
  currentBank: null,
};

export const deviceStore = createStore<DeviceStoreState & DeviceStoreActions>(
  (set) => ({
    ...initialState,

    setDevice: (device) => set({ device }),

    setDeviceInfo: (deviceName, firmwareVersion) =>
      set({ deviceName, firmwareVersion }),

    setConnectionComplete: (connectionComplete) => set({ connectionComplete }),

    setState: (currentState) => set({ currentState }),

    setBpm: (currentBpm) => set({ currentBpm }),

    setBeatPosition: (beatPosition) =>
      set((state) => ({
        beatPosition,
        maxBeatPosition:
          beatPosition > state.maxBeatPosition
            ? beatPosition
            : state.maxBeatPosition,
      })),

    setMaxBeatPosition: (maxBeatPosition) => set({ maxBeatPosition }),

    setGenrePattern: (
      currentGenreNum,
      currentGenre,
      currentPattern,
      currentTimeSig,
    ) =>
      set({
        currentGenreNum,
        currentGenre,
        currentPattern,
        currentTimeSig,
        currentBarLength: null, // Reset bar length on pattern change
      }),

    setBarLength: (currentBarLength) => set({ currentBarLength }),

    setBank: (currentBank) => set({ currentBank }),

    reset: () => set(initialState),
  }),
);

// Export getState and subscribe for direct access
export const getDeviceState = () => deviceStore.getState();
export const subscribeDevice = deviceStore.subscribe;
