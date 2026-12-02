import chalk from 'chalk';
import type { Argv } from 'yargs';
import type { Args, Command } from '../../command.ts';
import { withExamples } from '../../command.ts';
import * as log from '../../log.ts';
import * as spinner from '../../spinner.ts';
import type { ExportResponse, SubmissionExport } from '../../types.ts';
import * as v1 from '../../v1.ts';

/** How often to ask whether the file is made, and for how long. */
export const POLL_INTERVAL = 2000;
export const POLL_ATTEMPTS = 150;

const builder = (yargs: Argv) =>
  v1
    .idempotencyOption(v1.options(yargs))
    .positional('form', {
      type: 'string',
      describe: "The form's id, form_…, or its hashid. Not needed with --id",
    })
    .option('format', {
      choices: ['json', 'csv'] as const,
      default: 'json' as const,
      describe: 'The file to make',
    })
    .option('id', {
      type: 'string',
      describe: 'Check on an export that was started before, by its id',
    })
    .option('wait', {
      type: 'boolean',
      default: true,
      describe:
        'Wait until the file is made. --no-wait prints the export as it starts',
    });

type ExportArgs = Args<typeof builder>;

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const exportPath = (id: string): string => `/api/v1/exports/${v1.segment(id)}`;

/** The command that checks on an export. */
const checkCommand = (id: string): string =>
  `formspree submissions export --id ${id}`;

/**
 * Asks after the export until it's no longer pending, or until it has
 * been asked about POLL_ATTEMPTS times. Resolves with null when a request
 * fails, which has been reported by then.
 */
const finish = async (
  args: ExportArgs,
  started: SubmissionExport,
): Promise<SubmissionExport | null> => {
  const waiting = spinner.start('Exporting the submissions');
  let current = started;

  for (let i = 0; i < POLL_ATTEMPTS && current.status === 'pending'; i++) {
    await sleep(POLL_INTERVAL);
    const response = await v1.call<ExportResponse>(
      args,
      { method: 'get', path: exportPath(current.id) },
      { settled: (answered) => answered || waiting.clear() },
    );
    if (!response) return null;
    current = response.data.export;
  }

  waiting.clear();
  return current;
};

const report = (args: ExportArgs, done: SubmissionExport): void => {
  if (done.status === 'error') process.exitCode = 1;
  if (args.json) {
    console.log(JSON.stringify({ export: done }, null, 2));
    return;
  }

  const again = checkCommand(done.id);
  if (done.status === 'completed' && done.url) {
    log.success('Export ready');
    console.log(`  ${chalk.cyan(done.url)}`);
    log.meta(`The link works for an hour. For a new one: ${again}`);
  } else if (done.status === 'error') {
    log.error('The export failed');
  } else {
    log.meta(`The export is still being made. Check on it: ${again}`);
  }
};

/** Starts an export of the form's submissions, or checks on one. */
const begin = (args: ExportArgs) => {
  if (args.id) {
    return v1.call<ExportResponse>(args, {
      method: 'get',
      path: exportPath(args.id),
    });
  }
  if (!args.form) {
    throw new v1.UsageError(
      'Say which form to export: formspree submissions export <form>',
      {
        code: 'MISSING_ARGUMENT',
        next: [
          {
            step: 'list_forms',
            detail: 'List the forms to find the one to export, by its id.',
            command: 'formspree forms list --json',
          },
        ],
      },
    );
  }
  return v1.call<ExportResponse>(args, {
    method: 'post',
    path: '/api/v1/exports',
    data: { form_id: args.form, format: args.format },
    headers: v1.idempotencyHeaders(args),
  });
};

const handler = v1.run(async (args: ExportArgs) => {
  const response = await begin(args);
  if (!response) return;

  const started = response.data.export;
  const done =
    args.wait && started.status === 'pending'
      ? await finish(args, started)
      : started;
  if (!done) return;

  report(args, done);
});

export const command: Command<typeof builder> = {
  command: 'export [form]',
  describe: "Makes a file of a form's submissions and prints its link",
  builder: withExamples(builder, [
    [
      '$0 submissions export form_2pn3z4prqzza1 --format csv',
      'Waits for a CSV file, then prints its link',
    ],
    [
      '$0 submissions export form_2pn3z4prqzza1 --no-wait --json',
      'Starts the export and prints its id',
    ],
    [
      '$0 submissions export --id <export-id>',
      'Checks on an export, or gets a new link to its file',
    ],
  ]),
  handler,
};
