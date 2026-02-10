// MOOER DRUMMER X2 - Preset File Format (.prt)
// Types and XML parsing/generation for preset files
//
// Preset files are XML-based with the structure:
// <?xml version="1.0" encoding="utf-8"?>
// <PRESET>
//   <ParamInfo Index="0" Speed="120" Bar="4" Genre="0" Pattern="0" TimeSigM="4" TimeSigD="4"/>
// </PRESET>

import { GENRES, NUM_SLOTS, MIN_BPM, MAX_BPM } from "../protocol/constants";

// =============================================================================
// TYPES
// =============================================================================

/**
 * Represents a single slot's configuration in a preset file.
 * All values are 0-indexed internally, matching protocol conventions.
 */
export interface PresetSlot {
  /** Slot index (0-6) - maps to device slots 1-7 */
  index: number;
  /** Tempo in BPM (40-260 official, 10-360 extended) */
  speed: number;
  /** Bar length (1, 2, 4, or 8) */
  bar: number;
  /** Genre index (0-10) */
  genre: number;
  /** Pattern index (0-10) */
  pattern: number;
  /** Time signature numerator (2, 3, 4, 6, or 7) */
  timeSigM: number;
  /** Time signature denominator (4 or 8) */
  timeSigD: number;
}

/**
 * Validation result for a preset slot
 */
export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

// =============================================================================
// CONSTANTS
// =============================================================================

/** Valid bar lengths */
export const VALID_BAR_LENGTHS = [1, 2, 4, 8] as const;

/** Valid time signature numerators */
export const VALID_TIME_SIG_NUMERATORS = [2, 3, 4, 6, 7] as const;

/** Valid time signature denominators */
export const VALID_TIME_SIG_DENOMINATORS = [4, 8] as const;

/** Time signature lookup table by genre and pattern (0-indexed) */
// Pattern indices 8, 9, 10 may have different time signatures
export const TIME_SIG_TABLE: Record<number, Record<number, string>> = {
  // Pop: 4/4 for patterns 0-7, 3/4 for 8, 6/8 for 9-10
  0: { 0: "4/4", 1: "4/4", 2: "4/4", 3: "4/4", 4: "4/4", 5: "4/4", 6: "4/4", 7: "4/4", 8: "3/4", 9: "6/8", 10: "6/8" },
  // Funk
  1: { 0: "4/4", 1: "4/4", 2: "4/4", 3: "4/4", 4: "4/4", 5: "4/4", 6: "4/4", 7: "4/4", 8: "4/4", 9: "3/4", 10: "6/8" },
  // Blues
  2: { 0: "4/4", 1: "4/4", 2: "4/4", 3: "4/4", 4: "4/4", 5: "4/4", 6: "4/4", 7: "4/4", 8: "4/4", 9: "6/8", 10: "6/8" },
  // Rock
  3: { 0: "4/4", 1: "4/4", 2: "4/4", 3: "4/4", 4: "4/4", 5: "4/4", 6: "4/4", 7: "4/4", 8: "4/4", 9: "4/4", 10: "6/8" },
  // Metal
  4: { 0: "4/4", 1: "4/4", 2: "4/4", 3: "4/4", 4: "4/4", 5: "4/4", 6: "4/4", 7: "4/4", 8: "4/4", 9: "3/4", 10: "6/8" },
  // Jazz
  5: { 0: "4/4", 1: "4/4", 2: "4/4", 3: "4/4", 4: "4/4", 5: "4/4", 6: "4/4", 7: "4/4", 8: "4/4", 9: "4/4", 10: "2/4" },
  // Fusion
  6: { 0: "4/4", 1: "4/4", 2: "4/4", 3: "4/4", 4: "4/4", 5: "4/4", 6: "4/4", 7: "4/4", 8: "4/4", 9: "3/4", 10: "7/8" },
  // Punk
  7: { 0: "4/4", 1: "4/4", 2: "4/4", 3: "4/4", 4: "4/4", 5: "4/4", 6: "4/4", 7: "4/4", 8: "4/4", 9: "3/4", 10: "3/4" },
  // Latin
  8: { 0: "4/4", 1: "4/4", 2: "4/4", 3: "4/4", 4: "4/4", 5: "4/4", 6: "4/4", 7: "4/4", 8: "4/4", 9: "4/4", 10: "6/8" },
  // Country
  9: { 0: "4/4", 1: "4/4", 2: "4/4", 3: "4/4", 4: "4/4", 5: "4/4", 6: "4/4", 7: "4/4", 8: "4/4", 9: "3/4", 10: "6/8" },
  // Reggae
  10: { 0: "4/4", 1: "4/4", 2: "4/4", 3: "4/4", 4: "4/4", 5: "4/4", 6: "4/4", 7: "4/4", 8: "4/4", 9: "4/4", 10: "2/4" },
};

// =============================================================================
// PARSING
// =============================================================================

/**
 * Parse a .prt preset file XML string into PresetSlot objects
 * @param xmlString - The XML content of the .prt file
 * @returns Array of PresetSlot objects
 * @throws Error if XML is malformed or missing required elements
 */
export function parsePresetXml(xmlString: string): PresetSlot[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlString, "text/xml");
  
  // Check for parse errors
  const parseError = doc.querySelector("parsererror");
  if (parseError) {
    throw new Error(`XML parse error: ${parseError.textContent}`);
  }
  
  // Find the PRESET root element
  const presetRoot = doc.querySelector("PRESET");
  if (!presetRoot) {
    throw new Error("Invalid preset file: missing <PRESET> root element");
  }
  
  // Parse all ParamInfo elements
  const paramInfos = presetRoot.querySelectorAll("ParamInfo");
  if (paramInfos.length === 0) {
    throw new Error("Invalid preset file: no <ParamInfo> elements found");
  }
  
  const slots: PresetSlot[] = [];
  
  paramInfos.forEach((param, idx) => {
    const slot: PresetSlot = {
      index: parseInt(param.getAttribute("Index") || String(idx), 10),
      speed: parseInt(param.getAttribute("Speed") || "120", 10),
      bar: parseInt(param.getAttribute("Bar") || "4", 10),
      genre: parseInt(param.getAttribute("Genre") || "0", 10),
      pattern: parseInt(param.getAttribute("Pattern") || "0", 10),
      timeSigM: parseInt(param.getAttribute("TimeSigM") || "4", 10),
      timeSigD: parseInt(param.getAttribute("TimeSigD") || "4", 10),
    };
    slots.push(slot);
  });
  
  return slots;
}

/**
 * Parse a File object (from file input) into PresetSlot objects
 * @param file - File object from input element
 * @returns Promise resolving to array of PresetSlot objects
 */
export async function parsePresetFile(file: File): Promise<PresetSlot[]> {
  const text = await file.text();
  return parsePresetXml(text);
}

// =============================================================================
// GENERATION
// =============================================================================

/**
 * Generate a .prt preset XML string from PresetSlot objects
 * @param slots - Array of PresetSlot objects to include
 * @returns XML string for the preset file
 */
export function generatePresetXml(slots: PresetSlot[]): string {
  const lines: string[] = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<PRESET>',
  ];
  
  for (const slot of slots) {
    const attrs = [
      `Index="${slot.index}"`,
      `Speed="${slot.speed}"`,
      `Bar="${slot.bar}"`,
      `Genre="${slot.genre}"`,
      `Pattern="${slot.pattern}"`,
      `TimeSigM="${slot.timeSigM}"`,
      `TimeSigD="${slot.timeSigD}"`,
    ].join(" ");
    
    lines.push(`    <ParamInfo ${attrs}/>`);
  }
  
  lines.push('</PRESET>');
  
  return lines.join("\n");
}

// =============================================================================
// VALIDATION
// =============================================================================

/**
 * Validate a PresetSlot
 * @param slot - The slot to validate
 * @returns ValidationResult with errors if any
 */
export function validatePresetSlot(slot: PresetSlot): ValidationResult {
  const errors: string[] = [];
  
  // Index validation (0-6 for 7 slots)
  if (!Number.isInteger(slot.index) || slot.index < 0 || slot.index >= NUM_SLOTS) {
    errors.push(`Invalid index ${slot.index}: must be 0-${NUM_SLOTS - 1}`);
  }
  
  // Speed/BPM validation
  if (!Number.isInteger(slot.speed) || slot.speed < MIN_BPM || slot.speed > MAX_BPM) {
    errors.push(`Invalid speed ${slot.speed}: must be ${MIN_BPM}-${MAX_BPM}`);
  }
  
  // Bar length validation
  if (!(VALID_BAR_LENGTHS as readonly number[]).includes(slot.bar)) {
    errors.push(`Invalid bar length ${slot.bar}: must be 1, 2, 4, or 8`);
  }
  
  // Genre validation (0-10 for 11 genres)
  if (!Number.isInteger(slot.genre) || slot.genre < 0 || slot.genre >= GENRES.length) {
    errors.push(`Invalid genre ${slot.genre}: must be 0-${GENRES.length - 1}`);
  }
  
  // Pattern validation (0-10 for 11 patterns)
  if (!Number.isInteger(slot.pattern) || slot.pattern < 0 || slot.pattern > 10) {
    errors.push(`Invalid pattern ${slot.pattern}: must be 0-10`);
  }
  
  // Time signature numerator validation
  if (!(VALID_TIME_SIG_NUMERATORS as readonly number[]).includes(slot.timeSigM)) {
    errors.push(`Invalid time signature numerator ${slot.timeSigM}: must be 2, 3, 4, 6, or 7`);
  }
  
  // Time signature denominator validation
  if (!(VALID_TIME_SIG_DENOMINATORS as readonly number[]).includes(slot.timeSigD)) {
    errors.push(`Invalid time signature denominator ${slot.timeSigD}: must be 4 or 8`);
  }
  
  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Validate all slots in a preset
 * @param slots - Array of PresetSlot objects
 * @returns ValidationResult with all errors
 */
export function validatePreset(slots: PresetSlot[]): ValidationResult {
  const errors: string[] = [];
  
  if (slots.length === 0) {
    errors.push("Preset contains no slots");
    return { valid: false, errors };
  }
  
  // Check for duplicate indices
  const indices = new Set<number>();
  for (const slot of slots) {
    if (indices.has(slot.index)) {
      errors.push(`Duplicate slot index: ${slot.index}`);
    }
    indices.add(slot.index);
  }
  
  // Validate each slot
  for (const slot of slots) {
    const result = validatePresetSlot(slot);
    if (!result.valid) {
      errors.push(`Slot ${slot.index + 1}: ${result.errors.join(", ")}`);
    }
  }
  
  return {
    valid: errors.length === 0,
    errors,
  };
}

// =============================================================================
// HELPERS
// =============================================================================

/**
 * Get the expected time signature for a genre/pattern combination
 * @param genre - Genre index (0-10)
 * @param pattern - Pattern index (0-10)
 * @returns Time signature string (e.g., "4/4") or null if unknown
 */
export function getExpectedTimeSig(genre: number, pattern: number): string | null {
  return TIME_SIG_TABLE[genre]?.[pattern] ?? null;
}

/**
 * Parse a time signature string into numerator/denominator
 * @param timeSig - Time signature string (e.g., "4/4", "6/8")
 * @returns Object with m (numerator) and d (denominator), or null if invalid
 */
export function parseTimeSig(timeSig: string): { m: number; d: number } | null {
  const match = timeSig.match(/^(\d+)\/(\d+)$/);
  if (!match) return null;
  
  const m = parseInt(match[1], 10);
  const d = parseInt(match[2], 10);
  
  if (isNaN(m) || isNaN(d)) return null;
  
  return { m, d };
}

/**
 * Get genre name from index
 * @param genre - Genre index (0-10)
 * @returns Genre name or "Unknown"
 */
export function getGenreName(genre: number): string {
  return GENRES[genre] ?? "Unknown";
}

/**
 * Create a default PresetSlot for a given index
 * @param index - Slot index (0-6)
 * @returns Default PresetSlot with Pop genre, pattern 0, 120 BPM, 4 bars, 4/4 time
 */
export function createDefaultSlot(index: number): PresetSlot {
  return {
    index,
    speed: 120,
    bar: 4,
    genre: 0,
    pattern: 0,
    timeSigM: 4,
    timeSigD: 4,
  };
}
