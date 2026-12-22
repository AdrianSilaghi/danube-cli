import { writeFile } from 'node:fs/promises';
import { Command } from 'commander';
import { ApiClient } from '../../lib/api-client.js';
import { ApiError } from '../../lib/errors.js';
import { requireOutputPath } from '../../lib/output-path.js';
import { resolveResource } from '../../lib/resolve.js';
import { isJsonMode, jsonOutput } from '../../lib/json-mode.js';
import type { DatabaseInstance } from '../../types/api.js';

interface CaCertificate {
  ca_certificate: string;
  expires_at: string;
  fingerprint_sha256: string;
}

export const caCertificateCommand = new Command('ca-certificate')
  .description('Download the public CA certificate for a PostgreSQL database')
  .argument('<name-or-id>', 'Exact database instance name or ID')
  .option('--output <path>', 'Save PEM to a new file (refuses to overwrite an existing file)')
  .action(async (nameOrId: string, opts: { output?: string }) => {
    requireOutputPath(opts.output);
    const api = await ApiClient.create();
    // A trust anchor: the beginning of an ID could be another database's certificate.
    const instance = await resolveResource<DatabaseInstance>(api, '/api/v1/database', 'database', nameOrId, { exact: true });
    let res: { success: true; data: CaCertificate };
    try {
      res = await api.get(`/api/v1/database/${instance.id}/ca-certificate`);
    } catch (error) {
      if (!(error instanceof ApiError) || error.statusCode !== 404) throw error;
      // The database exists (it was just resolved): the API answers 404 for one that has no CA to download.
      throw new ApiError(404, 'A CA certificate can be downloaded only for operator-managed PostgreSQL databases.');
    }

    if (opts.output) {
      await writeFile(opts.output, res.data.ca_certificate, { flag: 'wx', mode: 0o600 });
    }

    if (isJsonMode()) {
      jsonOutput(res.data);
    } else if (opts.output) {
      console.log(`CA certificate saved to ${opts.output}`);
    } else {
      process.stdout.write(res.data.ca_certificate);
    }
  });
