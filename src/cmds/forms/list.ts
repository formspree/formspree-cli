import chalk from 'chalk';
import type { Argv } from 'yargs';
import type { Args, Command } from '../../command.ts';
import { withExamples } from '../../command.ts';
import * as forms from '../../forms.ts';
import * as log from '../../log.ts';
import type { FormsResponse } from '../../types.ts';
import * as v1 from '../../v1.ts';

const builder = (yargs: Argv) =>
  v1.options(yargs).option('project', {
    type: 'string',
    describe: "Only this project's forms, by its id",
  });

const handler = v1.run(async (args: Args<typeof builder>) => {
  const response = await v1.call<FormsResponse>(args, {
    method: 'get',
    path: '/api/v1/forms',
    params: args.project ? { project_id: args.project } : undefined,
  });
  if (!response) return;

  v1.print(args, response, (data) => {
    if (!data.forms.length) {
      log.meta('No forms yet');
      return;
    }

    const table = v1.columns(
      ['Name', 'ID', 'Form POST URL', 'Project'],
      data.forms.map((form) => [
        forms.title(form),
        form.id,
        chalk.cyan(form.url),
        form.project_id ?? '-',
      ]),
    );

    console.log('');
    for (const line of table) console.log(`  ${line}`);
    console.log('');
  });
});

export const command: Command<typeof builder> = {
  command: 'list',
  describe: 'Lists your forms',
  builder: withExamples(builder, [
    ['$0 forms list', 'Lists every form the login or key can see'],
    [
      '$0 forms list --project proj_2pn3r0jq7zz0t --json',
      "One project's forms, as JSON",
    ],
  ]),
  handler,
};
