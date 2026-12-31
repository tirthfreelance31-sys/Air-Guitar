/**
 * Song data file for Air Harp's "Learn the song" mode.
 *
 * To add a new song:
 * 1. Append an object to `SONGS` below with a unique `id`, `title`, and `beatMs` (ms between notes).
 * 2. Provide `notes` as an array of note names (e.g. "E6") or `{ note, hand }` objects.
 *    If `hand` is omitted, it is automatically looked up from `layout`.
 * 3. Optional: provide a custom `layout` (defaults to `DEFAULT_LAYOUT`).
 */

/**
 * Default 8-string layout ordered top to bottom on each side:
 * - Left column:  E6, D#6, C#6, A5
 * - Right column: E5, D#5, C#5, G#5
 */
export const DEFAULT_LAYOUT = Object.freeze([
  Object.freeze({ note: "E6", hand: "left", row: 0 }),
  Object.freeze({ note: "D#6", hand: "left", row: 1 }),
  Object.freeze({ note: "C#6", hand: "left", row: 2 }),
  Object.freeze({ note: "A5", hand: "left", row: 3 }),
  Object.freeze({ note: "E5", hand: "right", row: 0 }),
  Object.freeze({ note: "D#5", hand: "right", row: 1 }),
  Object.freeze({ note: "C#5", hand: "right", row: 2 }),
  Object.freeze({ note: "G#5", hand: "right", row: 3 }),
]);

/**
 * Built-in song list.
 * Default song: E6 E6 E6 E5, D#6 D#6 D#6 D#5, C#6 C#6 C#6 C#5, A5 A5 G#5.
 */
export const SONGS = Object.freeze([
  Object.freeze({
    id: "e-major-cascade",
    title: "E Major Cascade",
    beatMs: 1350, // ~1.35 s between notes
    layout: DEFAULT_LAYOUT,
    notes: Object.freeze([
      "E6",
      "E6",
      "E6",
      "E5",
      "D#6",
      "D#6",
      "D#6",
      "D#5",
      "C#6",
      "C#6",
      "C#6",
      "C#5",
      "A5",
      "A5",
      "G#5",
    ]),
  }),
]);

/**
 * Resolve a song definition into normalized step objects `{ note, hand, handLabel }`.
 * Works with either string entries ("E6") or object entries ({ note: "E6", hand: "left" }).
 */
export function resolveSongSteps(song = SONGS[0]) {
  const layout = song.layout ?? DEFAULT_LAYOUT;
  const handByNote = new Map(layout.map((entry) => [entry.note, entry.hand]));

  return song.notes.map((entry) => {
    const note = typeof entry === "string" ? entry : entry.note;
    const hand = (typeof entry === "object" && entry.hand) || handByNote.get(note) || "left";
    return {
      note,
      hand,
      handLabel: hand === "right" ? "Right hand" : "Left hand",
    };
  });
}

export function getDefaultSong() {
  return SONGS[0];
}
