import { Command } from 'commander';
import { lsCommand, createCommand, getCommand, updateCommand, rmCommand } from './instances.js';
import { startCommand, stopCommand, credentialsCommand, metricsCommand, dnsCommand } from './actions.js';
import { replicasCommand } from './replicas.js';
import { createDiagnoseCommand, createLogsCommand, createEventsCommand } from '../../lib/diagnostics/commands.js';
import { snapshotsCommand } from './snapshots.js';
import { caCertificateCommand } from './ca-certificate.js';
import { tlsCommand } from './tls.js';
import { createDeleteProtectionCommand } from '../../lib/delete-protection.js';
import { createRestoreCommand } from '../../lib/delete-recovery.js';


const diagnosticsTarget = { noun: 'database instance', kind: 'database', listPath: '/api/v1/database', resourcePath: (id: string) => `/api/v1/database/${id}` };
export const databaseCommand = new Command('database')
  .alias('db')
  .description('Manage database instances (MySQL / PostgreSQL / MariaDB)')
  .addCommand(lsCommand)
  .addCommand(createCommand)
  .addCommand(getCommand)
  .addCommand(updateCommand)
  .addCommand(rmCommand)
  .addCommand(createRestoreCommand({ noun: 'database', kind: 'database', listPath: '/api/v1/database' }))
  .addCommand(createDeleteProtectionCommand({
    noun: 'Database instance',
    kind: 'database',
    listPath: '/api/v1/database',
    description: 'Turn delete protection on or off (blocks delete and restore)',
  }))
  .addCommand(startCommand)
  .addCommand(stopCommand)
  .addCommand(credentialsCommand)
  .addCommand(caCertificateCommand)
  .addCommand(tlsCommand)
  .addCommand(metricsCommand)
  .addCommand(dnsCommand)
  .addCommand(replicasCommand)
  .addCommand(snapshotsCommand)
  .addCommand(createDiagnoseCommand(diagnosticsTarget))
  .addCommand(createLogsCommand(diagnosticsTarget))
  .addCommand(createEventsCommand(diagnosticsTarget));
