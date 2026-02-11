/**
 * Pattern Max Beat Lookup Table
 *
 * Maximum beat-counter tick values for each genre/pattern combination.
 * All 121 patterns (11 genres × 11 patterns) measured empirically via
 * drummer_pattern_sweep.py at 80 BPM with 3 cycles per pattern.
 *
 * KEY FINDING: Nearly all patterns are exactly 100 beats (counter 0-99).
 * Only 3 exceptions exist, all in Country and Reggae genres.
 * The earlier values of 62-63 for 3/4, 6/8, etc. were measurement artifacts
 * from running at high BPM where USB polling missed beats near the wrap point.
 *
 * The beat counter runs from 0 to (maxBeat - 1):
 *   - BEAT_RESOLUTION = 3 (subdivisions per beat)
 *   - Standard patterns: 100 ticks (counter 0-99)
 *   - Country Pat-7: 99 ticks (counter 0-98) — confirmed
 *   - Country Pat-8: 98 ticks (counter 0-97) — confirmed
 *   - Reggae Pat-11: 99 ticks (counter 0-98) — probable (wraps=[97,97,98])
 *
 * Used to pre-seed progress bar denominator so it's accurate from beat 1.
 *
 * @see drummer_pattern_sweep.py — calibration tool
 * @see drummer_pattern_sweep_results.json — raw measurement data
 * @see vendor/DRUMMER_X2_STOP_BEHAVIOR.md — stop/transition behavior
 */

/**
 * Patterns that deviate from the standard 100 beats.
 *
 * Only 3 out of 121 patterns are non-100:
 *   - Country Pat-7 (genre 9, pattern 6): 99 beats — CONFIRMED (wraps=[96,98,98])
 *   - Country Pat-8 (genre 9, pattern 7): 98 beats — CONFIRMED (wraps=[95,97,97])
 *   - Reggae Pat-11 (genre 10, pattern 10): 99 beats — probable (wraps=[97,97,98])
 *
 * All other patterns — including ALL 3/4, 6/8, 7/8, and 2/4 time signatures —
 * are exactly 100 beats. The time signature affects the musical structure
 * (bar length, feel) but NOT the beat counter range.
 */
const PATTERN_MAX_BEATS: Record<number, Record<number, number>> = {
  // COUNTRY (Genre 9) — only genre with confirmed non-100 patterns
  9: {
    6: 99, // Country Pat-7: 99 beats (confirmed, 3 cycles agree)
    7: 98, // Country Pat-8: 98 beats (confirmed, 3 cycles agree)
  },
  // REGGAE (Genre 10) — one probable non-100 pattern
  10: {
    10: 99, // Reggae Pat-11 (2/4): 99 beats (wraps=[97,97,98], probable)
  },
};

/** Default max beat — applies to 118 out of 121 patterns */
export const DEFAULT_MAX_BEAT = 100;

/**
 * Get the expected maximum beat position for a genre/pattern combination.
 *
 * Returns 100 for all patterns except the 3 known exceptions.
 *
 * @param genre  Genre number (0-10)
 * @param pattern Pattern number (0-10)
 * @returns Maximum beat-counter tick value (100 for most, 98-99 for exceptions)
 */
export function getMaxBeat(genre: number, pattern: number): number {
  return PATTERN_MAX_BEATS[genre]?.[pattern] ?? DEFAULT_MAX_BEAT;
}

/**
 * Section size in beat-counter ticks for stop/transition boundary prediction.
 *
 * All patterns use 24-tick sections (2 bars in 4/4 equivalent).
 * This is consistent across all time signatures — the device always uses
 * 24-tick internal sections regardless of the musical time signature.
 *
 * @see vendor/DRUMMER_X2_STOP_BEHAVIOR.md — section boundary analysis
 */
export function getSectionSize(_genre: number, _pattern: number): number {
  return 24;
}
