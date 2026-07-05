// Tests for the pure packet parser

import { describe, it, expect } from "vitest";
import { parsePacket } from "./parser";

/** Build a 64-byte packet from leading bytes */
function packet(...bytes: number[]): Uint8Array {
  const p = new Uint8Array(64);
  p.set(bytes);
  return p;
}

describe("parsePacket", () => {
  it("rejects packets without the magic header", () => {
    const result = parsePacket(packet(0x00, 0x00, 0x02, 0x00, 0x95));
    expect(result.type).toBe("unknown");
  });

  it("rejects short packets", () => {
    const result = parsePacket(new Uint8Array([0xaa, 0x55]));
    expect(result.type).toBe("unknown");
  });

  it("parses RUNNING status with beat position", () => {
    // Mode 0x95, beat=42, byte8 barCode 0b01 (upper 2 bits) = 4 bars
    const result = parsePacket(
      packet(0xaa, 0x55, 0x02, 0x00, 0x95, 42, 0x00, 0x00, 0b01_000000)
    );
    expect(result).toMatchObject({
      type: "status",
      state: "RUNNING",
      beatPosition: 42,
      barLength: 4,
    });
  });

  it("parses transport record 0x92 byte5=0x00 as STOPPED", () => {
    const result = parsePacket(
      packet(0xaa, 0x55, 0x02, 0x00, 0x92, 0x00, 0x00, 0x00, 0x00)
    );
    expect(result).toMatchObject({
      type: "status",
      state: "STOPPED",
      beatPosition: 0,
    });
  });

  it("parses transport record 0x92 byte5=0x01 as RUNNING (play flag, not beat)", () => {
    // The device dumps this record while playing - it mirrors the PLAY
    // command [02 00 92 01]. Parsing it as STOPPED caused state flapping.
    const result = parsePacket(
      packet(0xaa, 0x55, 0x02, 0x00, 0x92, 0x01, 0x00, 0x00, 0x00)
    );
    expect(result).toMatchObject({
      type: "status",
      state: "RUNNING",
      beatPosition: 0, // byte5 is the play flag, not a beat position
    });
  });

  it("parses tempo mode status (Mode 0x9A)", () => {
    const global = parsePacket(
      packet(0xaa, 0x55, 0x02, 0x00, 0x9a, 0x00, 0x00, 0x00, 0x00)
    );
    expect(global).toMatchObject({ type: "tempo_mode", mode: "global" });

    const parts = parsePacket(
      packet(0xaa, 0x55, 0x02, 0x00, 0x9a, 0x01, 0x00, 0x00, 0x00)
    );
    expect(parts).toMatchObject({ type: "tempo_mode", mode: "parts" });
  });

  it("parses BPM change (16-bit little-endian)", () => {
    // 300 BPM = 0x012C -> byte5=0x2C byte6=0x01
    const result = parsePacket(
      packet(0xaa, 0x55, 0x03, 0x00, 0x96, 0x2c, 0x01)
    );
    expect(result).toMatchObject({ type: "bpm_change", bpm: 300 });
  });

  it("parses genre/pattern change", () => {
    const result = parsePacket(
      packet(0xaa, 0x55, 0x03, 0x00, 0x93, 0x03, 0x05)
    );
    expect(result).toMatchObject({ type: "genre_pattern", genre: 3, pattern: 5 });
  });

  it("parses bank/slot change", () => {
    const result = parsePacket(
      packet(0xaa, 0x55, 0x03, 0x00, 0x91, 0x0a, 0x06)
    );
    expect(result).toMatchObject({ type: "bank_slot", bank: 10, slot: 6 });
  });

  it("parses time signature confirmation", () => {
    const result = parsePacket(
      packet(0xaa, 0x55, 0x03, 0x00, 0x94, 0x06, 0x08)
    );
    expect(result).toMatchObject({
      type: "time_sig_confirm",
      numerator: 6,
      denominator: 8,
      timeSig: "6/8",
    });
  });

  it("parses bar length confirmation (bar code map)", () => {
    const cases: Array<[number, number]> = [
      [0x01, 2],
      [0x02, 1],
      [0x04, 4],
      [0x08, 8],
    ];
    for (const [code, bars] of cases) {
      const result = parsePacket(
        packet(0xaa, 0x55, 0x03, 0x00, 0x97, code, 0x00)
      );
      expect(result).toMatchObject({
        type: "bar_length_confirm",
        barLength: bars,
      });
    }
  });

  it("parses device info name and firmware", () => {
    const p = new Uint8Array(64);
    p.set([0xaa, 0x55, 0x31, 0x00, 0x00]);
    // Name at bytes 5-20
    const name = "DRUMMER X2";
    for (let i = 0; i < name.length; i++) p[5 + i] = name.codePointAt(i)!;
    // Firmware "V1.0.2" somewhere after
    const fw = "V1.0.2";
    for (let i = 0; i < fw.length; i++) p[30 + i] = fw.codePointAt(i)!;

    const result = parsePacket(p);
    expect(result).toMatchObject({
      type: "device_info",
      name: "DRUMMER X2",
      firmware: "V1.0.2",
    });
  });

  it("parses valid slot records from Type 0x69 data", () => {
    const p = new Uint8Array(64);
    p.set([0xaa, 0x55, 0x69, 0x02, 0x98, 110]); // header + global BPM 110
    // One slot record at byte 6:
    // [flag, barCode, reserved, genre, pattern, tsNum, tsDenom, tempo]
    p.set([0x00, 0x04, 0x00, 3, 5, 4, 4, 140], 6);

    const result = parsePacket(p);
    expect(result.type).toBe("slot_grid");
    if (result.type === "slot_grid") {
      expect(result.globalBpm).toBe(110);
      expect(result.slots[0]).toMatchObject({
        genreIndex: 3,
        patternIndex: 5,
        timeSig: "4/4",
        barLength: 4,
        tempo: 140,
      });
    }
  });

  it("accepts slot records with the modified flag set (b0=1)", () => {
    const p = new Uint8Array(64);
    p.set([0xaa, 0x55, 0x69, 0x02, 0x98, 110]);
    p.set([0x01, 0x02, 0x00, 9, 6, 3, 4, 90], 6); // b0=1 (user-modified slot)

    const result = parsePacket(p);
    if (result.type === "slot_grid") {
      expect(result.slots).toHaveLength(1);
      expect(result.slots[0]).toMatchObject({ genreIndex: 9, barLength: 1 });
    } else {
      expect.fail("expected slot_grid");
    }
  });

  it("skips invalid slot records (bad reserved byte / bar code / ranges)", () => {
    const p = new Uint8Array(64);
    p.set([0xaa, 0x55, 0x69, 0x02, 0x98, 110]);
    p.set([0x00, 0x04, 0xff, 3, 5, 4, 4, 140], 6); // b2 != 0
    p.set([0x00, 0x03, 0x00, 3, 5, 4, 4, 140], 14); // invalid bar code
    p.set([0x00, 0x04, 0x00, 11, 5, 4, 4, 140], 22); // genre out of range

    const result = parsePacket(p);
    if (result.type === "slot_grid") {
      expect(result.slots).toHaveLength(0);
    } else {
      expect.fail("expected slot_grid");
    }
  });
});
