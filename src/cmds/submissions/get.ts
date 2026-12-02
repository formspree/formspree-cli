import type { Argv } from 'yargs';
import type { Args, Command } from '../../command.ts';
import { withExamples } from '../../command.ts';
import * as submissions from '../../submissions.ts';
import type { SubmissionResponse } from '../../types.ts';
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
      demandOption: true,
      describe: "The submission's id, sub_…",
    });

const handler = v1.run(async (args: Args<typeof builder>) => {
  const response = await v1.call<SubmissionResponse>(args, {
    method: 'get',
    path: `/api/v1/forms/${v1.segment(args.form)}/submissions/${v1.segment(
      args.submission,
    )}`,
  });
  if (!response) return;

  v1.print(args, response, ({ submission }) => {
    console.log('');
    submissions.show(submission);
  });
});

export const command: Command<typeof builder> = {
  command: 'get <form> <submission>',
  describe: 'Shows one submission with its fields',
  builder: withExamples(builder, [
    [
      '$0 submissions get form_2pn3z4prqzza1 sub_2pbfeqrs7zzbx',
      'Shows the submission',
    ],
  ]),
  handler,
};
