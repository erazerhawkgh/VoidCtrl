/**
 * Single on/off switch for VoidCtrl DMX.
 *
 * DMX is on by default. Turn it off with the `--no-dmx` flag or
 * `VOIDCTRL_DMX=off`.
 *
 * When the switch is off the server hides the DMX button, blocks the `/dmx`
 * page and its files, blocks `/api/dmx/*`, and does not start the DMX engine.
 *
 * A license check goes in this function later. Nothing else needs to change.
 */
export function dmxFeatureEnabled(
  argv: string[] = process.argv,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (argv.includes("--no-dmx")) return false;
  return (env.VOIDCTRL_DMX ?? "").trim().toLowerCase() !== "off";
}
