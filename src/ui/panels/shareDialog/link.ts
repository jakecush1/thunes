/** Pure helper for the share dialog: link length text. */

/** "1,234 characters" with a note for links some apps may cut short. */
export function describeLinkLength(length: number): { text: string; long: boolean } {
  const text = `${length.toLocaleString('en-US')} characters`;
  const long = length > 2000;
  return { text: long ? `${text} · long links can be cut short by some apps` : text, long };
}
