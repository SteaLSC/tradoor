/** Checking a timeframe of the reader's own as it is typed: loaded with the timeframe menu. */
import { UNIT_MAX } from './timeframes';

export const UNITS: readonly { unit: string; name: string }[] = [
  { unit: 'm', name: 'minutes' },
  { unit: 'h', name: 'hours' },
  { unit: 'd', name: 'days' },
  { unit: 'w', name: 'weeks' },
  { unit: 'M', name: 'months' },
];

/**
 * Why `count` of `unit` cannot be a timeframe, or null if it can. The same
 * rules as the engine's `ChartTimeframe::parse`: one spelling each, and only
 * lengths the stored history folds into.
 */
export function timeframeError(count: number, unit: string): string | null {
  const max = UNIT_MAX[unit];
  const name = UNITS.find((u) => u.unit === unit)?.name;
  if (!max || !name) return 'Pick a unit';
  if (!Number.isInteger(count) || count < 1) return 'A whole number, 1 or more';
  if (count > max) return `Up to ${max} ${name}`;
  if (unit === 'm' && count % 60 === 0) return `${count / 60}h: whole hours go in hours`;
  return null;
}
