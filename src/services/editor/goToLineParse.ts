/**
 * Go to Line input — accept a positive integer, including leading zeros,
 * and reject everything else (ranges, file:line, anchors, fullwidth digits).
 * Clamping to the document is separate: an out-of-range line is still a line.
 *
 * @module services/editor/goToLineParse
 */

/** Digits only, so `0903` is 903 and `1.5` / `+5` / `1e2` are not lines. */
const LINE_RE = /^[0-9]+$/;

/**
 * Parse a Go to Line field. Returns the line number (1-based) or null when
 * the text is not a single positive integer.
 */
export function parseGoToLineInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!LINE_RE.test(trimmed)) return null;
  const line = Number(trimmed);
  if (!Number.isSafeInteger(line) || line < 1) return null;
  return line;
}

/** Clamp a 1-based line into `[1, lastLine]`. An empty document is one line. */
export function clampLine(line: number, lastLine: number): number {
  const last = Number.isFinite(lastLine) && lastLine >= 1 ? Math.floor(lastLine) : 1;
  if (!Number.isFinite(line)) return 1;
  const whole = Math.floor(line);
  if (whole < 1) return 1;
  if (whole > last) return last;
  return whole;
}
