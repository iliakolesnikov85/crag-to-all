const STEP_MULTIPLIERS = [1, 2, 5, 10];

/**
 * Evenly spaced whole-number axis ticks from 0 up to at least maxValue, with
 * about `target` steps of 1, 2 or 5 times a power of ten. The last tick is the
 * axis top, so the largest value never runs past it.
 */
export function integerTicks(maxValue: number, target = 5): number[] {
  if (maxValue <= 0) return [0];
  const roughStep = maxValue / target;
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const niceStep =
    STEP_MULTIPLIERS.map((m) => m * magnitude).find((s) => s >= roughStep) ?? 10 * magnitude;
  const step = Math.max(1, niceStep);
  const top = Math.ceil(maxValue / step) * step;
  return Array.from({ length: top / step + 1 }, (_, i) => i * step);
}
