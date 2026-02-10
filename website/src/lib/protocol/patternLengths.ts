/**
 * Pattern Max Beat Lookup Table
 *
 * Maximum beat-counter tick values for each genre/pattern combination.
 * Values determined empirically from 200+ USB packet capture events.
 *
 * The beat counter runs from 0 to maxBeat, where:
 *   - BEAT_RESOLUTION = 3 (subdivisions per beat)
 *   - Long patterns (most 4/4): 100 ticks = ~8 bars
 *   - Short patterns (some 3/4, 6/8, Funk/Fusion): 62-63 ticks
 *
 * Used to pre-seed progress bar denominator so it's accurate from beat 1.
 *
 * @see vendor/DRUMMER_X2_STOP_BEHAVIOR.md
 */

/**
 * Max beat position observed per genre/pattern.
 *
 * Index: PATTERN_MAX_BEATS[genre][pattern]
 * Genre 0-10, Pattern 0-10
 *
 * Key empirical findings:
 *   - Pop Pat-9 (3/4): 62          - Pop Pat-10 (6/8): 63
 *   - Funk Pat-1 (4/4): 63         - Funk Pat-10 (3/4): 62
 *   - Blues Pat-10 (6/8): 63        - Blues Pat-11 (6/8): 63
 *   - Rock Pat-11 (6/8): 63        - Metal Pat-10 (3/4): 62
 *   - Metal Pat-11 (6/8): 63       - Jazz Pat-11 (2/4): 100
 *   - Fusion Pat-1 (4/4): 62       - Fusion Pat-10 (3/4): 62
 *   - Fusion Pat-11 (7/8): 100     - Punk Pat-10 (3/4): 62
 *   - Punk Pat-11 (3/4): 62        - Latin Pat-11 (6/8): 63
 *   - Country Pat-10 (3/4): 62     - Country Pat-11 (6/8): 63
 *   - Reggae Pat-11 (2/4): 100
 *
 * Default for untested patterns: 100 (safe upper bound)
 */
const PATTERN_MAX_BEATS: Record<number, Record<number, number>> = {
  // POP (Genre 0)
  0: {
    0: 100, 1: 100, 2: 100, 3: 100, 4: 100,
    5: 100, 6: 100, 7: 100,
    8: 62,   // 3/4
    9: 63,   // 6/8
    10: 63,  // 6/8
  },
  // FUNK (Genre 1)
  1: {
    0: 63,   // 4/4 but short pattern
    1: 100, 2: 100, 3: 100, 4: 100,
    5: 100, 6: 100, 7: 100, 8: 100,
    9: 62,   // 3/4
    10: 63,  // 6/8
  },
  // BLUES (Genre 2)
  2: {
    0: 100, 1: 100, 2: 100, 3: 100, 4: 100,
    5: 100, 6: 100, 7: 100, 8: 100,
    9: 63,   // 6/8
    10: 63,  // 6/8
  },
  // ROCK (Genre 3)
  3: {
    0: 100, 1: 100, 2: 100, 3: 100, 4: 100,
    5: 100, 6: 100, 7: 100, 8: 100, 9: 100,
    10: 63,  // 6/8
  },
  // METAL (Genre 4)
  4: {
    0: 100, 1: 100, 2: 100, 3: 100, 4: 100,
    5: 100, 6: 100, 7: 100, 8: 100,
    9: 62,   // 3/4
    10: 63,  // 6/8
  },
  // JAZZ (Genre 5)
  5: {
    0: 100, 1: 100, 2: 100, 3: 100, 4: 100,
    5: 100, 6: 100, 7: 100, 8: 100, 9: 100,
    10: 100, // 2/4 — still 100 beats
  },
  // FUSION (Genre 6)
  6: {
    0: 62,   // 4/4 but short pattern
    1: 100, 2: 100, 3: 100, 4: 100,
    5: 100, 6: 100, 7: 100, 8: 100,
    9: 62,   // 3/4
    10: 100, // 7/8 — still 100 beats
  },
  // PUNK (Genre 7)
  7: {
    0: 100, 1: 100, 2: 100, 3: 100, 4: 100,
    5: 100, 6: 100, 7: 100, 8: 100,
    9: 62,   // 3/4
    10: 62,  // 3/4
  },
  // LATIN (Genre 8)
  8: {
    0: 100, 1: 100, 2: 100, 3: 100, 4: 100,
    5: 100, 6: 100, 7: 100, 8: 100, 9: 100,
    10: 63,  // 6/8
  },
  // COUNTRY (Genre 9)
  9: {
    0: 100, 1: 100, 2: 100, 3: 100, 4: 100,
    5: 100, 6: 100, 7: 100, 8: 100,
    9: 62,   // 3/4
    10: 63,  // 6/8
  },
  // REGGAE (Genre 10)
  10: {
    0: 100, 1: 100, 2: 100, 3: 100, 4: 100,
    5: 100, 6: 100, 7: 100, 8: 100, 9: 100,
    10: 100, // 2/4 — still 100 beats
  },
};

/** Default max beat for unknown patterns */
const DEFAULT_MAX_BEAT = 100;

/**
 * Get the expected maximum beat position for a genre/pattern combination.
 *
 * @param genre  Genre number (0-10)
 * @param pattern Pattern number (0-10)
 * @returns Maximum beat-counter tick value (e.g. 100 or 62-63)
 */
export function getMaxBeat(genre: number, pattern: number): number {
  return PATTERN_MAX_BEATS[genre]?.[pattern] ?? DEFAULT_MAX_BEAT;
}

/**
 * Section size in beat-counter ticks for stop/transition boundary prediction.
 *
 * For long patterns (maxBeat >= 75): 24 ticks (2 bars in 4/4)
 * For short patterns (maxBeat < 75): varies by pattern structure
 */
export function getSectionSize(genre: number, pattern: number): number {
  const maxBeat = getMaxBeat(genre, pattern);
  return maxBeat >= 75 ? 24 : 12;
}
