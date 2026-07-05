// Tests for the packet handler state machine.
//
// The crown jewel here is the TRANSITION / NAME-FLASH regression test:
// during a queued (pending) slot transition, the 0x93 echo must update LIVE
// state (currentGenre/currentPattern) but NOT the audible snapshot
// (playingGenreNum/playingPatternNum) - the old card kept flashing the next
// pattern's name when the snapshot followed the echo.

import { describe, it, expect, beforeEach } from "vitest";
import {
  handlePacket,
  resetSlotGridBuffer,
  armSaveVerification,
  clearSaveVerification,
  isSaveVerificationPending,
} from "./packetHandlers";
import { deviceStore, getDeviceState, type SlotInfo } from "../../stores/deviceStore";
import { NUM_BANKS, NUM_SLOTS } from "./constants";

// =============================================================================
// PACKET BUILDERS (device -> host)
// =============================================================================

function packet(...bytes: number[]): Uint8Array {
  const p = new Uint8Array(64);
  p.set(bytes);
  return p;
}

/** Type 0x02 Mode 0x95 - RUNNING status with beat position */
function statusRunning(beat: number): Uint8Array {
  return packet(0xaa, 0x55, 0x02, 0x00, 0x95, beat, 0x00, 0x00, 0b01_000000);
}

/** Type 0x02 Mode 0x92 - STOPPED status */
function statusStopped(): Uint8Array {
  return packet(0xaa, 0x55, 0x02, 0x00, 0x92, 0x00, 0x00, 0x00, 0b01_000000);
}

/** Type 0x02 Mode 0x92 - transport record with play flag in byte5 */
function statusTransport(playing: boolean): Uint8Array {
  return packet(
    0xaa, 0x55, 0x02, 0x00, 0x92,
    playing ? 0x01 : 0x00,
    0x00, 0x00, 0b01_000000
  );
}

/** Type 0x03 Mode 0x93 - genre/pattern change echo */
function genrePatternEcho(genre: number, patternIdx: number): Uint8Array {
  return packet(0xaa, 0x55, 0x03, 0x00, 0x93, genre, patternIdx);
}

/** Type 0x03 Mode 0x9C - SAVE confirmation */
function saveConfirm(): Uint8Array {
  return packet(0xaa, 0x55, 0x03, 0x00, 0x9c, 0x00, 0x00);
}

/** Type 0x01 Mode 0x9C - SAVE command echo from device */
function saveEchoTypeOne(): Uint8Array {
  return packet(0xaa, 0x55, 0x01, 0x00, 0x9c, 0x8a, 0xfa);
}

function slotInfo(partial: Partial<SlotInfo>): SlotInfo {
  return {
    genreNum: 0,
    patternNum: 0,
    genreName: "Pop",
    timeSig: "4/4",
    barLength: 4,
    tempo: 120,
    isLoaded: true,
    ...partial,
  };
}

/**
 * Bring the store to "connected, stopped, sitting on Bank 1 Slot 1 (Rock P1),
 * with Bank 1 Slot 2 = Jazz P3 saved in the grid".
 */
function setupConnectedStopped(): void {
  const store = deviceStore.getState();
  store.reset();
  clearSaveVerification();
  resetSlotGridBuffer();

  store.setSlotInfo(0, 0, slotInfo({ genreNum: 3, patternNum: 0, genreName: "Rock" }));
  store.setSlotInfo(0, 1, slotInfo({ genreNum: 5, patternNum: 2, genreName: "Jazz" }));

  store.setConnectionComplete(true);
  store.setState("STOPPED");
  store.setBankSlot(0, 0);

  // Device confirms slot A's pattern (as it does after 0x91 + state request)
  handlePacket(genrePatternEcho(3, 0));
}

beforeEach(() => {
  setupConnectedStopped();
});

// =============================================================================
// TRANSITION STATE MACHINE
// =============================================================================

describe("fresh play start", () => {
  it("sets playing slot, progress slot, and audible snapshot", () => {
    handlePacket(statusRunning(1));

    const s = getDeviceState();
    expect(s.currentState).toBe("RUNNING");
    expect(s.playingBank).toBe(0);
    expect(s.playingSlot).toBe(0);
    expect(s.progressBank).toBe(0);
    expect(s.progressSlot).toBe(0);
    expect(s.playingGenreName).toBe("Rock");
    expect(s.playingGenreNum).toBe(3);
    expect(s.playingPatternNum).toBe(0);
  });
});

describe("queued slot transition (seamless 0x93 switch)", () => {
  it("does NOT flash the queued pattern name on the playing slot", () => {
    // Playing slot A (Rock P1)
    handlePacket(statusRunning(1));
    handlePacket(statusRunning(20));

    // User clicks slot B - the click handler selects it and queues pending
    deviceStore.getState().setSelectedBankSlot(0, 1);
    deviceStore.getState().setPendingPlayingBankSlot(0, 1);

    // Device echoes the queued pattern (Jazz P3) via 0x93
    handlePacket(genrePatternEcho(5, 2));

    const s = getDeviceState();
    // LIVE state tracks the queued pattern...
    expect(s.currentGenreNum).toBe(5);
    expect(s.currentPattern).toBe(2);
    // ...but the AUDIBLE snapshot must still be the old pattern
    // (this was the "playing card shows the next pattern's name" bug)
    expect(s.playingGenreName).toBe("Rock");
    expect(s.playingGenreNum).toBe(3);
    expect(s.playingPatternNum).toBe(0);
    // Playing indicator has not moved yet
    expect(s.playingBank).toBe(0);
    expect(s.playingSlot).toBe(0);
    // Progress denominator still belongs to the OLD pattern
    expect(s.progressMaxBeat).toBe(100);
  });

  it("completes the transition on beat jump (playing + snapshot + progress move)", () => {
    handlePacket(statusRunning(1));
    handlePacket(statusRunning(20));

    deviceStore.getState().setSelectedBankSlot(0, 1);
    deviceStore.getState().setPendingPlayingBankSlot(0, 1);
    handlePacket(genrePatternEcho(5, 2));

    // Beat counter wraps -> beat-jump detection completes the transition
    handlePacket(statusRunning(2));

    const s = getDeviceState();
    expect(s.playingBank).toBe(0);
    expect(s.playingSlot).toBe(1);
    expect(s.playingGenreName).toBe("Jazz");
    expect(s.playingGenreNum).toBe(5);
    expect(s.playingPatternNum).toBe(2);
    expect(s.pendingPlayingBank).toBeNull();
    expect(s.pendingPlayingSlot).toBeNull();
    expect(s.progressBank).toBe(0);
    expect(s.progressSlot).toBe(1);
  });
});

describe("pedal knob change during playback (no pending)", () => {
  it("updates the audible snapshot immediately", () => {
    handlePacket(statusRunning(1));

    // 0x93 arrives with NO pending transition (physical knob change)
    handlePacket(genrePatternEcho(7, 4));

    const s = getDeviceState();
    expect(s.playingGenreName).toBe("Punk");
    expect(s.playingGenreNum).toBe(7);
    expect(s.playingPatternNum).toBe(4);
  });
});

describe("transport records (0x92 with play flag)", () => {
  it("does NOT flap to STOPPED when a 0x92/01 record arrives while playing", () => {
    // State dumps during playback contain a 0x92 record with byte5=0x01.
    // Misparsing it as STOPPED flapped STOPPED->RUNNING on every state
    // request and sprayed MIDI Stop/Start at external gear.
    handlePacket(statusRunning(1));
    handlePacket(statusRunning(20));

    handlePacket(statusTransport(true));

    const s = getDeviceState();
    expect(s.currentState).toBe("RUNNING");
    expect(s.playingBank).toBe(0); // playing state untouched
    expect(s.beatPosition).toBe(20); // flag byte NOT fed into beat tracking
    expect(s.progressBank).toBe(0);
  });

  it("starts playback from a 0x92/01 record while stopped (no stale-beat guard)", () => {
    handlePacket(statusTransport(true));

    const s = getDeviceState();
    expect(s.currentState).toBe("RUNNING");
    expect(s.playingBank).toBe(0);
    expect(s.playingGenreName).toBe("Rock");
  });

  it("treats 0x92/00 as a real stop", () => {
    handlePacket(statusRunning(1));
    handlePacket(statusTransport(false));

    expect(getDeviceState().currentState).toBe("STOPPED");
  });
});

describe("stop behavior", () => {
  it("real stop clears playing slot, snapshot, pending, and progress", () => {
    handlePacket(statusRunning(1));
    handlePacket(statusStopped());

    const s = getDeviceState();
    expect(s.currentState).toBe("STOPPED");
    expect(s.playingBank).toBeNull();
    expect(s.playingGenreNum).toBeNull();
    expect(s.playingPatternNum).toBeNull();
    expect(s.playingGenreName).toBeNull();
    expect(s.progressBank).toBeNull();
  });

  it("stop with a pending slot (0x91 stop-start cycle) keeps the pending transition", () => {
    handlePacket(statusRunning(1));
    deviceStore.getState().setPendingPlayingBankSlot(0, 1);

    handlePacket(statusStopped());

    const s = getDeviceState();
    expect(s.currentState).toBe("STOPPED");
    // Pending survives - device will auto-resume and beat-jump completes it
    expect(s.pendingPlayingBank).toBe(0);
    expect(s.pendingPlayingSlot).toBe(1);
  });
});

describe("stopped-state edits (0x93 while stopped)", () => {
  it("writes the change into the slot grid so the card updates", () => {
    // Stopped on Bank 1 Slot 1; user picks Country P8
    handlePacket(genrePatternEcho(9, 7));

    const s = getDeviceState();
    const info = s.slotGrid[0][0];
    expect(info.genreNum).toBe(9);
    expect(info.patternNum).toBe(7);
    expect(info.genreName).toBe("Country");
    // Properties confirmed separately are preserved
    expect(info.timeSig).toBe("4/4");
    expect(info.barLength).toBe(4);
    expect(info.isLoaded).toBe(true);
  });

  it("does NOT write to the grid during playback", () => {
    handlePacket(statusRunning(1));
    deviceStore.getState().setPendingPlayingBankSlot(0, 1);

    handlePacket(genrePatternEcho(5, 2));

    // Grid entry for the device's current slot (0,0) is untouched
    const info = getDeviceState().slotGrid[0][0];
    expect(info.genreNum).toBe(3);
    expect(info.patternNum).toBe(0);
  });
});

// =============================================================================
// SAVE CONFIRMATION
// =============================================================================

describe("SAVE confirmation", () => {
  it("accepts a Type 0x03 Mode 0x9C confirmation", () => {
    deviceStore.getState().setSaveStatus("saving");
    handlePacket(saveConfirm());
    expect(getDeviceState().saveStatus).toBe("saved");
  });

  it("accepts a Type 0x01 Mode 0x9C echo from the device", () => {
    deviceStore.getState().setSaveStatus("saving");
    handlePacket(saveEchoTypeOne());
    expect(getDeviceState().saveStatus).toBe("saved");
  });
});

// =============================================================================
// SLOT GRID DUMPS (Type 0x69) + EXPLICIT REFRESH
// =============================================================================

/** Build the 11 USB packets of a full 77-slot Type 0x69 dump */
function buildGridDump(
  record: (bank: number, slot: number) => number[]
): Uint8Array[] {
  const data: number[] = [];
  for (let bank = 0; bank < NUM_BANKS; bank++) {
    for (let slot = 0; slot < NUM_SLOTS; slot++) {
      data.push(...record(bank, slot));
    }
  }
  const packets: Uint8Array[] = [];
  for (let offset = 0; offset < data.length; offset += 58) {
    const p = new Uint8Array(64);
    p.set([0xaa, 0x55, 0x69, 0x02, 0x98, 110]);
    p.set(data.slice(offset, offset + 58), 6);
    packets.push(p);
  }
  return packets;
}

describe("slot grid dump handling", () => {
  it("populates the full grid from a dump", () => {
    // Record: [modifiedFlag, barCode, reserved, genre, pattern, tsN, tsD, tempo]
    const dump = buildGridDump((bank, slot) => [
      0x00,
      0x04,
      0x00,
      bank % 11,
      slot % 11,
      4,
      4,
      100,
    ]);
    for (const p of dump) handlePacket(p);

    const s = getDeviceState();
    expect(s.enumerationState).toBe("complete");
    expect(s.slotGrid[10][6]).toMatchObject({
      genreNum: 10,
      patternNum: 6,
      tempo: 100,
      isLoaded: true,
    });
  });

  it("ignores further dumps until resetSlotGridBuffer re-arms parsing", () => {
    const firstDump = buildGridDump(() => [0x00, 0x04, 0x00, 0, 0, 4, 4, 100]);
    for (const p of firstDump) handlePacket(p);
    expect(getDeviceState().slotGrid[0][0].tempo).toBe(100);

    // Device re-dumps (e.g. after a state request) with new values -> ignored
    const secondDump = buildGridDump(() => [0x00, 0x04, 0x00, 1, 1, 4, 4, 200]);
    for (const p of secondDump) handlePacket(p);
    expect(getDeviceState().slotGrid[0][0].tempo).toBe(100);

    // Explicit refresh (what sendSaveCommand does) -> next dump is accepted
    resetSlotGridBuffer();
    for (const p of secondDump) handlePacket(p);
    expect(getDeviceState().slotGrid[0][0]).toMatchObject({
      genreNum: 1,
      patternNum: 1,
      tempo: 200,
    });
  });
});

describe("maxBeat calibration plausibility guard", () => {
  // Beat wraps near section boundaries (not full-cycle wraps) leaked into
  // calibration during seamless transitions, ratcheting the progress bar
  // between ~94 and 100 on every cycle. Guard: only accept wraps within
  // +/-2 of the current maxBeat (all 121 patterns wrap at 98-100).

  it("accepts a plausible calibration (within tolerance)", () => {
    handlePacket(statusRunning(1));
    // Progress slot seeded with maxBeat=100 by fresh start

    // Simulate a real full-cycle wrap at beat 97 (Country P8 = 98 beats)
    handlePacket(statusRunning(97));
    handlePacket(statusRunning(0));

    expect(getDeviceState().progressMaxBeat).toBe(98);
  });

  it("ignores an implausible wrap (mid-transition section boundary)", () => {
    handlePacket(statusRunning(1));

    // Wrap at beat 24 (a 2-bar section boundary, not a real pattern end)
    // - previous logs showed calibrations to 94/95 corrupting the display
    handlePacket(statusRunning(24));
    handlePacket(statusRunning(0));

    // Kept the sane seed rather than accepting the junk value
    expect(getDeviceState().progressMaxBeat).toBe(100);
  });
});

describe("save verification against fresh grid dump", () => {
  // Setup leaves the device on Bank 1 Slot 1 with live state Rock P1
  // (genre 3, pattern 0) - armSaveVerification snapshots those values.

  it("marks the save as saved when the dump matches the expected values", () => {
    deviceStore.getState().setSaveStatus("saving");
    armSaveVerification();

    // Dump reports genre 3 / pattern 0 for every slot -> slot (0,0) matches
    const dump = buildGridDump(() => [0x00, 0x04, 0x00, 3, 0, 4, 4, 110]);
    for (const p of dump) handlePacket(p);

    expect(getDeviceState().saveStatus).toBe("saved");
  });

  it("keeps the save pending on mismatch (flash writes lag first dump)", () => {
    deviceStore.getState().setSaveStatus("saving");
    armSaveVerification();

    // First dump does NOT match yet (device is still flushing to flash)
    const stale = buildGridDump(() => [0x00, 0x04, 0x00, 5, 9, 4, 4, 110]);
    for (const p of stale) handlePacket(p);

    // Save stays "saving" instead of prematurely failing;
    // expectation is armed for another dump
    expect(getDeviceState().saveStatus).toBe("saving");
    expect(isSaveVerificationPending()).toBe(true);
  });

  it("confirms the save on a later matching dump (retry succeeds)", () => {
    deviceStore.getState().setSaveStatus("saving");
    armSaveVerification();

    // First dump: stale (mismatch, consumes one retry)
    const stale = buildGridDump(() => [0x00, 0x04, 0x00, 5, 9, 4, 4, 110]);
    for (const p of stale) handlePacket(p);
    expect(getDeviceState().saveStatus).toBe("saving");

    // Simulate the retry that sendSaveCommand schedules
    resetSlotGridBuffer();
    const fresh = buildGridDump(() => [0x00, 0x04, 0x00, 3, 0, 4, 4, 110]);
    for (const p of fresh) handlePacket(p);

    expect(getDeviceState().saveStatus).toBe("saved");
    expect(isSaveVerificationPending()).toBe(false);
  });

  it("gives up after exhausting the retry budget", () => {
    deviceStore.getState().setSaveStatus("saving");
    armSaveVerification();

    // 3 consecutive mismatched dumps (initial + 2 retries)
    for (let i = 0; i < 3; i++) {
      resetSlotGridBuffer();
      const dump = buildGridDump(() => [0x00, 0x04, 0x00, 5, 9, 4, 4, 110]);
      for (const p of dump) handlePacket(p);
    }

    expect(getDeviceState().saveStatus).toBe("failed");
    expect(isSaveVerificationPending()).toBe(false);
  });

  it("skips tempo verification when saved BPM exceeds one byte (extended range)", () => {
    // Set live state to a BPM above the slot record's 1-byte encoding range
    deviceStore.getState().setBpm(360);
    deviceStore.getState().setTempoMode("parts");
    deviceStore.getState().setSaveStatus("saving");
    armSaveVerification();

    // Genre/pattern match, tempo byte in the dump is 104 (360 & 0xFF)
    // -> should still verify as saved because tempo check is skipped
    const dump = buildGridDump(() => [0x00, 0x04, 0x00, 3, 0, 4, 4, 104]);
    for (const p of dump) handlePacket(p);

    expect(getDeviceState().saveStatus).toBe("saved");
  });

  it("does not touch save status when no save is in flight", () => {
    const dump = buildGridDump(() => [0x00, 0x04, 0x00, 5, 9, 4, 4, 110]);
    for (const p of dump) handlePacket(p);

    expect(getDeviceState().saveStatus).toBe("idle");
  });
});
