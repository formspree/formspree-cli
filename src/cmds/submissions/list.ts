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
      describe:
        'Start after this page: the next_cursor of the page before. It keeps the dates of its first page',
    })
    .option('after', {
      type: 'string',
      describe:
        'Only submissions from this time on, like 2026-12-01 or 2026-12-01T09:00. Your time zone, unless it ends in Z or an offset',
    })
    .option('before', {
      type: 'string',
      describe: 'Only submissions before this time, not at it',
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

const handler = v1.run(async (args: Args<typeof builder>, formspree) => {
  submissions.checkLimit(args.limit);
  if (args.cursor && (args.after ?? args.before) !== undefined) {
    throw new v1.UsageError(
      '--cursor keeps the dates of its first page. Leave out --after and --before, or start again without --cursor',
      { code: 'INVALID_INPUT' },
    );
  }
  const time = (flag: string, text: string | undefined) =>
    text === undefined ? undefined : submissions.parseTime(flag, text);
  const after = time('--after', args.after);
  const before = time('--before', args.before);
  await submissions.list(args, formspree, args.form, {
    limit: args.limit,
    cursor: args.cursor,
    after,
    before,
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
      '$0 submissions list form_2pn3z4prqzza1 --cursor 3HQgJcTp1RX.5',
      'The page after an earlier one',
    ],
    [
      '$0 submissions list form_2pn3z4prqzza1 --after 2026-12-01 --before 2026-12-08',
      'The submissions of one week',
    ],
  ]),
  handler,
};
