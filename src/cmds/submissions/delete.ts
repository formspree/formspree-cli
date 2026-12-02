import type { Argv } from 'yargs';
import type { Args, Command } from '../../command.ts';
import { withExamples } from '../../command.ts';
import * as forms from '../../forms.ts';
import * as log from '../../log.ts';
import * as prompt from '../../prompt.ts';
import * as submissions from '../../submissions.ts';
import type { FormsResponse } from '../../types.ts';
import * as v1 from '../../v1.ts';

const builder = (yargs: Argv) =>
  v1
    .options(yargs)
    .positional('submission', {
      type: 'string',
      describe:
        "The submission's id, sub_…. Leave it out in a terminal to pick from a form's newest",
    })
    .option('form', {
      type: 'string',
      describe:
        "Pick from this form's submissions, by its id or hashid, without asking which form",
    })
    .option('yes', {
      alias: 'y',
      type: 'boolean',
      describe: 'Delete without asking first',
    });

type DeleteArgs = Args<typeof builder>;

/**
 * Asks which form to pick a submission from, for when --form wasn't
 * given. Resolves with undefined when there's nothing to pick: the forms
 * couldn't be listed, which has been reported by then, or there are none.
 */
const pickForm = async (args: DeleteArgs): Promise<string | undefined> => {
  const listed = await v1.call<FormsResponse>(args, {
    method: 'get',
    path: '/api/v1/forms',
  });
  if (!listed) return undefined;

  if (!listed.data.forms.length) {
    log.meta('No forms, so no submissions to delete');
    return undefined;
  }

  const form = await prompt.session((p) =>
    forms.pick(p, 'Form the submission came to', listed.data.forms),
  );
  return form.id;
};

/**
 * Asks which submission to delete, for when no id was given: first the
 * form, unless --form names it, then one of its newest submissions.
 * Resolves with undefined when there's nothing to pick.
 */
const pick = async (args: DeleteArgs): Promise<string | undefined> => {
  if (args.json || !prompt.interactive()) {
    throw new v1.UsageError(
      'Say which submission to delete: formspree submissions delete <submission>',
      {
        code: 'MISSING_ARGUMENT',
        next: [
          {
            step: 'list_submissions',
            detail:
              "List a form's submissions to find the one to delete, by its id.",
            command: 'formspree submissions list <form> --json',
          },
        ],
      },
    );
  }

  const form = args.form ?? (await pickForm(args));
  if (!form) return undefined;

  const listed = await submissions.page(args, form, {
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
    path: `/api/v1/submissions/${v1.segment(id)}`,
  });
  if (!response) return;

  if (args.json) {
    console.log(JSON.stringify({ deleted: id }, null, 2));
  } else {
    log.success(`Submission deleted: ${id}`);
  }
});

export const command: Command<typeof builder> = {
  command: 'delete [submission]',
  describe: 'Deletes a submission',
  builder: withExamples(builder, [
    [
      '$0 submissions delete',
      'Asks which form, then lists its newest submissions to pick from',
    ],
    [
      '$0 submissions delete --form form_2pn3z4prqzza1',
      "Lists that form's newest submissions to pick from",
    ],
    [
      '$0 submissions delete sub_2pbfeqrs7zzbx --yes',
      'Deletes the submission without asking',
    ],
  ]),
  handler,
};
