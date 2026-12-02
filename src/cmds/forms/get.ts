import type { Argv } from 'yargs';
import type { Args, Command } from '../../command.ts';
import { withExamples } from '../../command.ts';
import * as forms from '../../forms.ts';
import * as prompt from '../../prompt.ts';
import * as submissions from '../../submissions.ts';
import type { FormResponse } from '../../types.ts';
import * as v1 from '../../v1.ts';

const builder = (yargs: Argv) =>
  v1
    .options(yargs)
    .positional('form', {
      type: 'string',
      demandOption: true,
      describe: "The form's id, form_…, or its hashid",
    })
    .option('submissions', {
      type: 'boolean',
      describe:
        "Show the form's newest submissions too. In a terminal it asks; --no-submissions doesn't",
    });

type GetArgs = Args<typeof builder>;

/** Whether to show the submissions: as the flag says, else as answered. */
const wantsSubmissions = async (args: GetArgs): Promise<boolean> => {
  if (args.submissions !== undefined) return args.submissions;
  if (args.json || !prompt.attended()) return false;
  return prompt.session((p) =>
    p.confirm({
      message: "Show this form's submissions?",
      initialValue: true,
    }),
  );
};

const handler = v1.run(async (args: GetArgs) => {
  const response = await v1.call<FormResponse>(args, {
    method: 'get',
    path: `/api/v1/forms/${v1.segment(args.form)}`,
  });
  if (!response) return;
  const { form } = response.data;
  const page = { limit: submissions.PAGE_SIZE, content: true };

  // One JSON document on stdout: the form, with its first page beside it.
  if (args.json) {
    if (!args.submissions) {
      console.log(JSON.stringify(response.data, null, 2));
      return;
    }
    const listed = await submissions.page(args, form.id, page);
    if (!listed) return;
    console.log(
      JSON.stringify({ ...response.data, submissions: listed.data }, null, 2),
    );
    return;
  }

  console.log('');
  console.log(`  ${forms.line(form)}`);
  console.log('');
  forms.show(form);

  if (await wantsSubmissions(args)) {
    await submissions.list(args, form.id, page);
  }
});

export const command: Command<typeof builder> = {
  command: 'get <form>',
  describe: 'Shows a form with its fields and actions',
  builder: withExamples(builder, [
    [
      '$0 forms get form_2pn3z4prqzza1',
      'Shows the form, then asks whether to show its submissions',
    ],
    [
      '$0 forms get form_2pn3z4prqzza1 --submissions --json',
      'The form and its newest submissions, as JSON',
    ],
  ]),
  handler,
};
