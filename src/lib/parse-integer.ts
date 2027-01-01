import { UsageError } from './errors.js';

/** A positive whole number from a flag. `parseInt` would read "10GB" as 10. */
export function positiveInteger(flag: string, value: string): number {
  if (!/^[1-9]\d*$/.test(value.trim())) {
    throw new UsageError(`${flag} must be a positive whole number (got "${value}").`);
  }

  return Number(value);
}
