import type { Argv } from 'yargs';
import type { Args, Command } from '../../command.ts';
import { withExamples } from '../../command.ts';
import * as projects from '../../projects.ts';
import * as v1 from '../../v1.ts';

const builder = (yargs: Argv) =>
  v1.options(yargs).positional('project', {
    type: 'string',
    demandOption: true,
    describe: "The project's id",
  });

const handler = v1.run(async (args: Args<typeof builder>, formspree) => {
  const found = await formspree.getProject(args.project);

  v1.print(args, found, ({ project }) => {
    console.log('');
    console.log(`  ${projects.line(project)}`);
    console.log('');
    projects.show(project);
  });
});

export const command: Command<typeof builder> = {
  command: 'get <project>',
  describe: 'Shows a project',
  builder: withExamples(builder, [
    ['$0 projects get proj_2pn3r0jq7zz0t', 'Shows the project'],
  ]),
  handler,
};
