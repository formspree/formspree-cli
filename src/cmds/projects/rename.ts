import type { Argv } from 'yargs';
import type { Args, Command } from '../../command.ts';
import { withExamples } from '../../command.ts';
import * as log from '../../log.ts';
import * as projects from '../../projects.ts';
import * as v1 from '../../v1.ts';

const builder = (yargs: Argv) =>
  v1
    .options(yargs)
    .positional('project', {
      type: 'string',
      demandOption: true,
      describe: "The project's id",
    })
    .positional('name', {
      type: 'string',
      demandOption: true,
      describe: 'Its new name',
    });

const handler = v1.run(async (args: Args<typeof builder>, formspree) => {
  const renamed = await formspree.updateProject(args.project, {
    name: args.name,
  });

  v1.print(args, renamed, ({ project }) => {
    log.success(`Project renamed: ${projects.line(project)}`);
  });
});

export const command: Command<typeof builder> = {
  command: 'rename <project> <name>',
  describe: 'Renames a project',
  builder: withExamples(builder, [
    [
      '$0 projects rename proj_2pn3r0jq7zz0t "Docs site"',
      'Renames the project',
    ],
  ]),
  handler,
};
