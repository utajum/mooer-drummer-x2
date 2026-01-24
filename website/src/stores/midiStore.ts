// MOOER DRUMMER X2 - MIDI State Store (Zustand Vanilla)
// Manages Web MIDI API state

import { createStore } from "zustand/vanilla";

export interface MIDIStoreState {
  // Web MIDI Access object
  midiAccess: MIDIAccess | null;

  // Selected MIDI output device
  selectedOutput: MIDIOutput | null;
  selectedOutputId: string | null;
  selectedOutputName: string | null;

  // Connection status
  isConnected: boolean;

  // Sync status
  isSyncing: boolean;

  // Current BPM being sent via MIDI clock
  currentMidiBpm: number | null;

  // Clock running state
  clockRunning: boolean;
}

export interface MIDIStoreActions {
  // MIDI Access
  setMidiAccess: (access: MIDIAccess | null) => void;

  // Output selection
  setSelectedOutput: (
    output: MIDIOutput | null,
    id: string | null,
    name: string | null,
  ) => void;

  // Connection state
  setConnected: (connected: boolean) => void;

  // Sync state
  setSyncing: (syncing: boolean) => void;
  setCurrentMidiBpm: (bpm: number | null) => void;
  setClockRunning: (running: boolean) => void;

  // Reset
  reset: () => void;
}

const initialState: MIDIStoreState = {
  midiAccess: null,
  selectedOutput: null,
  selectedOutputId: null,
  selectedOutputName: null,
  isConnected: false,
  isSyncing: false,
  currentMidiBpm: null,
  clockRunning: false,
};

export const midiStore = createStore<MIDIStoreState & MIDIStoreActions>(
  (set) => ({
    ...initialState,

    setMidiAccess: (midiAccess) => set({ midiAccess }),

    setSelectedOutput: (selectedOutput, selectedOutputId, selectedOutputName) =>
      set({
        selectedOutput,
        selectedOutputId,
        selectedOutputName,
        isConnected: selectedOutput !== null,
      }),

    setConnected: (isConnected) => set({ isConnected }),

    setSyncing: (isSyncing) => set({ isSyncing }),

    setCurrentMidiBpm: (currentMidiBpm) => set({ currentMidiBpm }),

    setClockRunning: (clockRunning) => set({ clockRunning }),

    reset: () => set(initialState),
  }),
);

// Export getState and subscribe for direct access
export const getMidiState = () => midiStore.getState();
export const subscribeMidi = midiStore.subscribe;
