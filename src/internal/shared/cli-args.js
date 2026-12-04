/**
 * Parse CLI arguments for pairing code mode.
 * Pure function — no side effects, fully testable.
 */
export function parseCliArgs(argv) {
  const args = argv.slice(2);
  const usePairingCode = args.includes('--code');

  return Object.freeze({ usePairingCode });
}