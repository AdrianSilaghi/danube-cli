import chalk from 'chalk';

/** The only source a cache or database snapshot clone accepts: the API refuses `velero_backup` for both. */
export const CLONE_SOURCE_TYPE = 'volume_snapshot';

/** Exits with a message unless `--source-type` is the one source a cache or database clone can use. */
export function requireVolumeSnapshotSource(sourceType: string): void {
  if (sourceType === CLONE_SOURCE_TYPE) return;
  console.error(chalk.red(
    sourceType === 'velero_backup'
      ? 'Cloning from the second copy (velero_backup) is not available for caches and databases. Use volume_snapshot.'
      : `--source-type must be ${CLONE_SOURCE_TYPE}.`,
  ));
  process.exit(1);
}
