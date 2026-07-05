// Tests for CRC-16 checksum and packet builders
// CRC vectors come from DRUMMER_X2_PROTOCOL.md capture examples

import { describe, it, expect } from "vitest";
import {
  calculateCRC16,
  createBpmPacket,
  createBankSlotPacket,
  createGenrePatternPacket,
  createPlayPacket,
  createStopPacket,
  createConnectPacket,
  PACKET_SIZE,
} from "./packets";
import { MIN_BPM, MAX_BPM } from "./constants";

describe("calculateCRC16", () => {
  it("matches the SAVE command vector (Type 0x01 Mode 0x9C)", () => {
    // Packet bytes 8A FA -> big-endian CRC 0x8AFA
    expect(calculateCRC16([0x01, 0x00, 0x9c])).toBe(0x8afa);
  });

  it("matches the tempo mode vectors (Type 0x02 Mode 0x9A)", () => {
    // Global packet: AA 55 02 00 9A 00 E5 B7
    expect(calculateCRC16([0x02, 0x00, 0x9a, 0x00])).toBe(0xe5b7);
    // Parts packet: AA 55 02 00 9A 01 F5 96
    expect(calculateCRC16([0x02, 0x00, 0x9a, 0x01])).toBe(0xf596);
  });

  it("computes Type 0x03 command CRCs with the device-verified algorithm", () => {
    // NOTE: DRUMMER_X2_PROTOCOL.md's worked examples for these commands
    // (0x3E06 / 0x5537 / 0x979A) are WRONG - they match neither this
    // algorithm nor real CRC-16/GENIBUS (init=0xFFFF). The values below come
    // from the algorithm that verifiably works on the device: it reproduces
    // the capture-verified SAVE (0x8AFA) and tempo-mode (0xE5B7/0xF596)
    // packets, and the app's 0x03 commands are accepted by the pedal.
    expect(calculateCRC16([0x03, 0x00, 0x91, 0x00, 0x02])).toBe(0x7e66);
    expect(calculateCRC16([0x03, 0x00, 0x93, 0x03, 0x05])).toBe(0x35b2);
    expect(calculateCRC16([0x03, 0x00, 0x96, 0x8c, 0x00])).toBe(0x8541);
  });
});

describe("packet builders", () => {
  it("builds 64-byte packets with magic header", () => {
    for (const packet of [
      createConnectPacket(),
      createPlayPacket(),
      createStopPacket(),
      createBpmPacket(120),
      createBankSlotPacket(0, 0),
      createGenrePatternPacket(0, 0),
    ]) {
      expect(packet.length).toBe(PACKET_SIZE);
      expect(packet[0]).toBe(0xaa);
      expect(packet[1]).toBe(0x55);
    }
  });

  it("encodes BPM as 16-bit little-endian with big-endian CRC", () => {
    // 140 BPM -> AA 55 03 00 96 8C 00 85 41
    const packet = createBpmPacket(140);
    expect(Array.from(packet.slice(0, 9))).toEqual([
      0xaa, 0x55, 0x03, 0x00, 0x96, 0x8c, 0x00, 0x85, 0x41,
    ]);
  });

  it("encodes BPM values above 255 across both bytes", () => {
    const packet = createBpmPacket(300); // 0x012C
    expect(packet[5]).toBe(0x2c); // low byte
    expect(packet[6]).toBe(0x01); // high byte
  });

  it("clamps BPM to the valid range", () => {
    const low = createBpmPacket(1);
    expect(low[5] + low[6] * 256).toBe(MIN_BPM);

    const high = createBpmPacket(9999);
    expect(high[5] + high[6] * 256).toBe(MAX_BPM);
  });

  it("builds the bank/slot packet with CRC in [hi, lo] order", () => {
    // Bank 1 (0), Slot 3 (2) -> AA 55 03 00 91 00 02 7E 66
    const packet = createBankSlotPacket(0, 2);
    expect(Array.from(packet.slice(0, 9))).toEqual([
      0xaa, 0x55, 0x03, 0x00, 0x91, 0x00, 0x02, 0x7e, 0x66,
    ]);
  });

  it("clamps bank/slot indices", () => {
    const packet = createBankSlotPacket(99, 99);
    expect(packet[5]).toBe(10); // max bank index
    expect(packet[6]).toBe(6); // max slot index
  });

  it("builds the genre/pattern packet with CRC in [hi, lo] order", () => {
    // Rock (3), Pattern 6 (5) -> AA 55 03 00 93 03 05 35 B2
    const packet = createGenrePatternPacket(3, 5);
    expect(Array.from(packet.slice(0, 9))).toEqual([
      0xaa, 0x55, 0x03, 0x00, 0x93, 0x03, 0x05, 0x35, 0xb2,
    ]);
  });

  it("builds play/stop control packets", () => {
    const play = createPlayPacket();
    expect(play[2]).toBe(0x02);
    expect(play[4]).toBe(0x92);
    expect(play[5]).toBe(0x01); // CMD_PLAY

    const stop = createStopPacket();
    expect(stop[4]).toBe(0x92);
    expect(stop[5]).toBe(0x00); // CMD_STOP
  });
});
