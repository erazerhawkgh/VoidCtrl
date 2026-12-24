export function dmxFeatureEnabled(
  argv: string[] = process.argv,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (argv.includes("--no-dmx")) return false;
  return (env.VOIDCTRL_DMX ?? "").trim().toLowerCase() !== "off";
}
