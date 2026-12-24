export function readIntegerConfig(name: string, fallback: number, minimum: number, maximum: number): number {
  const configured = Number(process.env[name]);
  return Number.isInteger(configured) && configured >= minimum && configured <= maximum
    ? configured
    : fallback;
}
