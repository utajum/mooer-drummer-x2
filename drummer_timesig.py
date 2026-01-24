"""
DRUMMER X2 Time Signature Lookup Table

Time signatures for all 121 patterns (11 genres x 11 patterns).
Data extracted from DRUMMER X2 Manual pages 22-27.

Note: The USB protocol byte 8 encoding cannot reliably identify time signatures.
This hardcoded lookup table is the only reliable method.
"""

# Time signature lookup table by genre and pattern (0-indexed)
# Format: TIME_SIGNATURES[genre][pattern] = "time_sig"
#
# Genre mapping:
#   0 = Pop, 1 = Funk, 2 = Blues, 3 = Rock, 4 = Metal,
#   5 = Jazz, 6 = Fusion, 7 = Punk, 8 = Latin, 9 = Country, 10 = Reggae
#
# Pattern: 0-10 (displayed as 1-11)

TIME_SIGNATURES = {
    # POP (Genre 0)
    0: {
        0: "4/4",
        1: "4/4",
        2: "4/4",
        3: "4/4",
        4: "4/4",
        5: "4/4",
        6: "4/4",
        7: "4/4",
        8: "3/4",
        9: "6/8",
        10: "6/8",
    },
    # FUNK (Genre 1)
    1: {
        0: "4/4",
        1: "4/4",
        2: "4/4",
        3: "4/4",
        4: "4/4",
        5: "4/4",
        6: "4/4",
        7: "4/4",
        8: "4/4",
        9: "3/4",
        10: "6/8",
    },
    # BLUES (Genre 2)
    2: {
        0: "4/4",
        1: "4/4",
        2: "4/4",
        3: "4/4",
        4: "4/4",
        5: "4/4",
        6: "4/4",
        7: "4/4",
        8: "4/4",
        9: "6/8",
        10: "6/8",
    },
    # ROCK (Genre 3)
    3: {
        0: "4/4",
        1: "4/4",
        2: "4/4",
        3: "4/4",
        4: "4/4",
        5: "4/4",
        6: "4/4",
        7: "4/4",
        8: "4/4",
        9: "4/4",
        10: "6/8",
        # Note: Manual shows pattern 8 as "4/8" but this is a typo - it's 4/4
    },
    # METAL (Genre 4)
    4: {
        0: "4/4",
        1: "4/4",
        2: "4/4",
        3: "4/4",
        4: "4/4",
        5: "4/4",
        6: "4/4",
        7: "4/4",
        8: "4/4",
        9: "3/4",
        10: "6/8",
    },
    # JAZZ (Genre 5)
    5: {
        0: "4/4",
        1: "4/4",
        2: "4/4",
        3: "4/4",
        4: "4/4",
        5: "4/4",
        6: "4/4",
        7: "4/4",
        8: "4/4",
        9: "4/4",
        10: "2/4",
    },
    # FUSION (Genre 6)
    6: {
        0: "4/4",
        1: "4/4",
        2: "4/4",
        3: "4/4",
        4: "4/4",
        5: "4/4",
        6: "4/4",
        7: "4/4",
        8: "4/4",
        9: "3/4",
        10: "7/8",
    },
    # PUNK (Genre 7)
    7: {
        0: "4/4",
        1: "4/4",
        2: "4/4",
        3: "4/4",
        4: "4/4",
        5: "4/4",
        6: "4/4",
        7: "4/4",
        8: "4/4",
        9: "3/4",
        10: "3/4",
    },
    # LATIN (Genre 8)
    8: {
        0: "4/4",
        1: "4/4",
        2: "4/4",
        3: "4/4",
        4: "4/4",
        5: "4/4",
        6: "4/4",
        7: "4/4",
        8: "4/4",
        9: "4/4",
        10: "6/8",
    },
    # COUNTRY (Genre 9)
    9: {
        0: "4/4",
        1: "4/4",
        2: "4/4",
        3: "4/4",
        4: "4/4",
        5: "4/4",
        6: "4/4",
        7: "4/4",
        8: "4/4",
        9: "3/4",
        10: "6/8",
    },
    # REGGAE (Genre 10)
    10: {
        0: "4/4",
        1: "4/4",
        2: "4/4",
        3: "4/4",
        4: "4/4",
        5: "4/4",
        6: "4/4",
        7: "4/4",
        8: "4/4",
        9: "4/4",
        10: "2/4",
        # Note: Manual shows pattern 11 as "2/8" but this is a typo - it's 2/4
    },
}


def get_time_signature(genre, pattern):
    """
    Get time signature for a given genre and pattern.

    Args:
        genre: Genre number (0-10)
        pattern: Pattern number (0-10)

    Returns:
        Time signature string (e.g., "4/4", "3/4", "6/8", "7/8", "2/4")
        Returns "?/?" if genre or pattern is out of range or unknown.
    """
    if genre is None or pattern is None:
        return "?/?"
    if genre in TIME_SIGNATURES and pattern in TIME_SIGNATURES[genre]:
        return TIME_SIGNATURES[genre][pattern]
    return "?/?"


# Summary of non-4/4 time signatures for quick reference:
#
# 3/4 Time:
#   - Pop pattern 9
#   - Funk pattern 10
#   - Metal pattern 10
#   - Fusion pattern 10
#   - Punk patterns 10, 11
#   - Country pattern 10
#
# 6/8 Time:
#   - Pop patterns 10, 11
#   - Funk pattern 11
#   - Blues patterns 10, 11
#   - Rock pattern 11
#   - Metal pattern 11
#   - Latin pattern 11
#   - Country pattern 11
#
# 7/8 Time:
#   - Fusion pattern 11
#
# 2/4 Time:
#   - Jazz pattern 11
#   - Reggae pattern 11
