// MOOER DRUMMER X2 - MIDI State Store (Zustand Vanilla)
// Manages Web MIDI API state for both input and output

import { createStore } from "zustand/vanilla";

// MIDI Input mode: disabled = manual control, enabled = MIDI input is master
export type MidiInputMode = "disabled" | "enabled";

export type MIDIStoreState = {
  // Web MIDI Access object
  midiAccess: MIDIAccess | null;

  // =========================================================================
  // MIDI OUTPUT STATE
  // =========================================================================
  // Selected MIDI output device
  selectedOutput: MIDIOutput | null;
  selectedOutputId: string | null;
  selectedOutputName: string | null;

  // Output connection status
  isConnected: boolean;

  // Sync status (output)
  isSyncing: boolean;

  // Current BPM being sent via MIDI clock
  currentMidiBpm: number | null;

  // Clock running state (output)
  clockRunning: boolean;

  // =========================================================================
  // MIDI INPUT STATE
  // =========================================================================
  // Selected MIDI input device
  selectedInput: MIDIInput | null;
  selectedInputId: string | null;
  selectedInputName: string | null;

  // Input connection status
  isInputConnected: boolean;

  // Input clock running state (receiving clock ticks)
  isInputRunning: boolean;

  // BPM calculated from incoming MIDI clock
  inputBpm: number | null;

  // Tick count since last MIDI Start (for phase tracking)
  midiInputTickCount: number;

  // MIDI input mode (exclusive control)
  midiInputMode: MidiInputMode;

  // Resync pending flag
  resyncPending: boolean;

  // Last tick timestamp for BPM calculation
  lastTickTime: number | null;

  // =========================================================================
  // FLL SYNC STATE (for UI display)
  // =========================================================================
  // Current tempo correction being applied (BPM offset from MIDI tempo)
  // Positive = local tempo is higher than MIDI, Negative = lower
  syncCorrection: number;
};

export type MIDIStoreActions = {
  // MIDI Access
  setMidiAccess: (access: MIDIAccess | null) => void;

  // =========================================================================
  // OUTPUT ACTIONS
  // =========================================================================
  // Output selection
  setSelectedOutput: (
    output: MIDIOutput | null,
    id: string | null,
    name: string | null
  ) => void;

  // Connection state (output)
  setConnected: (connected: boolean) => void;

  // Sync state (output)
  setSyncing: (syncing: boolean) => void;
  setCurrentMidiBpm: (bpm: number | null) => void;
  setClockRunning: (running: boolean) => void;

  // =========================================================================
  // INPUT ACTIONS
  // =========================================================================
  // Input selection
  setSelectedInput: (
    input: MIDIInput | null,
    id: string | null,
    name: string | null
  ) => void;

  // Input state
  setInputConnected: (connected: boolean) => void;
  setInputRunning: (running: boolean) => void;
  setInputBpm: (bpm: number | null) => void;
  setMidiInputTickCount: (count: number) => void;
  incrementTickCount: () => void;
  resetTickCount: () => void;
  setMidiInputMode: (mode: MidiInputMode) => void;
  setResyncPending: (pending: boolean) => void;
  setLastTickTime: (time: number | null) => void;

  // FLL Sync
  setSyncCorrection: (correction: number) => void;

  // Reset
  reset: () => void;
};

const initialState: MIDIStoreState = {
  // MIDI Access
  midiAccess: null,

  // Output state
  selectedOutput: null,
  selectedOutputId: null,
  selectedOutputName: null,
  isConnected: false,
  isSyncing: false,
  currentMidiBpm: null,
  clockRunning: false,

  // Input state
  selectedInput: null,
  selectedInputId: null,
  selectedInputName: null,
  isInputConnected: false,
  isInputRunning: false,
  inputBpm: null,
  midiInputTickCount: 0,
  midiInputMode: "disabled",
  resyncPending: false,
  lastTickTime: null,

  // FLL Sync
  syncCorrection: 0,
};

export const midiStore = createStore<MIDIStoreState & MIDIStoreActions>(
  (set, get) => ({
    ...initialState,

    // MIDI Access
    setMidiAccess: (midiAccess) => set({ midiAccess }),

    // =========================================================================
    // OUTPUT ACTIONS
    // =========================================================================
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

    // =========================================================================
    // INPUT ACTIONS
    // =========================================================================
    setSelectedInput: (selectedInput, selectedInputId, selectedInputName) =>
      set({
        selectedInput,
        selectedInputId,
        selectedInputName,
        isInputConnected: selectedInput !== null,
      }),

    setInputConnected: (isInputConnected) => set({ isInputConnected }),

    setInputRunning: (isInputRunning) => set({ isInputRunning }),

    setInputBpm: (inputBpm) => set({ inputBpm }),

    setMidiInputTickCount: (midiInputTickCount) => set({ midiInputTickCount }),

    incrementTickCount: () =>
      set((state) => ({ midiInputTickCount: state.midiInputTickCount + 1 })),

    resetTickCount: () => set({ midiInputTickCount: 0, lastTickTime: null }),

    setMidiInputMode: (midiInputMode) => set({ midiInputMode }),

    setResyncPending: (resyncPending) => set({ resyncPending }),

    setLastTickTime: (lastTickTime) => set({ lastTickTime }),

    // FLL Sync
    setSyncCorrection: (syncCorrection) => set({ syncCorrection }),

    // Reset all state
    reset: () => set(initialState),
  })
);

// Export getState and subscribe for direct access
export const getMidiState = () => midiStore.getState();
export const subscribeMidi = midiStore.subscribe;
