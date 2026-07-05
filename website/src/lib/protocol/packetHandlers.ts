// MOOER DRUMMER X2 - USB HID Packet Handlers
// Parses incoming packets and updates device state
// NOTE: This module has NO UI imports - all UI updates happen via store subscriptions

import {
  deviceStore,
  getDeviceState,
  type SlotInfo,
  type DeviceStateSnapshot,
} from "../../stores/deviceStore";
import { getMidiState } from "../../stores/midiStore";
import {
  BAR_LENGTHS,
  BAR_CODE_MAP,
  GENRES,
  ModeCode,
  STATE_STOPPED,
  STATE_RUNNING,
  STATE_BPM_CHANGE,
  STATE_GENRE_PATTERN,
  STATE_BANK_CHANGE,
  STATE_TIME_SIG_CONFIRM,
  STATE_BAR_LENGTH_CONFIRM,
  NUM_BANKS,
  NUM_SLOTS,
  MIN_BPM,
  MAX_BPM,
  MAX_GENRE_INDEX,
  MAX_PATTERN_INDEX,
} from "./constants";
import { syncDrummerToMidiOut, sendMIDISongPosition } from "../midi/midiClock";
import { getMaxBeat, DEFAULT_MAX_BEAT } from "./patternLengths";

// Re-export the pure parser for use in other modules
export {
  parsePacket,
  hasValidHeader,
  getPacketType,
  isPacketType,
  isDeviceInfo,
  isStatus,
  isBpmChange,
  isGenrePattern,
  isBankSlot,
  isSlotGrid,
  isTempoMode,
  isUnknown,
} from "./parser";

export type { ParsedPacket, SlotRecord } from "../types";

// Buffer for accumulating Type 0x69 slot grid data across multiple packets
let slotGridDataBuffer: number[] = [];

// Flag to track if we've parsed the slot grid from Type 0x69
let slotGridParsed = false;

// =============================================================================
// SAVE VERIFICATION
// =============================================================================
// The device does not reliably acknowledge SAVE (0x9C), so we verify saves
// against the fresh Type 0x69 grid dump that follows the post-save state
// request: if the device's current slot now reports the values we asked it
// to persist, the save worked.

type SaveExpectation = {
  bank: number;
  slot: number;
  genreNum: number | null;
  patternNum: number | null;
  tempo: number | null; // Only checked in Parts mode (per-slot tempo)
  retriesLeft: number; // Extra grid dumps to consult before failing
};

let pendingSaveExpectation: SaveExpectation | null = null;

/** Slot-record tempo byte can only encode 0..255 - can't verify above that */
const SLOT_TEMPO_BYTE_MAX = 255;

/** How many additional grid dumps a mismatch is allowed before failing */
const SAVE_VERIFY_RETRIES = 2;

/**
 * Snapshot the values a SAVE is expected to persist (call right before the
 * post-save state request). Verified against the next full grid dump.
 */
export function armSaveVerification(): void {
  const state = getDeviceState();
  if (state.currentBank === null || state.currentSlot === null) {
    pendingSaveExpectation = null;
    return;
  }
  pendingSaveExpectation = {
    bank: state.currentBank,
    slot: state.currentSlot,
    genreNum: state.currentGenreNum,
    patternNum: state.currentPattern,
    // Slot record's tempo byte is a single byte (0..255) - values above
    // that (extended range up to 360) cannot round-trip through the dump,
    // so skip tempo verification for them.
    tempo:
      state.tempoMode === "parts" &&
      state.currentBpm !== null &&
      state.currentBpm <= SLOT_TEMPO_BYTE_MAX
        ? state.currentBpm
        : null,
    retriesLeft: SAVE_VERIFY_RETRIES,
  };
}

/**
 * Discard any pending SAVE verification (e.g. on timeout).
 */
export function clearSaveVerification(): void {
  pendingSaveExpectation = null;
}

/**
 * Whether a SAVE is still awaiting confirmation (drives retry scheduling).
 */
export function isSaveVerificationPending(): boolean {
  return pendingSaveExpectation !== null;
}

/**
 * Verify an in-flight SAVE against a freshly parsed grid dump.
 * Match -> saved. Mismatch -> keep the expectation armed for another dump;
 * only fail after exhausting retries. Truthful even without a device ack.
 */
function verifyPendingSave(grid: SlotInfo[][]): void {
  const expected = pendingSaveExpectation;
  if (!expected) return;

  // Already resolved (e.g. Type 0x01 Mode 0x9C echo arrived first)
  if (getDeviceState().saveStatus !== "saving") {
    pendingSaveExpectation = null;
    return;
  }

  const entry = grid[expected.bank]?.[expected.slot];
  if (!entry?.isLoaded) return; // Can't verify this dump - let the timeout decide

  const genreOk =
    expected.genreNum === null || entry.genreNum === expected.genreNum;
  const patternOk =
    expected.patternNum === null || entry.patternNum === expected.patternNum;
  const tempoOk = expected.tempo === null || entry.tempo === expected.tempo;

  if (genreOk && patternOk && tempoOk) {
    pendingSaveExpectation = null;
    deviceStore.getState().setSaveStatus("saved");
    return;
  }

  // Flash writes can lag the first post-save dump. Keep the expectation
  // armed until the retry budget runs out - each subsequent state request
  // (scheduled by tempoModeControl) gives us another dump to check.
  if (expected.retriesLeft > 0) {
    pendingSaveExpectation = { ...expected, retriesLeft: expected.retriesLeft - 1 };
    console.debug(
      `[Save] Grid mismatch, ${expected.retriesLeft} retries left ` +
        `(expected genre=${expected.genreNum} pattern=${expected.patternNum} ` +
        `tempo=${expected.tempo}; got genre=${entry.genreNum} ` +
        `pattern=${entry.patternNum} tempo=${entry.tempo})`
    );
    return;
  }

  pendingSaveExpectation = null;
  deviceStore.getState().setSaveStatus("failed");
}

/**
 * Handle incoming HID input report
 */
export function handleInputReport(event: HIDInputReportEvent): void {
  const data = new Uint8Array(event.data.buffer);
  handlePacket(data);
}

/**
 * Main packet dispatcher
 */
export function handlePacket(packet: Uint8Array): void {
  if (packet.length < 4) return;

  // Verify magic header
  if (packet[0] !== 0xaa || packet[1] !== 0x55) {
    return;
  }

  const type = packet[2];

  switch (type) {
    case 0x01:
      handleTypeOnePacket(packet);
      break;
    case 0x31:
      handleDeviceInfo(packet);
      break;
    case 0x02:
      handleStatusPacket(packet);
      break;
    case 0x03:
      handleSettingsPacket(packet);
      break;
    case 0x69:
      handleExtendedStatus(packet);
      break;
    default:
      // Unknown packet type - log for protocol discovery
      console.debug(
        `[Packet] Unknown type 0x${type.toString(16)}:`,
        Array.from(packet.slice(0, 12))
          .map((b) => b.toString(16).padStart(2, "0"))
          .join(" ")
      );
      break;
  }
}

/**
 * Handle Type 0x01 packets FROM the device.
 *
 * The device echoes host commands back (write-to-read protocol pattern).
 * A Mode 0x9C echo acknowledges the SAVE command - the Windows app's
 * analysisCurrentSave() parses "mode 0x9C packets", and NO Type 0x03
 * confirmation was ever observed on real hardware (the docs' response
 * table was wrong).
 */
function handleTypeOnePacket(packet: Uint8Array): void {
  if (packet.length < 5) return;
  const mode = packet[4];

  if (mode === ModeCode.SaveConfirm) {
    deviceStore.getState().setSaveStatus("saved");
    return;
  }

  console.debug(
    `[Type 0x01] Unhandled mode 0x${mode.toString(16)} byte5=${packet[5]}`
  );
}

/**
 * Handle Type 0x31: Device Info packet
 * Contains device name and firmware version
 */
function handleDeviceInfo(packet: Uint8Array): void {
  // Reset slot grid buffer on new connection
  slotGridDataBuffer = [];
  slotGridParsed = false;
  clearSaveVerification();
  deviceStore.getState().setEnumerationState("idle");
  deviceStore.getState().setEnumerationProgress(0);

  // Extract device name (bytes 5-20)
  const nameBytes = packet.slice(5, 21);
  const name = String.fromCodePoint(...nameBytes).split("\0")[0];

  // Extract firmware version (look for "V" pattern)
  let firmware = "Unknown";
  const versionRegex = /^V\d+\.\d+\.\d+/;
  for (let i = 0; i < packet.length - 7; i++) {
    if (
      packet[i] === 0x56 &&
      (packet[i + 1] === 0x31 || packet[i + 1] === 0x32)
    ) {
      // "V1" or "V2"
      const fwBytes = packet.slice(i, i + 8);
      const extracted = String.fromCodePoint(...fwBytes).split("\0")[0];
      if (versionRegex.exec(extracted)) {
        firmware = extracted;
        break;
      }
    }
  }

  deviceStore.getState().setDeviceInfo(name || "Unknown", firmware);
}

// Tempo mode status mode byte (Type 0x02, Mode 0x9A)
const STATE_TEMPO_MODE_STATUS = 0x9a;

/**
 * Handle tempo mode status packet (Mode 0x9A)
 * Returns true if this was a tempo mode packet (caller should return early)
 */
function handleTempoModeStatus(packet: Uint8Array, stateByte: number): boolean {
  if (stateByte !== STATE_TEMPO_MODE_STATUS) {
    return false;
  }

  const tempoModeValue = packet[5];
  const newMode = tempoModeValue === 0x01 ? "parts" : "global";

  // Update store (will trigger subscribers to update UI)
  deviceStore.getState().setTempoMode(newMode);

  return true;
}

/**
 * Handle initial state during device connection
 */
function handleInitialState(reportedState: "RUNNING" | "STOPPED"): void {
  const state = getDeviceState();

  if (state.currentState !== null) {
    return; // State already set
  }

  deviceStore.getState().setState(reportedState);
}

/**
 * Handle state changes after connection is complete
 * Returns true if the packet should be ignored (stale packet)
 * 
 * BEAT-JUMP APPROACH:
 * - STOPPED: If pending slot exists, this is a Bank/Slot (0x91) stop-start cycle — 
 *   don't clear, wait for RUNNING to resume and beat-jump to complete transition
 * - STOPPED: If no pending slot, this is a real stop — clear everything
 * - RUNNING: If pending slot exists (resuming after 0x91 stop), let beat-jump handle it
 * - RUNNING: If no pending slot, this is a fresh start — set playing/progress to selected slot
 *
 * @param reportedState - Transport state derived from the packet
 *   (0x95 beat record = RUNNING; 0x92 transport record: byte5 01/00)
 * @param beatPos - Beat position (only meaningful for 0x95 beat records)
 * @param isBeatRecord - true for 0x95 records (enables stale-packet guard)
 */
function handleStateChange(
  reportedState: "RUNNING" | "STOPPED",
  beatPos: number,
  isBeatRecord: boolean
): boolean {
  const state = getDeviceState();

  // Handle STOPPED state
  if (reportedState === "STOPPED" && state.currentState === "RUNNING") {
    deviceStore.getState().setState("STOPPED");
    
    // If there's a pending slot, this STOP is from a Bank/Slot (0x91) change
    // Don't clear anything — device will auto-resume and beat-jump will complete the transition
    if (state.pendingPlayingBank !== null && state.pendingPlayingSlot !== null) {
      console.log(`[Progress] STOP with pending slot (0x91 transition) - waiting for resume`);
      syncDrummerToMidiOut();
      return false;
    }
    
    // Real stop (no pending slot) - clear everything
    console.log(`[Progress] Real stop - clearing all`);
    deviceStore.getState().setPlayingBankSlot(null, null);
    deviceStore.getState().clearPlayingPatternSnapshot();
    deviceStore.getState().clearPendingPlayingBankSlot();
    deviceStore.getState().clearProgress();
    deviceStore.getState().setBeatPosition(0);
    
    syncDrummerToMidiOut();
    return false;
  }

  // Handle RUNNING state
  if (reportedState === "RUNNING" && state.currentState === "STOPPED") {
    // Stale-packet guard applies only to beat records: a 0x95 with beat 0
    // right after a stop is a leftover, not a restart. Transport records
    // (0x92/01) carry an explicit play flag - trust them.
    const prevBeatPos = state.beatPosition ?? 0;
    const isReallyPlaying =
      !isBeatRecord || beatPos > 0 || beatPos > prevBeatPos;

    if (isReallyPlaying) {
      deviceStore.getState().setState("RUNNING");

      // If there's a pending slot, this is the resume after a 0x91 stop-start cycle
      // Don't change playing/progress — beat-jump detection will complete the transition
      if (state.pendingPlayingBank !== null && state.pendingPlayingSlot !== null) {
        console.log(`[Progress] Resume with pending slot (0x91 transition) - waiting for beat-jump`);
        syncDrummerToMidiOut();
        return false;
      }
      
      // Fresh play start (no pending slot)
      // Set playing and progress to the selected slot
      const playBank = state.selectedBank ?? state.currentBank;
      const playSlot = state.selectedSlot ?? state.currentSlot ?? 0;
      
      if (playBank !== null) {
        console.log(`[Progress] Fresh start - Bank ${playBank + 1} Slot ${playSlot + 1}`);
        deviceStore.getState().setPlayingBankSlot(playBank, playSlot);
        deviceStore.getState().setProgressSlot(playBank, playSlot);
        seedPlayingPatternSnapshot(state, playBank, playSlot);
      }

      syncDrummerToMidiOut();
    } else {
      // Stale 0x95 packet with beatPos=0, ignore it
      return true;
    }
  }

  return false;
}

/**
 * Seed the audible-pattern snapshot (what is sounding right now).
 * Prefer live state (device confirmed via 0x93), fall back to the slot's
 * saved grid data (e.g., connect-while-playing before any 0x93 arrived).
 */
function seedPlayingPatternSnapshot(
  state: DeviceStateSnapshot,
  bank: number,
  slot: number
): void {
  if (
    state.currentGenreNum !== null &&
    state.currentPattern !== null &&
    state.currentGenre
  ) {
    deviceStore
      .getState()
      .setPlayingPatternSnapshot(
        state.currentGenreNum,
        state.currentPattern,
        state.currentGenre
      );
    return;
  }
  const info = state.slotGrid[bank]?.[slot];
  if (info && info.genreNum >= 0 && info.patternNum >= 0) {
    deviceStore
      .getState()
      .setPlayingPatternSnapshot(info.genreNum, info.patternNum, info.genreName);
  }
}

/**
 * Handle beat position update
 * 
 * BEAT-JUMP TRANSITION APPROACH:
 * - During normal playback: update progress based on beat position
 * - When beat counter jumps back (prevBeat > 10, beatPos < 5) AND pending slot exists:
 *   → complete transition (switch playing+progress to pending slot)
 * - This works for both Genre/Pattern (0x93) seamless changes and Bank/Slot (0x91) stop-start changes
 */
function handleBeatPositionUpdate(beatPos: number): void {
  const state = getDeviceState();
  const midiState = getMidiState();
  const prevBeatPos = state.beatPosition;

  // Detect beat position discontinuity (pattern loop / transition boundary)
  const beatJumpedBack = prevBeatPos !== null && prevBeatPos > 10 && beatPos < 5;

  if (beatJumpedBack) {
    if (state.pendingPlayingBank !== null && state.pendingPlayingSlot !== null) {
      // Beat jumped back with pending slot → complete the transition
      console.log(`[Progress] Beat jump detected (${prevBeatPos} → ${beatPos}) with pending slot — completing transition`);
      deviceStore.getState().completeTransition();
    } else if (state.progressBank !== null && prevBeatPos !== null) {
      // Beat jumped back with no pending slot → normal pattern loop
      // Calibrate progressMaxBeat from the observed wrap point
      // This auto-corrects any wrong lookup table values after one full cycle
      //
      // PLAUSIBILITY GUARD: all 121 patterns wrap at 98-100. Wraps observed
      // at other values (e.g. 94, 95) come from mid-pattern boundaries during
      // seamless transitions where the pending clear happened just before
      // this branch. Reject implausible jumps to avoid the progress bar
      // ratcheting between 94 and 100 on every cycle.
      const calibratedMax = prevBeatPos + 1;
      const currentMax = state.progressMaxBeat > 0 ? state.progressMaxBeat : DEFAULT_MAX_BEAT;
      const plausible =
        calibratedMax >= currentMax - 2 && calibratedMax <= currentMax + 2;

      if (calibratedMax !== state.progressMaxBeat && plausible) {
        console.log(`[Progress] Calibrated maxBeat: ${state.progressMaxBeat} → ${calibratedMax}`);
        deviceStore.getState().setProgressMaxBeat(calibratedMax);
      } else if (!plausible) {
        console.debug(
          `[Progress] Ignored implausible wrap: ${prevBeatPos} → ${beatPos} ` +
            `(current maxBeat=${state.progressMaxBeat})`
        );
      }
    }
  }

  // Ensure progress slot is set if we're playing but don't have one
  // This handles: reconnection while playing, connect-while-playing, page refresh mid-playback
  // Falls back to currentBank/currentSlot when playingBank hasn't been set yet
  const currentState = getDeviceState();
  if (currentState.isPlaying && currentState.progressBank === null) {
    const bank = currentState.playingBank ?? currentState.currentBank;
    const slot = currentState.playingSlot ?? currentState.currentSlot;
    if (bank !== null && slot !== null) {
      // Also initialize playing slot if not set (connect-while-playing scenario)
      if (currentState.playingBank === null) {
        console.log(`[Progress] Init playing slot from device state: Bank ${bank + 1} Slot ${slot + 1}`);
        deviceStore.getState().setPlayingBankSlot(bank, slot);
        seedPlayingPatternSnapshot(currentState, bank, slot);
      }
      console.log(`[Progress] Setting progress slot: Bank ${bank + 1} Slot ${slot + 1}`);
      deviceStore.getState().setProgressSlot(bank, slot);
    }
  }

  // Update beat position in store (calculates progress percentage)
  deviceStore.getState().setBeatPosition(beatPos);

  // Send SPP(0) to resync external MIDI gear on beat jump
  if (beatJumpedBack && midiState.isSyncing) {
    sendMIDISongPosition(0);
  }
}

// NOTE: parseCurrentBankSlots() was REMOVED - STATUS packet bytes 9-63 are unreliable.
// The device firmware has buffer management issues causing garbage data (e.g., device name remnants).
// Use Type 0x69 packet and Mode 0x93/0x94/0x97 confirmation packets instead.
// See DRUMMER_X2_PROTOCOL.md "STATUS Packet Bank Array" section for details.

/**
 * Handle Type 0x02: Status packet
 * Contains running state, beat position, time signature, bar length
 * Also handles Mode 0x9A for tempo mode status
 *
 * RECORD SEMANTICS (confirmed on hardware, 2026-07-04):
 * - Mode 0x95 = beat-position record: only sent while RUNNING, byte5 = beat
 * - Mode 0x92 = TRANSPORT record: byte5 is the play flag (01 = RUNNING,
 *   00 = STOPPED). This mirrors the PLAY/STOP commands, which are literally
 *   the same record written host->device (write-to-read pattern like 0x9A).
 *
 * Treating every 0x92 as STOPPED made each state request during playback
 * flap STOPPED->RUNNING, spraying MIDI Stop/Start at external gear.
 */
function handleStatusPacket(packet: Uint8Array): void {
  if (packet.length < 9) return;

  const stateByte = packet[4];
  const byte5 = packet[5];
  const timeSigByte = packet[8];

  // Check for tempo mode status packet (Mode 0x9A) - handled by helper
  if (handleTempoModeStatus(packet, stateByte)) {
    return;
  }

  // Derive the reported transport state
  const isBeatRecord = stateByte === STATE_RUNNING;
  let reportedState: "RUNNING" | "STOPPED";
  if (isBeatRecord) {
    reportedState = "RUNNING";
  } else if (stateByte === STATE_STOPPED) {
    reportedState = byte5 === 0x01 ? "RUNNING" : "STOPPED";
  } else {
    // Unknown status mode - log for protocol discovery
    console.debug(
      `[Status] Unknown mode 0x${stateByte.toString(16)} byte5=${byte5}`
    );
    return;
  }
  const beatPos = isBeatRecord ? byte5 : 0;

  const state = getDeviceState();

  if (state.connectionComplete) {
    // After init complete: handle actual state changes
    const shouldIgnore = handleStateChange(reportedState, beatPos, isBeatRecord);
    if (shouldIgnore) return;
  } else {
    // During init: only set state once
    handleInitialState(reportedState);
  }

  // Beat position updates come ONLY from beat records (0x95).
  // byte5 of a transport record is the play flag - feeding it into
  // beat-jump detection caused false jumps/transitions.
  if (isBeatRecord) {
    handleBeatPositionUpdate(beatPos);
  }

  // Extract bar length (upper 2 bits of byte 8)
  // Only read bar length if we haven't set it yet
  if (state.currentBarLength === null) {
    const barCode = (timeSigByte >> 6) & 0x03;
    deviceStore.getState().setBarLength(BAR_LENGTHS[barCode]);
  }

  // NOTE: STATUS packet bytes 9-63 slot parsing is DISABLED due to unreliable firmware data.
  // Slot grid data comes from Type 0x69 packet and Mode 0x93/0x94/0x97 confirmation packets.
}

/**
 * Handle Mode 0x96: BPM change
 */
function handleBpmChange(packet: Uint8Array, state: DeviceStateSnapshot): void {
  const bpmLo = packet[5];
  const bpmHi = packet[6];
  const bpm = bpmLo + bpmHi * 256;

  if (bpm === state.currentBpm) return;

  deviceStore.getState().setBpm(bpm);

  // Only trigger MIDI sync after connection complete
  if (state.connectionComplete) {
    syncDrummerToMidiOut();
  }

  // Update the current slot's tempo in the grid
  updateCurrentSlotProperty(state, "tempo", bpm);
}

/**
 * Generic helper to update a single property on the current slot.
 * 
 * GUARD: Skip during playback. slotGrid is saved data only.
 * During seamless playback (0x93 path), currentBank/currentSlot still points
 * to the OLD slot — so property confirmations for the new pattern would
 * corrupt the old slot's grid entry. Only write when stopped, where
 * currentBank/currentSlot is always correct (set by 0x91).
 */
function updateCurrentSlotProperty<K extends keyof SlotInfo>(
  state: DeviceStateSnapshot,
  property: K,
  value: SlotInfo[K]
): void {
  if (state.isPlaying) return;
  if (state.currentBank === null || state.currentSlot === null) return;

  const existingSlot = state.slotGrid[state.currentBank]?.[state.currentSlot];
  if (existingSlot) {
    deviceStore.getState().setSlotInfo(state.currentBank, state.currentSlot, {
      ...existingSlot,
      [property]: value,
    });
  }
}

/**
 * Handle Mode 0x93: Genre/Pattern change
 *
 * Live state (currentGenre/currentPattern) always tracks the device's latest
 * confirmed values. The AUDIBLE snapshot (playingGenreNum/playingPatternNum)
 * only follows when there is NO pending transition:
 *   - pending exists: the 0x93 echo describes the QUEUED pattern; the old one
 *     keeps sounding until the beat wraps. completeTransition() promotes the
 *     snapshot then. Updating it here caused the "old card flashes the next
 *     pattern name" bug.
 *   - no pending (pedal knob change): update the snapshot immediately.
 *
 * When STOPPED: write the change into slotGrid at the device's current slot
 * (currentBank/currentSlot is reliable when stopped - set by 0x91), so edits
 * are visible on the grid card immediately.
 */
function handleGenrePatternChange(
  packet: Uint8Array,
  state: DeviceStateSnapshot
): void {
  const genreNum = packet[5];
  const pattern = packet[6];
  const genre = GENRES[genreNum] || "Unknown";

  const hasPending =
    state.pendingPlayingBank !== null && state.pendingPlayingSlot !== null;

  if (genreNum !== state.currentGenreNum || pattern !== state.currentPattern) {
    const currentTimeSig = state.currentTimeSig ?? "?/?";
    deviceStore
      .getState()
      .setGenrePattern(genreNum, genre, pattern, currentTimeSig);

    // Pedal-knob change during playback (no queued transition):
    // the audible pattern changes in place - update snapshot + maxBeat now.
    // With a pending transition, completeTransition() handles both on wrap.
    if (state.isPlaying && !hasPending) {
      deviceStore
        .getState()
        .setPlayingPatternSnapshot(genreNum, pattern, genre);

      if (state.progressBank !== null) {
        const newMax = getMaxBeat(genreNum, pattern);
        console.log(`[Progress] Genre/pattern changed during playback → maxBeat: ${state.progressMaxBeat} → ${newMax}`);
        deviceStore.getState().setProgressMaxBeat(newMax);
      }
    }
  }

  // When stopped, reflect the edit in the slot grid so the card updates.
  // (During playback slotGrid stays read-only - currentBank/currentSlot may
  // point at the OLD slot after a seamless 0x93 switch.)
  if (
    !state.isPlaying &&
    state.currentBank !== null &&
    state.currentSlot !== null
  ) {
    const existingSlot =
      state.slotGrid[state.currentBank]?.[state.currentSlot];

    // Only write when something actually changed - state dumps repeat 0x93
    // echoes and identical writes would churn the grid (and subscribers)
    const changed =
      !existingSlot?.isLoaded ||
      existingSlot.genreNum !== genreNum ||
      existingSlot.patternNum !== pattern;

    if (changed) {
      deviceStore.getState().setSlotInfo(state.currentBank, state.currentSlot, {
        genreNum,
        patternNum: pattern,
        genreName: genre,
        // Preserve properties confirmed separately (0x94/0x97/0x96 follow)
        timeSig: existingSlot?.timeSig ?? state.currentTimeSig ?? "?/?",
        barLength: existingSlot?.barLength ?? 4,
        tempo: existingSlot?.tempo ?? state.currentBpm ?? 0,
        isLoaded: true,
      });
    }
  }
}

/**
 * Handle Mode 0x91: Bank/Slot change
 *
 * SIMPLIFIED APPROACH:
 * - Always update selection immediately (so UI feels responsive)
 * - If playing and different from current progress slot: queue as pending (yellow indicator)
 * - Beat-jump detection in handleBeatPositionUpdate() will handle the actual switch
 */
function handleBankSlotChange(
  packet: Uint8Array,
  state: DeviceStateSnapshot
): void {
  const bank = packet[5];
  const slot = packet[6];

  const bankChanged = bank !== state.currentBank;
  const slotChanged = slot !== state.currentSlot;

  if (!bankChanged && !slotChanged) return;

  // Update device's notion of bank/slot only.
  // Do NOT override selectedBank/selectedSlot — the user may have already
  // clicked a different slot, and this echo is from a stale/previous click.
  // UI selection is set directly by the click handlers in transportPanel.ts.
  deviceStore.getState().setDeviceBankSlot(bank, slot);

  // If playing, check if this is a different slot than current progress slot
  // If so, queue as pending — beat-jump detection will complete the transition
  if (state.isPlaying) {
    const isDifferentFromProgress =
      bank !== state.progressBank || slot !== state.progressSlot;

    if (isDifferentFromProgress) {
      console.log(`[Progress] Queuing transition to Bank ${bank + 1} Slot ${slot + 1}`);
      deviceStore.getState().setPendingPlayingBankSlot(bank, slot);
    }
  }
}

/**
 * Handle Mode 0x94: Time Signature Confirmation
 */
function handleTimeSigConfirm(
  packet: Uint8Array,
  state: DeviceStateSnapshot
): void {
  const tsNum = packet[5];
  const tsDen = packet[6];
  const timeSig = `${tsNum}/${tsDen}`;

  if (timeSig !== state.currentTimeSig) {
    deviceStore.getState().setTimeSig(timeSig);
  }

  // Update slot grid with confirmed time signature
  updateCurrentSlotProperty(state, "timeSig", timeSig);
}

/**
 * Handle Mode 0x97: Bar Length Confirmation
 */
function handleBarLengthConfirm(
  packet: Uint8Array,
  state: DeviceStateSnapshot
): void {
  const barCode = packet[5];
  const barLength = BAR_CODE_MAP[barCode] ?? 4;

  if (barLength !== state.currentBarLength) {
    deviceStore.getState().setBarLength(barLength);
  }

  // Update slot grid with confirmed bar length
  updateCurrentSlotProperty(state, "barLength", barLength);
}

/**
 * Handle Type 0x03: Settings packet
 * Contains BPM, genre/pattern, bank changes
 */
function handleSettingsPacket(packet: Uint8Array): void {
  if (packet.length < 7) return;

  const state = getDeviceState();
  const mode = packet[4];

  switch (mode) {
    case STATE_BPM_CHANGE:
      handleBpmChange(packet, state);
      break;
    case STATE_GENRE_PATTERN:
      handleGenrePatternChange(packet, state);
      break;
    case STATE_BANK_CHANGE:
      handleBankSlotChange(packet, state);
      break;
    case STATE_TIME_SIG_CONFIRM:
      handleTimeSigConfirm(packet, state);
      break;
    case STATE_BAR_LENGTH_CONFIRM:
      handleBarLengthConfirm(packet, state);
      break;
    case ModeCode.SaveConfirm:
      // Device acknowledged the SAVE (0x9C) command.
      // Logging happens via packetLogger (saveStatus subscription).
      deviceStore.getState().setSaveStatus("saved");
      break;
    default:
      // Unknown settings mode - log for protocol discovery (docs may be wrong
      // about e.g. the SAVE confirmation byte; this catches reality)
      console.debug(
        `[Settings] Unknown mode 0x${mode.toString(16)} byte5=${packet[5]} byte6=${packet[6]}`
      );
      break;
  }
}

/**
 * Handle Type 0x69: Extended status packet
 *
 * CORRECTED (v1.3): This packet contains the COMPLETE SLOT GRID DATA!
 * All 77 slots (11 banks × 7 slots) are sent in one burst in bank-major order.
 *
 * Header: AA 55 69 02 98 <global_bpm> <slot_data...>
 *
 * Slot record structure (8 bytes each, 77 records total):
 * [0]: Reserved (0x00)
 * [1]: Bar code (0x01=2bar, 0x02=1bar, 0x04=4bar, 0x08=8bar)
 * [2]: Reserved (0x00)
 * [3]: Genre index (0-10)
 * [4]: Pattern index (0-10)
 * [5]: Time sig numerator (3, 4, 6, 7)
 * [6]: Time sig denominator (4, 8)
 * [7]: Tempo (BPM for this slot)
 *
 * Record index mapping: index = (bank) * 7 + slot (0-indexed)
 * - Records 0-6 = Bank 1, Slots 1-7
 * - Records 7-13 = Bank 2, Slots 1-7
 * - ...
 * - Records 70-76 = Bank 11, Slots 1-7
 *
 * This allows loading the entire slot grid in ONE packet instead of 77 queries!
 */
function handleExtendedStatus(packet: Uint8Array): void {
  if (packet.length < 6) return;

  const state = getDeviceState();
  const globalBpm = packet[5];

  // Set global BPM if not already set
  if (
    globalBpm >= MIN_BPM &&
    globalBpm <= MAX_BPM &&
    state.currentBpm === null
  ) {
    deviceStore.getState().setBpm(globalBpm);

    // Only trigger MIDI sync after connection complete
    if (state.connectionComplete) {
      syncDrummerToMidiOut();
    }
  }

  // Extract slot data (starts at byte 6)
  // In a 64-byte packet with 6-byte header, we have 58 bytes of slot data
  //
  // Once a full grid has been parsed, further 0x69 dumps are IGNORED
  // (prevents unbounded buffer growth - the device re-dumps on every state
  // request). To refresh the grid from the device (e.g. after SAVE or preset
  // import), call resetSlotGridBuffer() before requesting state.
  if (slotGridParsed) return;

  const slotData = packet.slice(6);
  if (slotData.length > 0) {
    // Accumulate slot data in buffer
    slotGridDataBuffer.push(...Array.from(slotData));

    // Try to parse the complete slot grid (need at least 77 * 8 = 616 bytes)
    // But the data may span multiple USB HID reports
    if (slotGridDataBuffer.length >= 8) {
      parseAndStoreSlotGrid(slotGridDataBuffer);
    }
  }
}

/**
 * Reset the slot grid data buffer and re-arm grid parsing.
 *
 * Call on disconnect/reconnect, AND whenever a fresh grid dump should be
 * accepted from the device (after SAVE, after preset import) - followed by
 * a state request (Type 0x02 Mode 0x90) which makes the device re-send the
 * full Type 0x69 grid.
 */
export function resetSlotGridBuffer(): void {
  slotGridDataBuffer = [];
  slotGridParsed = false;
  // NOTE: pendingSaveExpectation is intentionally preserved - retries reset
  // the buffer between dumps but must keep the expectation armed. Callers
  // that need to drop the expectation (disconnect, timeout) call
  // clearSaveVerification() explicitly.
}

/**
 * Parse accumulated Type 0x69 data and populate the slot grid
 *
 * MAJOR DISCOVERY: Type 0x69 contains the COMPLETE 77-slot grid in bank-major order!
 * Record index = bank * 7 + slot (0-indexed)
 *
 * This eliminates the need to enumerate slots individually - we get all data at once!
 */
function parseAndStoreSlotGrid(data: number[]): void {
  // Default slot for invalid/unreadable records
  // IMPORTANT: Always push a slot for each record to maintain grid alignment
  const defaultSlot: SlotInfo = {
    genreNum: -1,
    patternNum: -1,
    genreName: "",
    timeSig: "?/?",
    barLength: 0,
    tempo: 0,
    isLoaded: false,
  };

  const slots: SlotInfo[] = [];

  for (
    let i = 0;
    i + 7 < data.length && slots.length < NUM_BANKS * NUM_SLOTS;
    i += 8
  ) {
    const b0 = data[i];
    const barCode = data[i + 1];
    const b2 = data[i + 2];
    const genreNum = data[i + 3];
    const patternNum = data[i + 4];
    const timeSigNum = data[i + 5];
    const timeSigDenom = data[i + 6];
    const tempo = data[i + 7];

    // Calculate which bank/slot this record represents for debug logging
    const recordIndex = slots.length;
    const debugBank = Math.floor(recordIndex / NUM_SLOTS) + 1;
    const debugSlot = (recordIndex % NUM_SLOTS) + 1;

    // Check for invalid records - push placeholder to maintain alignment
    // NOTE: b0 is NOT always 0x00 - firmware uses it for flags (e.g., b0=1 for modified slots)
    // Only check b2 which appears to be truly reserved
    if (b2 !== 0x00) {
      console.debug(`[SlotGrid] Bank ${debugBank} Slot ${debugSlot}: Invalid reserved byte (b2=${b2})`);
      slots.push({ ...defaultSlot });
      continue;
    }

    // Check for invalid bar codes - push placeholder to maintain alignment
    if (!(barCode in BAR_CODE_MAP)) {
      console.debug(`[SlotGrid] Bank ${debugBank} Slot ${debugSlot}: Invalid bar code (${barCode})`);
      slots.push({ ...defaultSlot });
      continue;
    }

    // Validate genre, pattern indices and tempo using constants
    // Push placeholder for invalid data to maintain alignment
    if (
      genreNum > MAX_GENRE_INDEX ||
      patternNum > MAX_PATTERN_INDEX ||
      tempo < MIN_BPM ||
      tempo > MAX_BPM
    ) {
      console.debug(`[SlotGrid] Bank ${debugBank} Slot ${debugSlot}: Invalid data (genre=${genreNum}, pattern=${patternNum}, tempo=${tempo})`);
      slots.push({ ...defaultSlot });
      continue;
    }

    const barLength = BAR_CODE_MAP[barCode];
    const timeSig = `${timeSigNum}/${timeSigDenom}`;
    const genreName = GENRES[genreNum] || `Genre ${genreNum}`;

    slots.push({
      genreNum,
      patternNum,
      genreName,
      timeSig,
      barLength,
      tempo,
      isLoaded: true,
    });
  }

  // We need exactly 77 slots for a complete grid
  if (slots.length >= NUM_BANKS * NUM_SLOTS) {
    // Build the 2D grid from flat array (bank-major order)
    const grid: SlotInfo[][] = [];
    for (let bank = 0; bank < NUM_BANKS; bank++) {
      const bankSlots: SlotInfo[] = [];
      for (let slot = 0; slot < NUM_SLOTS; slot++) {
        const idx = bank * NUM_SLOTS + slot;
        bankSlots.push(slots[idx]);
      }
      grid.push(bankSlots);
    }

    // Populate the store with the complete grid
    // UI updates happen via store subscriptions in transportControl
    // NOTE: Set progress BEFORE state to avoid race condition in subscribers
    deviceStore.getState().populateSlotGrid(grid);
    deviceStore.getState().setEnumerationProgress(NUM_BANKS * NUM_SLOTS);
    deviceStore.getState().setEnumerationState("complete"); // Triggers subscribers

    slotGridParsed = true;

    // If a SAVE is awaiting confirmation, verify it against this fresh dump
    verifyPendingSave(grid);
  } else if (slots.length > 0) {
    // Partial data - update progress but keep waiting for more
    deviceStore.getState().setEnumerationState("running");
    deviceStore.getState().setEnumerationProgress(slots.length);
  }
}
