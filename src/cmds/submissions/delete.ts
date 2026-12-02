import type { Argv } from 'yargs';
import type { Args, Command } from '../../command.ts';
import { withExamples } from '../../command.ts';
import * as log from '../../log.ts';
import * as prompt from '../../prompt.ts';
import * as submissions from '../../submissions.ts';
import * as v1 from '../../v1.ts';

const builder = (yargs: Argv) =>
  v1
    .options(yargs)
    .positional('form', {
      type: 'string',
      demandOption: true,
      describe: "The form's id, form_…, or its hashid",
    })
    .positional('submission', {
      type: 'string',
      describe:
        "The submission's id, sub_…. Leave it out in a terminal to pick from the newest",
    })
    .option('yes', {
      alias: 'y',
      type: 'boolean',
      describe: 'Delete without asking first',
    });

type DeleteArgs = Args<typeof builder>;

/**
 * Asks which submission to delete, for when no id was given. Resolves
 * with undefined when there's nothing to pick: the submissions couldn't
 * be listed, which has been reported by then, or there are none.
 */
const pick = async (args: DeleteArgs): Promise<string | undefined> => {
  if (args.json || !prompt.interactive()) {
    throw new v1.UsageError(
      'Say which submission to delete: formspree submissions delete <form> <submission>',
      {
        code: 'MISSING_ARGUMENT',
        next: [
          {
            step: 'list_submissions',
            detail:
              'List the submissions to find the one to delete, by its id.',
            command: `formspree submissions list ${args.form} --json`,
          },
        ],
      },
    );
  }

  const listed = await submissions.page(args, args.form, {
    limit: submissions.PAGE_SIZE,
    content: true,
  });
  if (!listed) return undefined;

  if (!listed.data.submissions.length) {
    log.meta('No submissions to delete');
    return undefined;
  }

  return prompt.session((p) =>
    submissions.pick(p, 'Submission to delete', listed.data.submissions),
  );
};

const handler = v1.run(async (args: DeleteArgs) => {
  const id = args.submission ?? (await pick(args));
  if (!id) return;

  if (!args.yes) {
    if (!prompt.interactive()) {
      throw new v1.UsageError(
        'Pass --yes to delete a submission when nobody can confirm it',
        {
          code: 'CONFIRMATION_REQUIRED',
          next: [
            {
              step: 'confirm',
              detail:
                'Run the command again with --yes. The submission is deleted for good.',
            },
          ],
        },
      );
    }
    const agreed = await prompt.session((p) =>
      p.confirm({ message: `Delete submission ${id}?`, initialValue: false }),
    );
    if (!agreed) {
      log.meta('Nothing deleted');
      return;
    }
  }

  const response = await v1.call(args, {
    method: 'delete',
    path: `/api/v1/forms/${v1.segment(args.form)}/submissions/${v1.segment(id)}`,
  });
  if (!response) return;

  if (args.json) {
    console.log(JSON.stringify({ deleted: id }, null, 2));
  } else {
    log.success(`Submission deleted: ${id}`);
  }
});

export const command: Command<typeof builder> = {
  command: 'delete <form> [submission]',
  describe: 'Deletes a submission',
  builder: withExamples(builder, [
    [
      '$0 submissions delete form_2pn3z4prqzza1',
      'Lists the newest submissions to pick from, then asks',
    ],
    [
      '$0 submissions delete form_2pn3z4prqzza1 sub_2pbfeqrs7zzbx --yes',
      'Deletes the submission without asking',
    ],
  ]),
  handler,
};
