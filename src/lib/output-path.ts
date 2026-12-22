import { UsageError } from './errors.js';

/** `--output ""` is an unset shell variable; going on without saving the file would hide that. */
export function requireOutputPath(path: string | undefined): void {
  if (path === '') throw new UsageError('--output needs a file path.');
}
