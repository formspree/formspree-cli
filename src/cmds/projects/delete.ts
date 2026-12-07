import type { Argv } from 'yargs';
import type { Args, Command } from '../../command.ts';
import { withExamples } from '../../command.ts';
import * as forms from '../../forms.ts';
import { optional, Refused } from '../../formspree.ts';
import type { Formspree } from '../../formspree.ts';
import * as log from '../../log.ts';
import * as projects from '../../projects.ts';
import * as prompt from '../../prompt.ts';
import * as spinner from '../../spinner.ts';
import type { FormSummary } from '../../types.ts';
import { sleep } from '../../util.ts';
import * as v1 from '../../v1.ts';

// A deleted form is hidden at once, but the server removes it in the
// background, and until then the project still counts as having forms.
// This is how long the command waits for that: 15 tries, 2 seconds apart.
const ATTEMPTS = 15;
const PAUSE = 2000;

const builder = (yargs: Argv) =>
  v1
    .options(yargs)
    .positional('project', {
      type: 'string',
      describe:
        "The project's id. Leave it out in a terminal to pick from a list",
    })
    .option('forms', {
      type: 'boolean',
      describe:
        "With --yes, delete the project's forms and their submissions too. A project that has forms can't be deleted otherwise",
    })
    .option('yes', {
      alias: 'y',
      type: 'boolean',
      describe: 'Delete without asking first',
    });

type DeleteArgs = Args<typeof builder>;

/** The project to delete, and what to call it when asking and reporting. */
interface Target {
  id: string;
  title: string;
}

const count = (items: readonly unknown[]): string =>
  items.length === 1 ? '1 form' : `${items.length} forms`;

/**
 * Asks which project to delete, for when no id was given. Resolves with
 * undefined when there are none to pick from.
 */
const pick = async (formspree: Formspree): Promise<Target | undefined> => {
  const listed = await formspree.listProjects();

  if (!listed.projects.length) {
    log.meta('No projects to delete');
    return undefined;
  }

  const project = await prompt.session((p) =>
    projects.pick(p, 'Project to delete', listed.projects),
  );
  return { id: project.id, title: projects.line(project) };
};

/**
 * The project with the given id, called by its name when that can be
 * read. When it can't, the id stands in: listing its forms comes next,
 * and says what's wrong with the id if anything is.
 */
const named = async (formspree: Formspree, id: string): Promise<Target> => {
  const found = await optional(formspree.getProject(id));
  return { id, title: found ? projects.line(found.project) : id };
};

/**
 * Asks Formspree to delete the project. Resolves with null once it's
 * deleted, or with the refusal when the project still has forms, or has
 * deleted forms that are still being removed: that one is the caller's
 * to handle. Any other failure rejects.
 */
const send = async (
  formspree: Formspree,
  id: string,
): Promise<Refused | null> => {
  try {
    await formspree.deleteProject(id);
    return null;
  } catch (error) {
    if (error instanceof Refused && error.problem === 'project-not-empty') {
      return error;
    }
    throw error;
  }
};

/**
 * Deletes the project, waiting while forms deleted a moment ago are still
 * being removed. Resolves as `send` does: with the refusal over its forms
 * when the wait runs out, or when the project has forms that aren't
 * deleted.
 */
const remove = async (
  formspree: Formspree,
  id: string,
): Promise<Refused | null> => {
  let waiting: { clear(): void } | undefined;
  // A failure that gets reported is written where the spinner was.
  try {
    for (let attempt = 1; ; attempt += 1) {
      const refusal = await send(formspree, id);
      if (!refusal?.retryable || attempt === ATTEMPTS) return refusal;
      waiting ??= spinner.start('Waiting for the deleted forms to be removed');
      await sleep(PAUSE);
    }
  } finally {
    waiting?.clear();
  }
};

/**
 * Deletes the forms, saying so for each one. Resolves with the ids of
 * those deleted. When one can't be deleted it says how far it got, and
 * rejects with why.
 */
const empty = async (
  args: DeleteArgs,
  formspree: Formspree,
  inside: readonly FormSummary[],
): Promise<string[]> => {
  const deleted: string[] = [];

  for (const form of inside) {
    try {
      await formspree.deleteForm(form.id);
    } catch (error) {
      console.error(
        `  ${deleted.length} of ${count(inside)} deleted. The project was not deleted.`,
      );
      throw error;
    }
    deleted.push(form.id);
    if (!args.json) log.success(`Form deleted: ${forms.line(form)}`);
  }
  return deleted;
};

/**
 * Whether to go ahead: --yes says so, with --forms for a project that has
 * any; otherwise it's asked, naming the forms that would go.
 */
const agreed = async (
  args: DeleteArgs,
  target: Target,
  inside: readonly FormSummary[],
): Promise<boolean> => {
  if (args.yes) {
    if (inside.length && !args.forms) {
      throw new v1.UsageError(
        `Project ${target.title} has ${count(inside)}. Pass --forms to delete them and their submissions too`,
        {
          code: 'CONFIRMATION_REQUIRED',
          next: [
            {
              step: 'confirm_forms',
              detail:
                "Run the command again with --yes --forms. The project's forms and their submissions are deleted for good.",
            },
          ],
        },
      );
    }
    return true;
  }

  if (inside.length) {
    console.error('');
    console.error(`  ${target.title} has ${count(inside)}:`);
    for (const form of inside) console.error(`  - ${forms.line(form)}`);
    console.error('');
  }
  return prompt.session((p) =>
    p.confirm({
      message: inside.length
        ? `Delete project ${target.title}, its ${count(inside)} and their submissions?`
        : `Delete project ${target.title}?`,
      initialValue: false,
    }),
  );
};

const report = (
  args: DeleteArgs,
  target: Target,
  deleted: readonly string[],
): void => {
  if (args.json) {
    console.log(
      JSON.stringify({ deleted: target.id, forms: deleted }, null, 2),
    );
  } else {
    log.success(`Project deleted: ${target.title}`);
  }
};

const handler = v1.run(async (args: DeleteArgs, formspree) => {
  const attended = prompt.interactive();
  if (args.project === undefined && (args.json || !attended)) {
    throw new v1.UsageError(
      'Say which project to delete: formspree projects delete <project>',
      {
        code: 'MISSING_ARGUMENT',
        next: [
          {
            step: 'list_projects',
            detail: 'List the projects to find the one to delete, by its id.',
            command: 'formspree projects list --json',
          },
        ],
      },
    );
  }
  if (!args.yes && !attended) {
    throw new v1.UsageError(
      'Pass --yes to delete a project when nobody can confirm it',
      {
        code: 'CONFIRMATION_REQUIRED',
        next: [
          {
            step: 'confirm',
            detail:
              'Run the command again with --yes. The project is deleted for good.',
          },
        ],
      },
    );
  }

  const target =
    args.project === undefined
      ? await pick(formspree)
      : await named(formspree, args.project);
  if (!target) return;

  const { forms: inside } = await formspree.listForms({ project: target.id });

  if (!(await agreed(args, target, inside))) {
    log.meta('Nothing deleted');
    return;
  }

  let deleted: string[] = [];
  if (inside.length) {
    // The API only deletes an empty project, so its forms go first. But
    // no form goes unless the project can: asking for the delete now gets
    // a login or key that may not delete it refused while the forms are
    // all still there. Anything but the refusal over its forms is the
    // delete itself: the forms went between being listed and now.
    if (!(await send(formspree, target.id))) {
      report(args, target, deleted);
      return;
    }
    deleted = await empty(args, formspree, inside);
  }

  const refusal = await remove(formspree, target.id);
  if (refusal) {
    v1.refused(args, refusal);
    if (!args.json && refusal.retryable) {
      console.error(
        `  Run ${log.variable(
          `formspree projects delete ${target.id}`,
        )} again in a moment.`,
      );
    }
    return;
  }
  report(args, target, deleted);
});

export const command: Command<typeof builder> = {
  command: 'delete [project]',
  describe: 'Deletes a project, and its forms once you agree to that',
  builder: withExamples(builder, [
    ['$0 projects delete', 'Lists the projects to pick from, then asks'],
    [
      '$0 projects delete proj_2pn3r0jq7zz0t --yes',
      'Deletes a project that has no forms, without asking',
    ],
    [
      '$0 projects delete proj_2pn3r0jq7zz0t --yes --forms',
      "Deletes the project's forms and their submissions too",
    ],
  ]),
  handler,
};
