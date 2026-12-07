import type { Argv } from 'yargs';
import type { Args, Command } from '../../command.ts';
import { withExamples } from '../../command.ts';
import * as submissions from '../../submissions.ts';
import * as v1 from '../../v1.ts';

const builder = (yargs: Argv) =>
  v1.options(yargs).positional('submission', {
    type: 'string',
    demandOption: true,
    describe: "The submission's id, sub_…",
  });

const handler = v1.run(async (args: Args<typeof builder>, formspree) => {
  const found = await formspree.getSubmission(args.submission);

  v1.print(args, found, ({ submission }) => {
    console.log('');
    submissions.show(submission);
  });
});

export const command: Command<typeof builder> = {
  command: 'get <submission>',
  describe: 'Shows one submission with its fields',
  builder: withExamples(builder, [
    ['$0 submissions get sub_2pbfeqrs7zzbx', 'Shows the submission'],
  ]),
  handler,
};
