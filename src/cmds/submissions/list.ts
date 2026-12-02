import type { Argv } from 'yargs';
import type { Args, Command } from '../../command.ts';
import { withExamples } from '../../command.ts';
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
    .option('limit', {
      type: 'number',
      default: submissions.PAGE_SIZE,
      describe: `How many submissions a page holds, up to ${submissions.MAX_PAGE_SIZE}`,
    })
    .option('cursor', {
      type: 'string',
      describe: 'Start after this page: the next_cursor of the page before',
    })
    .option('all', {
      type: 'boolean',
      describe: 'Every submission, one page after another, without asking',
    })
    .option('content', {
      type: 'boolean',
      default: true,
      describe: "Each submission's fields. --no-content lists ids and times",
    });

const handler = v1.run(async (args: Args<typeof builder>) => {
  submissions.checkLimit(args.limit);
  await submissions.list(args, args.form, {
    limit: args.limit,
    cursor: args.cursor,
    content: args.content,
    all: args.all,
  });
});

export const command: Command<typeof builder> = {
  command: 'list <form>',
  describe: "Lists a form's submissions, newest first",
  builder: withExamples(builder, [
    [
      '$0 submissions list form_2pn3z4prqzza1',
      'Shows the newest submissions, then asks before the next page',
    ],
    [
      '$0 submissions list form_2pn3z4prqzza1 --all --json',
      'Every submission, as JSON',
    ],
    [
      '$0 submissions list form_2pn3z4prqzza1 --cursor sub_2pbfeqrs7zzbx',
      'The page after an earlier one',
    ],
  ]),
  handler,
};
