import { Command } from 'commander';
import { loginCommand } from './commands/login.js';
import { upgradeCommand, configCommand } from './commands/upgrade.js';
import { logoutCommand } from './commands/logout.js';
import { whoamiCommand } from './commands/whoami.js';
import { linkCommand } from './commands/link.js';
import { deployCommand } from './commands/deploy.js';
import { deploymentsCommand } from './commands/deployments.js';
import { domainsCommand } from './commands/domains.js';
import { authCommand } from './commands/auth.js';
import { storageCommand } from './commands/storage/index.js';
import { vpsCommand } from './commands/vps/index.js';
import { cacheCommand } from './commands/cache/index.js';
import { databaseCommand } from './commands/database/index.js';
import { queueCommand } from './commands/queue/index.js';
import { appsCommand } from './commands/apps/index.js';
import { metricAlertsCommand } from './commands/metric-alerts/index.js';
import { parameterGroupsCommand } from './commands/parameter-groups.js';
import { uptimeCommand } from './commands/uptime/index.js';
import { projectCommand } from './commands/project.js';
import { firewallsCommand } from './commands/firewalls.js';
import { sshKeysCommand } from './commands/ssh-keys.js';
import { kubernetesCommand } from './commands/kubernetes.js';
import { volumesCommand } from './commands/volumes.js';
import { networksCommand } from './commands/networks.js';
import { lsCommand as serverlessLsCommand } from './commands/serverless/ls.js';
import { createCommand as serverlessCreateCommand } from './commands/serverless/create.js';
import { deployCommand as serverlessDeployCommand } from './commands/serverless/deploy.js';
import { redeployCommand as serverlessRedeployCommand } from './commands/serverless/redeploy.js';
import { showCommand as serverlessShowCommand } from './commands/serverless/show.js';
import { updateCommand as serverlessUpdateCommand } from './commands/serverless/update.js';
import { rmCommand as serverlessRmCommand } from './commands/serverless/rm.js';
import { deploymentsCommand as serverlessDeploymentsCommand } from './commands/serverless/deployments.js';
import { usageCommand as serverlessUsageCommand } from './commands/serverless/usage.js';
import {
  logsCommand as rapidsLogsCommand,
  revisionsCommand as rapidsRevisionsCommand,
  eventsCommand as rapidsEventsCommand,
} from './commands/serverless/diagnostics.js';
import { diagnoseCommand } from './commands/serverless/diagnose.js';
import { metricsCommand as serverlessMetricsCommand } from './commands/serverless/metrics.js';
import { applyCommand as serverlessApplyCommand } from './commands/serverless/apply.js';
import { probeCommand } from './commands/serverless/probe.js';
import { preflightCommand } from './commands/serverless/preflight.js';
import { runCommand } from './commands/serverless/run.js';
import {
  lsCommand as runsLsCommand,
  showCommand as runsShowCommand,
  logsCommand as runsLogsCommand,
  cancelCommand as runsCancelCommand,
} from './commands/serverless/runs.js';
import {
  lsCommand as schedulesLsCommand,
  showCommand as schedulesShowCommand,
  createCommand as schedulesCreateCommand,
  rmCommand as schedulesRmCommand,
  pauseCommand as schedulesPauseCommand,
  resumeCommand as schedulesResumeCommand,
} from './commands/serverless/schedules.js';
import { operationsCommand } from './commands/operations.js';
import { registryCommand } from './commands/registry/index.js';
import { getCurrentVersion } from './lib/version.js';
import { setJsonMode } from './lib/json-mode.js';
import { setProjectOverride, resolveProjectFlag } from './lib/project-context.js';
import { formatUnknownCommand, wantsJsonOutput } from './lib/command-resolution.js';

/**
 * Build the command tree.
 *
 * Separate from the entry point so the tree can be inspected without running
 * the CLI — the unknown-command tests assert against the REAL commands rather
 * than a hand-written copy that would drift the first time one is added.
 */
export function buildProgram(): Command {
  const program = new Command()
    .name('danube')
    .description('DanubeData CLI')
    .version(getCurrentVersion())
    .option('--json', 'Output results as JSON (for scripting and LLM tool use)')
    // Project context is a REQUEST concern, so it is declared once here and
    // inherited by every subcommand — rather than re-implemented per command,
    // which is how a flag came to be honoured by one and ignored by the next.
    .option('--project <id>', 'Run against this project (team) id, for this invocation only')
    .option('--team <id>', 'Alias for --project (compatibility)')
    .showHelpAfterError()
    .showSuggestionAfterError();

  // A net for anything the pre-parse walk in the entry point deliberately
  // declined to judge. It reports through the same formatter so an agent sees
  // one shape whichever path produced the error.
  program.on('command:*', (operands: string[]) => {
    const { lines, exitCode, stream } = formatUnknownCommand(
      { token: operands[0] ?? '', parentPath: [], known: program.commands.map((c) => c.name()).sort() },
      wantsJsonOutput(process.argv.slice(2)),
    );
    const write = stream === 'stdout' ? console.log : console.error;
    for (const line of lines) write(line);
    process.exit(exitCode);
  });

  // Set JSON mode and project context before any command runs.
  program.hook('preAction', (thisCommand) => {
    const opts = thisCommand.optsWithGlobals();
    if (opts.json) {
      setJsonMode(true);
    }
    // A global flag scopes THIS invocation and never mutates saved config;
    // persisting it would leak the selection into the next process.
    setProjectOverride(resolveProjectFlag(opts));
  });

  program.addCommand(loginCommand);
  program.addCommand(authCommand);
  program.addCommand(logoutCommand);
  program.addCommand(whoamiCommand);
  program.addCommand(storageCommand);
  program.addCommand(vpsCommand);
  program.addCommand(cacheCommand);
  program.addCommand(databaseCommand);
  program.addCommand(queueCommand);
  program.addCommand(appsCommand);
  program.addCommand(metricAlertsCommand);
  program.addCommand(parameterGroupsCommand);
  program.addCommand(uptimeCommand);
  program.addCommand(firewallsCommand);
  program.addCommand(sshKeysCommand);
  program.addCommand(kubernetesCommand);
  program.addCommand(volumesCommand);
  program.addCommand(networksCommand);
  program.addCommand(projectCommand);
  program.addCommand(upgradeCommand);
  program.addCommand(configCommand);

  const pagesCommand = new Command('pages')
    .description('Manage static sites');
  pagesCommand.addCommand(linkCommand);
  pagesCommand.addCommand(deployCommand);
  pagesCommand.addCommand(deploymentsCommand);
  pagesCommand.addCommand(domainsCommand);
  program.addCommand(pagesCommand);

  const serverlessCommand = new Command('rapids')
    .description('Manage rapids containers');
  serverlessCommand.addCommand(serverlessLsCommand);
  serverlessCommand.addCommand(serverlessCreateCommand);
  serverlessCommand.addCommand(serverlessDeployCommand);
  serverlessCommand.addCommand(serverlessRedeployCommand);
  serverlessCommand.addCommand(serverlessShowCommand);
  serverlessCommand.addCommand(serverlessUpdateCommand);
  serverlessCommand.addCommand(serverlessRmCommand);
  serverlessCommand.addCommand(serverlessDeploymentsCommand);
  serverlessCommand.addCommand(serverlessUsageCommand);
  serverlessCommand.addCommand(rapidsLogsCommand);
  serverlessCommand.addCommand(rapidsRevisionsCommand);
  serverlessCommand.addCommand(rapidsEventsCommand);
  serverlessCommand.addCommand(diagnoseCommand);
  serverlessCommand.addCommand(serverlessMetricsCommand);
  serverlessCommand.addCommand(serverlessApplyCommand);
  serverlessCommand.addCommand(probeCommand);
  serverlessCommand.addCommand(preflightCommand);
  serverlessCommand.addCommand(runCommand);

  const runsCommand = new Command('runs')
    .description("Manage one-off runs of a rapids container's image (Kubernetes Jobs)");
  runsCommand.addCommand(runsLsCommand);
  runsCommand.addCommand(runsShowCommand);
  runsCommand.addCommand(runsLogsCommand);
  runsCommand.addCommand(runsCancelCommand);

  const schedulesCommand = new Command('schedules')
    .description('Manage recurring runs of a rapids container\'s image');
  schedulesCommand.addCommand(schedulesLsCommand);
  schedulesCommand.addCommand(schedulesShowCommand);
  schedulesCommand.addCommand(schedulesCreateCommand);
  schedulesCommand.addCommand(schedulesRmCommand);
  schedulesCommand.addCommand(schedulesPauseCommand);
  schedulesCommand.addCommand(schedulesResumeCommand);
  serverlessCommand.addCommand(runsCommand);
  serverlessCommand.addCommand(schedulesCommand);

  program.addCommand(serverlessCommand);
  program.addCommand(registryCommand);
  program.addCommand(operationsCommand);

  return program;
}
