import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { output, plain } from '../helpers/oauth.ts';
import { problem, run } from '../helpers/v1.ts';
import {
  fakeFormspree,
  notFound,
  type FakeFormspree,
} from '../helpers/formspree.ts';
import { Refused } from '../../src/formspree.ts';
import chalk from 'chalk';
import type {
  Account,
  FormDetail,
  NextStep,
  Project,
} from '../../src/types.ts';
import { CTRL_C, setTTY, unsetTTY, answerPrompts } from '../helpers/clack.ts';
import { bannerAt } from '../helpers/banner.ts';
import { command as list } from '../../src/cmds/projects/list.ts';
import { command as get } from '../../src/cmds/projects/get.ts';
import { command as create } from '../../src/cmds/projects/create.ts';
import { command as rename } from '../../src/cmds/projects/rename.ts';
import { command as del } from '../../src/cmds/projects/delete.ts';
import * as browser from '../../src/browser.ts';
import { sleep } from '../../src/util.ts';

vi.mock('@clack/prompts', () => import('../helpers/clack.ts'));
vi.mock('../../src/browser.ts', () => ({
  available: vi.fn(() => false),
  open: vi.fn(),
}));
vi.mock('../../src/util.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/util.ts')>()),
  sleep: vi.fn(),
}));

const DASHBOARD = 'https://formspree.io/projects/3122252403177421850';

const project: Project = {
  id: 'proj_2pn3r0jq7zz0t',
  account_id: 'acct_7d3f9a2c8e1b4f6a0c55',
  kind: 'dashboard',
  name: 'Marketing site',
  timezone: 'UTC',
  domain_whitelist: null,
  links: { dashboard: DASHBOARD },
};

const account: Account = {
  id: 'acct_7d3f9a2c8e1b4f6a0c55',
  name: 'Acme Agency',
  kind: 'team',
};
const personal: Account = {
  id: 'acct_aaaaaaaaaaaaaaaaaaaa',
  name: null,
  kind: 'personal',
};

const createStep: NextStep = {
  step: 'create_form',
  title: 'Add a form to the project',
  actor: 'agent',
  detail: "Send this project's id as project_id to add a form to it.",
  operation: {
    id: 'createForm',
    method: 'POST',
    href: 'https://formspree.io/api/v1/forms',
  },
};

// The same step as the server sent it before formspree-server#2338, which
// production still does.
const oldCreateStep: NextStep = {
  step: 'create_form',
  detail: "POST /api/v1/forms with this project's id as project_id.",
  url: 'https://formspree.io/api/v1/forms',
};

let formspree: FakeFormspree;

beforeEach(() => {
  formspree = fakeFormspree();
  formspree.accounts = [account];
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  // No browser to open, unless a test says there is one.
  vi.mocked(browser.available).mockReset().mockReturnValue(false);
  vi.mocked(browser.open).mockReset().mockResolvedValue(true);
  process.exitCode = undefined;
});

afterEach(() => {
  vi.restoreAllMocks();
  unsetTTY();
  process.exitCode = undefined;
});

describe('projects list', () => {
  it('lists the projects the login can see', async () => {
    formspree.projects = [project];

    await run(list, {});

    expect(formspree.calls).toEqual([
      { operation: 'listProjects', args: [{}] },
    ]);
    expect(output(console.log)).toContain(
      'Marketing site (proj_2pn3r0jq7zz0t)',
    );
    expect(process.exitCode).toBeUndefined();
  });

  it('narrows to one account with --account', async () => {
    formspree.projects = [project];

    await run(list, { account: 'acct_bbbbbbbbbbbbbbbbbbbb' });

    expect(formspree.sent('listProjects')).toEqual([
      [{ account: 'acct_bbbbbbbbbbbbbbbbbbbb' }],
    ]);
    expect(output(console.log)).toContain('No projects yet');
    expect(output(console.log)).not.toContain('Marketing site');
  });

  it('prints only the response with --json', async () => {
    formspree.projects = [project];

    await run(list, { json: true });

    expect(JSON.parse(output(console.log))).toEqual({ projects: [project] });
  });
});

describe('projects get', () => {
  it('shows one project', async () => {
    formspree.projects = [project];

    await run(get, { project: 'proj_2pn3r0jq7zz0t' });

    expect(formspree.calls).toEqual([
      { operation: 'getProject', args: ['proj_2pn3r0jq7zz0t'] },
    ]);
    const shown = output(console.log);
    expect(shown).toContain('Marketing site (proj_2pn3r0jq7zz0t)');
    expect(shown).toContain('acct_7d3f9a2c8e1b4f6a0c55');
    expect(shown).toContain(DASHBOARD);
  });

  it("shows the problem's detail for an id the login can't see", async () => {
    formspree.fail(
      'getProject',
      new Refused(
        404,
        problem(
          404,
          'Nothing with that id exists on the accounts this key can use.',
          {
            next_steps: [
              {
                step: 'list_resources',
                title: 'List what this key can see',
                actor: 'agent',
                detail:
                  'GET /api/v1/projects and GET /api/v1/forms return every id you can use.',
              },
            ],
          },
        ),
      ),
    );

    await run(get, { project: 'proj_nope' });

    const shown = output(console.error);
    expect(shown).toContain('Nothing with that id exists');
    expect(shown).toContain('(404)');
    // A step with no link is written for API callers, not CLI users.
    expect(shown).not.toContain('GET /api/v1/projects');
    expect(process.exitCode).toBe(3);
  });

  it('leaves the same step out from a server that sends the old shape', async () => {
    formspree.fail(
      'getProject',
      new Refused(
        404,
        problem(
          404,
          'Nothing with that id exists on the accounts this key can use.',
          {
            // Before formspree-server#2338 this step's name was a sentence.
            next_steps: [
              {
                step: 'List what this key can see',
                detail: 'GET /api/v1/projects returns every id you can use.',
              },
            ],
          },
        ),
      ),
    );

    await run(get, { project: 'proj_nope' });

    const shown = output(console.error);
    expect(shown).toContain('Nothing with that id exists');
    expect(shown).not.toContain('GET /api/v1/projects');
    expect(process.exitCode).toBe(3);
  });

  it('says to log in again when the login lacks a scope', async () => {
    formspree.fail(
      'getProject',
      new Refused(
        403,
        problem(403, 'This token needs the projects:read scope.', {
          next_steps: [
            {
              step: 'request_scope',
              title: 'Ask the user for more access',
              actor: 'agent',
              detail:
                "This token wasn't granted projects:read. Start the sign-in again asking for it, and the user approves it on the consent screen.",
            },
          ],
        }),
      ),
    );
    const { framed } = answerPrompts();

    await run(get, { project: 'proj_2pn3r0jq7zz0t' });

    expect(output(console.error)).toContain(
      'This token needs the projects:read scope. (403)',
    );
    // The server's step is written for an agent that runs the sign-in
    // itself. Here that is one command.
    expect(framed).toEqual([
      {
        kind: 'box',
        title: 'Next steps',
        message:
          '- Log in again to approve the missing access: formspree login',
        stderr: true,
        guide: false,
      },
    ]);
    expect(output(console.error)).not.toContain('consent screen');
    expect(process.exitCode).toBe(1);
  });

  it('links to the API keys page from a server that sends the old shape', async () => {
    formspree.fail(
      'getProject',
      new Refused(
        403,
        problem(403, 'This API key needs the projects:read scope.', {
          // Before formspree-server#2338 a login got the step a key gets.
          next_steps: [
            {
              step: 'Create an API key',
              detail:
                'An account admin can create one on the API tab of the account settings.',
              url: 'https://formspree.io/account/api',
            },
          ],
        }),
      ),
    );
    const { framed } = answerPrompts();

    await run(get, { project: 'proj_2pn3r0jq7zz0t' });

    expect(framed.map((drawn) => drawn.message)).toEqual([
      [
        '- An account admin can create one on the API tab of the account settings.',
        '  https://formspree.io/account/api',
      ].join('\n'),
    ]);
    expect(process.exitCode).toBe(1);
  });
});

describe('projects create', () => {
  /** The one project a create made. */
  const made = (): Project => {
    expect(formspree.projects).toHaveLength(1);
    return formspree.projects[0]!;
  };

  it('creates a project and points at forms create', async () => {
    formspree.nextSteps = [createStep];
    const { framed } = answerPrompts();

    await run(create, { name: 'Marketing site' });

    const id = made().id;
    expect(formspree.sent('createProject')).toEqual([
      [{ name: 'Marketing site' }, {}],
    ]);

    const shown = output(console.log);
    expect(shown).toContain('Project created: Marketing site');
    // The new project's id is in the Formspree red, as the banner is.
    const red = chalk.bold.red('|').split('|')[0];
    const raw = vi
      .mocked(console.log)
      .mock.calls.map((args) => args.join(' '))
      .join('\n');
    expect(raw).toContain(`${red}${id}`);
    expect(shown).toContain(`formspree forms create --project ${id}`);
    expect(shown).not.toContain('project_id');
    expect(shown).not.toContain('/api/v1/forms');
    // One note says it was created, over its details, standing on its own
    // without questions. What's left to do is in a box, as it always is.
    expect(shown.match(/Project created/g)).toHaveLength(1);
    expect(framed).toEqual([
      {
        kind: 'note',
        title: `Project created: Marketing site (${id})`,
        message: expect.stringMatching(
          /^Account {4}acct_7d3f9a2c8e1b4f6a0c55\nKind {7}cli\n/,
        ),
        stderr: false,
        guide: false,
      },
      {
        kind: 'box',
        title: 'Next steps',
        message: `- Add a form to it: formspree forms create --project ${id}`,
        stderr: false,
        guide: false,
      },
    ]);
    expect(framed[0]?.message).toContain(
      `Dashboard  ${made().links?.dashboard}`,
    );
  });

  it('points at forms create from a server that sends the old shape', async () => {
    formspree.nextSteps = [oldCreateStep];
    const { framed } = answerPrompts();

    await run(create, { name: 'Marketing site' });

    expect(framed[1]?.message).toBe(
      `- Add a form to it: formspree forms create --project ${made().id}`,
    );
    expect(output(console.log)).not.toContain('/api/v1/forms');
  });

  it("leaves the name to the server when it isn't given", async () => {
    await run(create, {});

    expect(formspree.sent('createProject')[0]?.[0]).toEqual({});
  });

  it('sends --account and --idempotency-key', async () => {
    formspree.nextSteps = [createStep];

    await run(create, {
      name: 'Marketing site',
      account: 'acct_7d3f9a2c8e1b4f6a0c55',
      idempotencyKey: 'deploy-42',
    });

    expect(formspree.sent('createProject')).toEqual([
      [
        { name: 'Marketing site', account_id: 'acct_7d3f9a2c8e1b4f6a0c55' },
        { idempotencyKey: 'deploy-42' },
      ],
    ]);
    expect(output(console.log)).not.toContain('Nothing new was created');
  });

  it('says so when the idempotency key replays an earlier create', async () => {
    formspree.nextSteps = [createStep];
    await formspree.createProject(
      { name: 'Marketing site' },
      { idempotencyKey: 'deploy-42' },
    );

    await run(create, {
      name: 'Marketing site',
      idempotencyKey: 'deploy-42',
    });

    expect(output(console.log)).toContain('Nothing new was created');
    expect(formspree.projects).toHaveLength(1);
    expect(process.exitCode).toBeUndefined();
  });

  it('lists the accounts to choose from when the login covers several', async () => {
    formspree.fail(
      'createProject',
      new Refused(
        422,
        problem(422, 'This API key covers several accounts.', {
          accounts: [
            { id: 'acct_aaaaaaaaaaaaaaaaaaaa', name: null, kind: 'personal' },
            {
              id: 'acct_bbbbbbbbbbbbbbbbbbbb',
              name: 'Acme Agency',
              kind: 'team',
            },
          ],
        }),
      ),
    );

    await run(create, { name: 'Marketing site' });

    const shown = output(console.error);
    expect(shown).toContain('This API key covers several accounts.');
    expect(shown).toContain('Personal account (acct_aaaaaaaaaaaaaaaaaaaa)');
    expect(shown).toContain('Acme Agency (acct_bbbbbbbbbbbbbbbbbbbb)');
    expect(shown).toContain('--account <id>');
    expect(process.exitCode).toBe(1);
  });

  it('shows the reason from an error that is not a problem yet', async () => {
    formspree.fail(
      'createProject',
      new Refused(403, {
        ok: false,
        error: { message: 'Projects limit reached', code: 'OVER_LIMIT' },
      }),
    );

    await run(create, { name: 'One too many' });

    expect(output(console.error)).toContain('Projects limit reached (403)');
    expect(process.exitCode).toBe(1);
  });

  it('falls back to the status when the body says nothing', async () => {
    formspree.fail(
      'createProject',
      new Refused(405, '<html>Method Not Allowed</html>'),
    );

    await run(create, { name: 'Marketing site', json: true });

    // No JSON came back, so the CLI says what it can as its own failure.
    expect(JSON.parse(output(console.log))).toEqual({
      ok: false,
      error: { code: 'REQUEST_FAILED', message: 'Request failed (405)' },
      detail: 'Request failed (405)',
      retryable: false,
      status: 405,
    });
    expect(console.error).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });
});

describe('projects create, asking', () => {
  const NAME = {
    kind: 'text',
    message: 'Project name',
    placeholder: 'New Project',
  };
  const ACCOUNT = {
    kind: 'select',
    message: 'Account',
    options: ['Personal account', 'Acme Agency'],
  };

  const operations = () => formspree.calls.map((call) => call.operation);

  beforeEach(() => {
    formspree.nextSteps = [createStep];
    setTTY(true);
  });

  it('asks for the name when no option is given', async () => {
    const { asked, framed, intro, outro, spinner } = answerPrompts([
      'Marketing site',
    ]);

    await run(create, {});

    expect(intro).toHaveBeenCalledWith('New project', expect.anything());
    // The banner heads the questions, on stderr with them.
    expect(bannerAt(output(console.error).split('\n'))).toBe(1);
    expect(bannerAt(output(console.log).split('\n'))).toBe(-1);
    expect(asked).toEqual([NAME]);
    expect(spinner.start).toHaveBeenCalledWith('Creating the project');
    // The spinner leaves no line of its own: the note says it was created.
    expect(spinner.clear).toHaveBeenCalledTimes(1);
    expect(spinner.stop).not.toHaveBeenCalled();
    expect(outro).toHaveBeenCalledWith(
      'Add a form to it next.',
      expect.anything(),
    );
    expect(operations()).toEqual(['listAccounts', 'createProject']);
    expect(formspree.sent('createProject')[0]?.[0]).toEqual({
      name: 'Marketing site',
    });
    const id = formspree.projects[0]!.id;
    // Said once, by a note joined to the questions, with what's left
    // boxed under them.
    expect(output(console.log).match(/Project created/g)).toHaveLength(1);
    expect(framed.map(({ kind, title }) => `${kind}: ${title}`)).toEqual([
      `note: Project created: Marketing site (${id})`,
      'box: Next steps',
    ]);
    // In the Formspree red there too.
    expect(vi.mocked(console.log).mock.calls.flat().join('\n')).toContain(
      chalk.bold.red(id),
    );
    expect(framed[0]?.guide).toBe(true);
    expect(framed[0]?.message).toContain('acct_7d3f9a2c8e1b4f6a0c55');
    expect(framed[1]?.message).toContain('formspree forms create --project');
  });

  it('uses the default name when the question is left empty', async () => {
    answerPrompts([]);

    await run(create, {});

    expect(formspree.sent('createProject')[0]?.[0]).toEqual({
      name: 'New Project',
    });
  });

  it('stops the spinner with an error when the project is not created', async () => {
    formspree.fail(
      'createProject',
      new Refused(403, problem(403, 'Projects limit reached')),
    );
    const { outro, spinner } = answerPrompts(['One too many']);

    await run(create, {});

    expect(spinner.error).toHaveBeenCalledWith('The project was not created');
    expect(spinner.stop).not.toHaveBeenCalled();
    expect(outro).not.toHaveBeenCalled();
    expect(output(console.error)).toContain('Projects limit reached (403)');
    expect(process.exitCode).toBe(1);
  });

  it('asks which account when the login covers several', async () => {
    formspree.accounts = [personal, account];
    const { asked } = answerPrompts(['Marketing site', 'Acme Agency']);

    await run(create, {});

    expect(asked).toEqual([NAME, ACCOUNT]);
    expect(formspree.sent('createProject')[0]?.[0]).toEqual({
      name: 'Marketing site',
      account_id: 'acct_7d3f9a2c8e1b4f6a0c55',
    });
  });

  it('asks only for the account when the name was given', async () => {
    formspree.accounts = [personal, account];
    const { asked } = answerPrompts(['Personal account']);

    await run(create, { name: 'Marketing site' });

    expect(asked).toEqual([ACCOUNT]);
    expect(formspree.sent('createProject')[0]?.[0]).toEqual({
      name: 'Marketing site',
      account_id: 'acct_aaaaaaaaaaaaaaaaaaaa',
    });
  });

  it('asks nothing when the name was given and there is one account', async () => {
    const { asked, intro } = answerPrompts([]);

    await run(create, { name: 'Marketing site' });

    expect(asked).toEqual([]);
    expect(intro).not.toHaveBeenCalled();
    expect(formspree.sent('createProject')[0]?.[0]).toEqual({
      name: 'Marketing site',
    });
  });

  it('creates nothing when the questions are abandoned', async () => {
    const { cancel } = answerPrompts([CTRL_C]);

    await run(create, {});

    expect(formspree.sent('createProject')).toEqual([]);
    expect(formspree.projects).toEqual([]);
    expect(cancel).toHaveBeenCalledWith(
      'Cancelled. Nothing was changed.',
      expect.anything(),
    );
    expect(process.exitCode).toBe(130);
  });

  it('asks only for the name when --account is given', async () => {
    formspree.accounts = [personal, account];
    const { asked } = answerPrompts(['Marketing site']);

    await run(create, { account: 'acct_7d3f9a2c8e1b4f6a0c55' });

    expect(asked).toEqual([NAME]);
    expect(formspree.sent('createProject')[0]?.[0]).toEqual({
      name: 'Marketing site',
      account_id: 'acct_7d3f9a2c8e1b4f6a0c55',
    });
  });

  it('asks nothing and looks nothing up when the name and --account are given', async () => {
    formspree.accounts = [personal, account];
    const { asked } = answerPrompts([]);

    await run(create, {
      name: 'Marketing site',
      account: 'acct_7d3f9a2c8e1b4f6a0c55',
    });

    expect(asked).toEqual([]);
    expect(operations()).toEqual(['createProject']);
  });

  it.each([
    ['--no-interactive is given', { interactive: false }],
    ['--json is given', { json: true }],
  ])('asks nothing when %s', async (_case, args) => {
    const { asked } = answerPrompts([]);

    await run(create, args);

    expect(asked).toEqual([]);
    expect(operations()).toEqual(['createProject']);
  });

  it('asks nothing when nobody is at a terminal', async () => {
    setTTY(false);
    const { asked } = answerPrompts([]);

    await run(create, {});

    expect(asked).toEqual([]);
    expect(bannerAt(output(console.error).split('\n'))).toBe(-1);
    expect(operations()).toEqual(['createProject']);
  });
});

describe('projects rename', () => {
  it('renames a project', async () => {
    formspree.projects = [project];

    await run(rename, { project: 'proj_2pn3r0jq7zz0t', name: 'Docs site' });

    expect(formspree.calls).toEqual([
      {
        operation: 'updateProject',
        args: ['proj_2pn3r0jq7zz0t', { name: 'Docs site' }],
      },
    ]);
    expect(formspree.projects[0]?.name).toBe('Docs site');
    expect(output(console.log)).toContain('Project renamed: Docs site');
  });
});

describe('projects delete', () => {
  const ID = 'proj_2pn3r0jq7zz0t';
  const TITLE = 'Marketing site (proj_2pn3r0jq7zz0t)';

  const contact: FormDetail = {
    id: 'form_2pn3z4prqzza1',
    name: 'Contact form',
    project_id: ID,
    hashid: 'xyzabcde',
    url: 'https://formspree.io/f/xyzabcde',
    key: null,
  };
  const newsletter: FormDetail = {
    ...contact,
    id: 'form_8kq4m7wvxh3c9',
    name: 'Newsletter',
    hashid: 'mnopqrst',
    url: 'https://formspree.io/f/mnopqrst',
  };

  const hasForms = problem(
    409,
    'Only a project with no forms can be deleted. Delete its forms first.',
    {
      type: 'https://help.formspree.io/problems/project-not-empty',
      next_steps: [
        {
          step: 'delete_forms',
          title: "Delete the project's forms",
          actor: 'agent',
          detail:
            'GET /api/v1/forms?project_id=<project_id> lists them, and DELETE /api/v1/forms/<form_id> deletes each one.',
        },
      ],
    },
  );
  const stillRemoving = problem(
    409,
    "The project's deleted forms are still being removed. Retry in a moment.",
    {
      type: 'https://help.formspree.io/problems/project-not-empty',
      retryable: true,
    },
  );

  /** The operations called, each with its arguments, in order. */
  const called = (): unknown[][] =>
    formspree.calls.map(({ operation, args }) => [operation, ...args]);

  /** The operations that delete something. */
  const deletes = (): unknown[][] =>
    called().filter(([operation]) => String(operation).startsWith('delete'));

  beforeEach(() => {
    formspree.projects = [project];
    setTTY(false);
    vi.mocked(sleep).mockReset();
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });

  it('deletes an empty project with --yes', async () => {
    await run(del, { project: ID, yes: true });

    expect(called()).toEqual([
      ['getProject', ID],
      ['listForms', { project: ID }],
      ['deleteProject', ID],
    ]);
    expect(formspree.projects).toEqual([]);
    expect(output(console.log)).toContain(`Project deleted: ${TITLE}`);
    expect(process.exitCode).toBeUndefined();
  });

  it('refuses without --yes when nobody can confirm', async () => {
    await run(del, { project: ID });

    expect(formspree.calls).toEqual([]);
    expect(formspree.projects).toEqual([project]);
    expect(output(console.error)).toContain('--yes');
    expect(process.exitCode).toBe(2);
  });

  it('asks before deleting an empty project', async () => {
    setTTY(true);
    const { asked } = answerPrompts([true]);

    await run(del, { project: ID });

    expect(plain(asked[0]?.message ?? '')).toBe(`Delete project ${TITLE}?`);
    expect(asked).toHaveLength(1);
    expect(called().at(-1)).toEqual(['deleteProject', ID]);
    expect(formspree.projects).toEqual([]);
    expect(output(console.log)).toContain(`Project deleted: ${TITLE}`);
  });

  it.each([
    ['answered no', [false]],
    ['left at its default', []],
  ])('deletes nothing when the prompt is %s', async (_case, answers) => {
    formspree.forms = [contact, newsletter];
    setTTY(true);
    answerPrompts(answers);

    await run(del, { project: ID });

    expect(deletes()).toEqual([]);
    expect(formspree.projects).toEqual([project]);
    expect(formspree.forms).toEqual([contact, newsletter]);
    expect(output(console.log)).toContain('Nothing deleted');
    expect(process.exitCode).toBeUndefined();
  });

  it('deletes nothing when the prompt is abandoned with Ctrl+C', async () => {
    formspree.forms = [contact, newsletter];
    setTTY(true);
    const { cancel } = answerPrompts([CTRL_C]);

    await run(del, { project: ID });

    expect(deletes()).toEqual([]);
    expect(formspree.forms).toEqual([contact, newsletter]);
    expect(cancel).toHaveBeenCalled();
    expect(process.exitCode).toBe(130);
  });

  it("calls the project by its id when its name can't be read", async () => {
    formspree.fail(
      'getProject',
      new Refused(403, problem(403, 'No projects:read.')),
    );

    await run(del, { project: ID, yes: true });

    expect(output(console.error)).toBe('');
    expect(output(console.log)).toContain(`Project deleted: ${ID}`);
    expect(formspree.projects).toEqual([]);
    expect(process.exitCode).toBeUndefined();
  });

  it('reports a project that is not there', async () => {
    formspree.projects = [];
    // Formspree refuses to list the forms of a project it has no id for.
    formspree.fail('listForms', new Refused(404, notFound));

    await run(del, { project: 'nope', yes: true });

    expect(called()).toEqual([
      ['getProject', 'nope'],
      ['listForms', { project: 'nope' }],
    ]);
    expect(output(console.error)).toContain('Nothing with that id exists.');
    expect(output(console.log)).not.toContain('Project deleted');
    expect(process.exitCode).toBe(3);
  });

  describe('when the project has forms', () => {
    beforeEach(() => {
      formspree.forms = [contact, newsletter];
    });

    it('names the forms, asks, then deletes them before the project', async () => {
      setTTY(true);
      const { asked } = answerPrompts([true]);

      await run(del, { project: ID });

      expect(output(console.error)).toContain(`${TITLE} has 2 forms:`);
      expect(output(console.error)).toContain(
        '- Contact form (form_2pn3z4prqzza1)',
      );
      expect(output(console.error)).toContain(
        '- Newsletter (form_8kq4m7wvxh3c9)',
      );
      expect(plain(asked[0]?.message ?? '')).toBe(
        `Delete project ${TITLE}, its 2 forms and their submissions?`,
      );
      expect(called()).toEqual([
        ['getProject', ID],
        ['listForms', { project: ID }],
        ['deleteProject', ID],
        ['deleteForm', 'form_2pn3z4prqzza1'],
        ['deleteForm', 'form_8kq4m7wvxh3c9'],
        ['deleteProject', ID],
      ]);
      expect(formspree.forms).toEqual([]);
      expect(formspree.projects).toEqual([]);
      expect(output(console.log)).toContain(
        'Form deleted: Contact form (form_2pn3z4prqzza1)',
      );
      expect(output(console.log)).toContain(
        'Form deleted: Newsletter (form_8kq4m7wvxh3c9)',
      );
      expect(output(console.log)).toContain(`Project deleted: ${TITLE}`);
      expect(process.exitCode).toBeUndefined();
    });

    it('says "1 form" for one', async () => {
      formspree.forms = [contact];
      setTTY(true);
      const { asked } = answerPrompts([true]);

      await run(del, { project: ID });

      expect(plain(asked[0]?.message ?? '')).toBe(
        `Delete project ${TITLE}, its 1 form and their submissions?`,
      );
    });

    it('deletes nothing with --yes alone, and says to pass --forms', async () => {
      await run(del, { project: ID, yes: true });

      expect(called()).toEqual([
        ['getProject', ID],
        ['listForms', { project: ID }],
      ]);
      expect(formspree.forms).toEqual([contact, newsletter]);
      expect(output(console.error)).toContain(`Project ${TITLE} has 2 forms`);
      expect(output(console.error)).toContain('--forms');
      expect(process.exitCode).toBe(2);
    });

    it('deletes the forms and the project with --yes --forms', async () => {
      const { asked } = answerPrompts([]);

      await run(del, { project: ID, yes: true, forms: true });

      expect(asked).toEqual([]);
      expect(called().slice(2)).toEqual([
        ['deleteProject', ID],
        ['deleteForm', 'form_2pn3z4prqzza1'],
        ['deleteForm', 'form_8kq4m7wvxh3c9'],
        ['deleteProject', ID],
      ]);
      expect(formspree.forms).toEqual([]);
      expect(formspree.projects).toEqual([]);
      expect(output(console.log)).toContain(`Project deleted: ${TITLE}`);
    });

    it('prints only what was deleted with --json', async () => {
      await run(del, { project: ID, yes: true, forms: true, json: true });

      expect(JSON.parse(output(console.log))).toEqual({
        deleted: ID,
        forms: ['form_2pn3z4prqzza1', 'form_8kq4m7wvxh3c9'],
      });
    });

    it('deletes no form when the project may not be deleted', async () => {
      formspree.fail(
        'deleteProject',
        new Refused(
          403,
          problem(
            403,
            "This API key is limited to this project, so it can't delete it.",
          ),
        ),
      );

      await run(del, { project: ID, yes: true, forms: true });

      expect(called().slice(2)).toEqual([['deleteProject', ID]]);
      expect(formspree.forms).toEqual([contact, newsletter]);
      expect(output(console.error)).toContain(
        "This API key is limited to this project, so it can't delete it. (403)",
      );
      expect(process.exitCode).toBe(1);
    });

    it('stops at a form that cannot be deleted, and leaves the project', async () => {
      formspree.fail(
        'deleteForm',
        new Refused(403, problem(403, 'Not yours.')),
        {
          id: newsletter.id,
        },
      );

      await run(del, { project: ID, yes: true, forms: true });

      expect(called().slice(2)).toEqual([
        ['deleteProject', ID],
        ['deleteForm', 'form_2pn3z4prqzza1'],
        ['deleteForm', 'form_8kq4m7wvxh3c9'],
      ]);
      expect(formspree.forms).toEqual([newsletter]);
      expect(formspree.projects).toEqual([project]);
      expect(output(console.error)).toContain('Not yours. (403)');
      expect(output(console.error)).toContain(
        '1 of 2 forms deleted. The project was not deleted.',
      );
      expect(output(console.log)).not.toContain('Project deleted');
      expect(process.exitCode).toBe(1);
    });

    it('waits while the deleted forms are still being removed', async () => {
      // The project is refused for its forms, then twice more while the
      // deleted ones are still being removed.
      formspree.fail('deleteProject', new Refused(409, hasForms));
      formspree.fail('deleteProject', new Refused(409, stillRemoving), {
        times: 2,
      });

      await run(del, { project: ID, yes: true, forms: true });

      expect(vi.mocked(sleep).mock.calls).toEqual([[2000], [2000]]);
      // Said once, however long the wait.
      expect(vi.mocked(process.stderr.write).mock.calls).toEqual([
        ['- Waiting for the deleted forms to be removed...\n'],
      ]);
      expect(output(console.error)).toBe('');
      expect(formspree.projects).toEqual([]);
      expect(output(console.log)).toContain(`Project deleted: ${TITLE}`);
      expect(process.exitCode).toBeUndefined();
    });

    it('reports the project as deleted when its forms went in the meantime', async () => {
      // The forms are listed, then gone before the project is deleted.
      const listForms = formspree.listForms.bind(formspree);
      vi.spyOn(formspree, 'listForms').mockImplementation(async (query) => {
        const listed = await listForms(query);
        formspree.forms = [];
        return listed;
      });

      await run(del, { project: ID, yes: true, forms: true });

      expect(called().slice(2)).toEqual([['deleteProject', ID]]);
      expect(formspree.projects).toEqual([]);
      expect(output(console.log)).toContain(`Project deleted: ${TITLE}`);
    });
  });

  describe('when forms deleted earlier are still being removed', () => {
    const never = () =>
      formspree.fail('deleteProject', new Refused(409, stillRemoving), {
        times: 15,
      });

    it('gives up after 15 tries, and says to run it again', async () => {
      never();

      await run(del, { project: ID, yes: true });

      expect(
        called().filter(([operation]) => operation === 'deleteProject'),
      ).toHaveLength(15);
      expect(sleep).toHaveBeenCalledTimes(14);
      expect(formspree.projects).toEqual([project]);
      expect(output(console.error)).toContain(
        "The project's deleted forms are still being removed. Retry in a moment. (409)",
      );
      expect(output(console.error)).toContain(
        `Run formspree projects delete ${ID} again in a moment.`,
      );
      expect(output(console.log)).not.toContain('Project deleted');
      expect(process.exitCode).toBe(1);
    });

    it('prints the refusal as JSON with --json', async () => {
      never();

      await run(del, { project: ID, yes: true, json: true });

      expect(JSON.parse(output(console.log))).toEqual(stillRemoving);
      expect(process.exitCode).toBe(1);
    });

    it('does not wait on forms that are not deleted', async () => {
      // None were listed, yet the API says the project has some.
      formspree.fail('deleteProject', new Refused(409, hasForms));

      await run(del, { project: ID, yes: true });

      expect(sleep).not.toHaveBeenCalled();
      expect(output(console.error)).toContain(
        'Only a project with no forms can be deleted. Delete its forms first. (409)',
      );
      expect(process.exitCode).toBe(1);
    });
  });

  describe('with no project named', () => {
    const other: Project = { ...project, id: 'proj_other', name: 'Docs site' };
    const PICKER = {
      kind: 'select',
      message: 'Project to delete',
      options: ['Marketing site', 'Docs site'],
    };

    beforeEach(() => {
      formspree.projects = [project, other];
      setTTY(true);
    });

    it('lists the projects to pick from, then asks before deleting', async () => {
      const { asked } = answerPrompts(['Docs site', true]);

      await run(del, {});

      expect(
        asked.map((question) => ({
          ...question,
          message: plain(question.message),
        })),
      ).toEqual([
        PICKER,
        { kind: 'confirm', message: 'Delete project Docs site (proj_other)?' },
      ]);
      expect(called()).toEqual([
        ['listProjects'],
        ['listForms', { project: 'proj_other' }],
        ['deleteProject', 'proj_other'],
      ]);
      expect(formspree.projects).toEqual([project]);
      expect(output(console.log)).toContain(
        'Project deleted: Docs site (proj_other)',
      );
    });

    it('deletes nothing when the picker is abandoned', async () => {
      const { cancel } = answerPrompts([CTRL_C]);

      await run(del, {});

      expect(called()).toEqual([['listProjects']]);
      expect(formspree.projects).toEqual([project, other]);
      expect(cancel).toHaveBeenCalled();
      expect(process.exitCode).toBe(130);
    });

    it('says so when there are no projects to pick from', async () => {
      formspree.projects = [];
      const { asked } = answerPrompts([]);

      await run(del, {});

      expect(asked).toEqual([]);
      expect(called()).toEqual([['listProjects']]);
      expect(output(console.log)).toContain('No projects to delete');
      expect(process.exitCode).toBeUndefined();
    });

    it('reports why the projects could not be listed, and deletes nothing', async () => {
      formspree.fail(
        'listProjects',
        new Refused(403, problem(403, 'This key lacks projects:read.')),
      );

      await run(del, {});

      expect(called()).toEqual([['listProjects']]);
      expect(output(console.error)).toContain(
        'This key lacks projects:read. (403)',
      );
      expect(process.exitCode).toBe(1);
    });

    it('says so as JSON with --json, with how to find the id', async () => {
      await run(del, { json: true });

      expect(formspree.calls).toEqual([]);
      const printed = JSON.parse(output(console.log));
      expect(printed.error.code).toBe('MISSING_ARGUMENT');
      expect(printed.next_steps[0].command).toBe(
        'formspree projects list --json',
      );
      expect(console.error).not.toHaveBeenCalled();
      expect(process.exitCode).toBe(2);
    });

    it.each([
      ['nobody is at a terminal', {}, false],
      ['--yes is given off a terminal', { yes: true }, false],
    ])('asks for the id instead when %s', async (_case, args, tty) => {
      setTTY(tty);
      const { asked } = answerPrompts([]);

      await run(del, args);

      expect(asked).toEqual([]);
      expect(formspree.calls).toEqual([]);
      expect(output(console.error)).toContain(
        'formspree projects delete <project>',
      );
      expect(process.exitCode).toBe(2);
    });
  });
});
