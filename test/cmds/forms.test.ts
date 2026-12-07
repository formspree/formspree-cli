import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { output, plain } from '../helpers/oauth.ts';
import type {
  Account,
  FormDetail,
  NextStep,
  Project,
} from '../../src/types.ts';
import * as api from '../../src/api.ts';
import { Refused } from '../../src/formspree.ts';
import { problem, run } from '../helpers/v1.ts';
import { fakeFormspree, type FakeFormspree } from '../helpers/formspree.ts';
import { CTRL_C, setTTY, unsetTTY, answerPrompts } from '../helpers/clack.ts';
import { bannerAt } from '../helpers/banner.ts';
import chalk from 'chalk';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as log from '../../src/log.ts';
import { command as list } from '../../src/cmds/forms/list.ts';
import { command as get } from '../../src/cmds/forms/get.ts';
import { command as create } from '../../src/cmds/forms/create.ts';
import { command as update } from '../../src/cmds/forms/update.ts';
import { command as del } from '../../src/cmds/forms/delete.ts';
import { command as validate } from '../../src/cmds/forms/validate.ts';

/** A project as the tests list it: only what the questions read. */
type ListedProject = Pick<Project, 'id' | 'name'> & { account_id?: string };

vi.mock('@clack/prompts', () => import('../helpers/clack.ts'));

const summary = {
  id: 'form_2pn3z4prqzza1',
  name: 'Contact form',
  project_id: 'proj_2pn3r0jq7zz0t',
  hashid: 'xyzabcde',
  url: 'https://formspree.io/f/xyzabcde',
  key: null,
  emails: ['team@acme.example'],
  created_at: 'Tue, 13 Oct 2026 04:20:11 GMT',
  verified: true,
  links: {
    self: 'https://formspree.io/api/v1/forms/form_2pn3z4prqzza1',
    project: 'https://formspree.io/api/v1/projects/proj_2pn3r0jq7zz0t',
    validate: 'https://formspree.io/api/v1/forms/form_2pn3z4prqzza1/validate',
    dashboard: 'https://formspree.io/forms/xyzabcde',
  },
};

const form: FormDetail = {
  ...summary,
  fields: { email: { type: 'email', required: true } },
  captcha: null,
  actions: [
    {
      type: 'email',
      to: ['team@acme.example'],
      status: 'pending_verification',
    },
    { app: 'mailchimp', status: 'needs_connection' },
    { type: 'webhook', status: 'active' },
  ],
  submission_url: 'https://formspree.io/f/xyzabcde',
};

const VERIFY =
  "Click the verification link we emailed to team@acme.example. You can resend it under Linked Emails in your account settings. Submissions aren't emailed to an address until it's verified.";

// What a create answers with, as the server's step registry words it.
const nextSteps: NextStep[] = [
  {
    step: 'wire_endpoint',
    title: 'Wire your form to its endpoint',
    actor: 'agent',
    detail:
      "Set your HTML form's action to submission_url and its method to POST, or POST JSON to it with Accept: application/json.",
  },
  {
    step: 'verify_email',
    title: 'Verify the notification address',
    actor: 'user',
    detail: VERIFY,
    url: 'https://formspree.io/account',
  },
];

// The same two steps as the server sent them before formspree-server#2338,
// which production still does: no `title` or `actor`, and a `url` on a step
// that isn't a page.
const oldNextSteps: NextStep[] = [
  {
    step: 'wire_endpoint',
    detail: "Set your HTML form's action to submission_url.",
    url: 'https://formspree.io/f/xyzabcde',
  },
  {
    step: 'verify_email',
    detail: 'Ask the user to verify team@acme.example.',
    url: 'https://formspree.io/account',
  },
];

let formspree: FakeFormspree;

/** The form the last create made. Its id and endpoint come from the fake. */
const made = (): FormDetail => {
  const created = formspree.forms.at(-1);
  if (!created) throw new Error('No form was made');
  return created;
};

/** The body of the nth createForm call. */
const createdBody = (n = 0) => formspree.sent('createForm')[n]?.[0];

/** The operations called, in order. */
const operations = () => formspree.calls.map((call) => call.operation);

const jsonFile = (contents: unknown): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'formspree-cli-'));
  const file = path.join(dir, 'form.json');
  fs.writeFileSync(
    file,
    typeof contents === 'string' ? contents : JSON.stringify(contents),
  );
  return file;
};

beforeEach(() => {
  formspree = fakeFormspree();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  process.exitCode = undefined;
});

afterEach(() => {
  vi.restoreAllMocks();
  unsetTTY();
  process.exitCode = undefined;
});

const other: FormDetail = {
  ...form,
  id: 'form_8kq4m7wvxh3c9',
  name: 'Newsletter',
  hashid: 'mnopqrst',
  url: 'https://formspree.io/f/mnopqrst',
  submission_url: 'https://formspree.io/f/mnopqrst',
};

const marketingProject: Project = {
  id: 'proj_2pn3r0jq7zz0t',
  kind: 'dashboard',
  name: 'Marketing site',
  timezone: null,
  domain_whitelist: null,
};

describe('forms list', () => {
  it('lists forms in a table, under column headers', async () => {
    const loose: FormDetail = {
      ...form,
      id: 'form_8kq4m7wvxh3c9',
      name: null,
      hashid: 'mnopqrst',
      url: 'https://formspree.io/f/mnopqrst',
      submission_url: 'https://formspree.io/f/mnopqrst',
      project_id: null,
    };
    formspree.forms = [form, loose];

    await run(list, {});

    expect(formspree.calls).toEqual([{ operation: 'listForms', args: [{}] }]);
    expect(output(console.log)).toBe(
      [
        '',
        '  Name           ID                  Form POST URL                    Project',
        '  Contact form   form_2pn3z4prqzza1  https://formspree.io/f/xyzabcde  proj_2pn3r0jq7zz0t',
        '  Untitled form  form_8kq4m7wvxh3c9  https://formspree.io/f/mnopqrst  -',
        '',
      ].join('\n'),
    );
    // Cyan, as the links in `forms get` are. The table above is the same
    // text with the colors off, so the color doesn't move the columns.
    const raw = vi
      .mocked(console.log)
      .mock.calls.map((args) => args.join(' '))
      .join('\n');
    expect(raw).toContain(chalk.cyan('https://formspree.io/f/xyzabcde'));
  });

  it('narrows to one project with --project', async () => {
    formspree.projects = [{ ...marketingProject, id: 'proj_empty000000' }];
    formspree.forms = [form];

    await run(list, { project: 'proj_empty000000' });

    expect(formspree.calls).toEqual([
      { operation: 'listForms', args: [{ project: 'proj_empty000000' }] },
    ]);
    expect(output(console.log)).toContain('No forms yet');
    expect(output(console.log)).not.toContain('Contact form');
  });
});

describe('forms get', () => {
  beforeEach(() => {
    formspree.forms = [form];
  });

  it('shows the fields, captcha and each action with its status', async () => {
    await run(get, { form: 'xyzabcde' });

    expect(formspree.calls).toEqual([
      { operation: 'getForm', args: ['xyzabcde'] },
    ]);
    const shown = output(console.log);
    expect(shown).toContain('Contact form (form_2pn3z4prqzza1)');
    expect(shown).toContain('https://formspree.io/f/xyzabcde');
    expect(shown).toContain('proj_2pn3r0jq7zz0t');
    expect(shown).toContain('email type email, required');
    expect(shown).toMatch(/reCAPTCHA\s+off/);
    expect(shown).toContain(
      'email to team@acme.example · pending verification',
    );
    expect(shown).toContain('mailchimp · needs connection');
    expect(shown).toContain('webhook · active');
    expect(shown).toContain('https://formspree.io/forms/xyzabcde');
  });

  // The form's id names it everywhere but a site's code, which needs the
  // hashid. So both are shown, and either one finds the form.
  it('takes the form id and shows the hashid beside it', async () => {
    await run(get, { form: 'form_2pn3z4prqzza1' });

    expect(formspree.calls).toEqual([
      { operation: 'getForm', args: ['form_2pn3z4prqzza1'] },
    ]);
    expect(output(console.log)).toMatch(/^ {2}Hashid {2,}xyzabcde$/m);
  });
});

describe('forms create', () => {
  beforeEach(() => {
    formspree.projects = [marketingProject];
    formspree.nextSteps = nextSteps;
  });

  it('builds the body from the flags', async () => {
    await run(create, {
      name: 'Contact form',
      project: 'proj_2pn3r0jq7zz0t',
      formKey: 'contact',
      email: ['team@acme.example', 'sales@acme.example'],
      webhook: 'https://hooks.example/formspree',
      app: ['mailchimp'],
      redirect: 'https://acme.example/thanks',
      recaptcha: false,
      idempotencyKey: 'deploy-42',
    });

    expect(formspree.sent('createForm')).toEqual([
      [
        {
          name: 'Contact form',
          key: 'contact',
          redirect: 'https://acme.example/thanks',
          captcha: null,
          actions: [
            {
              type: 'email',
              to: ['team@acme.example', 'sales@acme.example'],
            },
            { type: 'webhook', url: 'https://hooks.example/formspree' },
            { app: 'mailchimp' },
          ],
          project_id: 'proj_2pn3r0jq7zz0t',
        },
        { idempotencyKey: 'deploy-42' },
      ],
    ]);
    expect(made()).toMatchObject({
      name: 'Contact form',
      key: 'contact',
      project_id: 'proj_2pn3r0jq7zz0t',
    });
  });

  it('names a project and account, and turns reCAPTCHA on', async () => {
    formspree.accounts = [
      { id: 'acct_7d3f9a2c8e1b4f6a0c55', name: 'Acme Agency', kind: 'team' },
    ];

    await run(create, {
      projectName: 'Marketing site',
      account: 'acct_7d3f9a2c8e1b4f6a0c55',
      email: ['team@acme.example'],
      recaptcha: true,
    });

    expect(createdBody()).toEqual({
      captcha: { type: 'recaptcha' },
      actions: [{ type: 'email', to: ['team@acme.example'] }],
      project: 'Marketing site',
      account_id: 'acct_7d3f9a2c8e1b4f6a0c55',
    });
  });

  it('shows the endpoint and what is left to do', async () => {
    const { framed } = answerPrompts();

    await run(create, { name: 'Contact form', email: ['team@acme.example'] });

    const { id, url } = made();
    // One note says it was created, over its details, and what's left
    // is in a box. The HTML between them has nothing around it.
    expect(framed.map(({ kind, title }) => `${kind}: ${title}`)).toEqual([
      `note: Form created: Contact form (${id})`,
      'box: Next steps',
    ]);
    expect(framed.every((drawn) => !drawn.stderr)).toBe(true);
    expect(output(console.log).match(/Form created/g)).toHaveLength(1);

    const [details, steps] = framed;
    expect(details?.message).toMatch(
      new RegExp(`^Submit to {2}${url.replaceAll('.', '\\.')}$`, 'm'),
    );
    expect(details?.message).toContain(
      'email to team@acme.example · pending verification',
    );
    // Off a set of questions, the note stands on its own.
    expect(details?.guide).toBe(false);
    expect(steps?.message).toBe(
      [`- ${VERIFY}`, '  https://formspree.io/account'].join('\n'),
    );
    expect(process.exitCode).toBeUndefined();
  });

  it('prints the same steps from a server that sends the old shape', async () => {
    formspree.nextSteps = oldNextSteps;
    const { framed } = answerPrompts();

    await run(create, { name: 'Contact form' });

    // The step the snippet covers is left out, and the user's is printed
    // with its link, as they are from the new shape.
    expect(framed.map(({ kind, title }) => `${kind}: ${title}`)).toEqual([
      `note: Form created: Contact form (${made().id})`,
      'box: Next steps',
    ]);
    expect(framed[1]?.message).toBe(
      [
        '- Ask the user to verify team@acme.example.',
        '  https://formspree.io/account',
      ].join('\n'),
    );
    expect(process.exitCode).toBeUndefined();
  });

  it('prints the form as plain text when the output is piped', async () => {
    vi.stubEnv('FORCE_COLOR', '0');
    const { framed } = answerPrompts();

    await run(create, { name: 'Contact form' });
    vi.unstubAllEnvs();

    // Nothing is framed: no note, no box.
    const { id, url } = made();
    expect(framed).toEqual([]);
    const shown = output(console.log).split('\n');
    expect(shown[0]).toBe(`✔ Form created: Contact form (${id})`);
    expect(shown).toContain('  Next steps:');
    expect(shown).toContain(`  - ${VERIFY}`);
    expect(output(console.log)).toContain(`  Submit to  ${url}`);
  });

  describe("the new form's id", () => {
    // What turns text the Formspree red, as the banner is.
    const RED = chalk.bold.red('|').split('|')[0];
    const raw = (): string =>
      vi
        .mocked(console.log)
        .mock.calls.map((args) => args.join(' '))
        .join('\n');

    it('is printed in the Formspree red, as the banner is', async () => {
      answerPrompts();

      await run(create, { name: 'Contact form' });

      const { id } = made();
      expect(raw()).toContain(`${RED}${id}`);
      expect(log.banner()).toContain(`${RED}█`);
      // Still the same words.
      expect(output(console.log)).toContain(
        `Form created: Contact form (${id})`,
      );
    });

    it('is left gray where the form is only listed', async () => {
      formspree.forms = [form];

      await run(list, {});

      expect(output(console.log)).toContain('form_2pn3z4prqzza1');
      expect(raw()).not.toContain(RED);
    });
  });

  it('takes the form from --from, with flags set over it', async () => {
    const from = jsonFile({
      name: 'From the file',
      fields: { email: { type: 'email', required: true } },
      actions: [
        { type: 'email', to: 'file@acme.example' },
        {
          type: 'autoresponse',
          fromName: 'Acme',
          subject: 'Hi',
          message: 'Thanks',
        },
        { app: 'slack' },
      ],
    });

    await run(create, {
      from,
      name: 'From the flag',
      email: ['flag@acme.example'],
      app: ['mailchimp'],
    });

    expect(createdBody()).toEqual({
      name: 'From the flag',
      fields: { email: { type: 'email', required: true } },
      actions: [
        {
          type: 'autoresponse',
          fromName: 'Acme',
          subject: 'Hi',
          message: 'Thanks',
        },
        { app: 'slack' },
        { type: 'email', to: ['flag@acme.example'] },
        { app: 'mailchimp' },
      ],
    });
  });

  it.each([
    ['{"name": ', 'is not valid JSON'],
    ['["a form"]', 'must hold a JSON object'],
  ])('refuses a --from file holding %s', async (contents, reason) => {
    await run(create, { from: jsonFile(contents) });

    expect(formspree.calls).toEqual([]);
    expect(output(console.error)).toContain(reason);
    expect(process.exitCode).toBe(2);
  });

  it("sends on entries in a file's actions that are not actions, beside a flag's", async () => {
    formspree.fail(
      'createForm',
      new Refused(
        422,
        problem(422, 'Fix the fields listed in errors and try again.', {
          errors: [{ path: 'actions.0', message: 'Not an action.' }],
        }),
      ),
    );
    const from = jsonFile({
      actions: [null, 'nope', 5, { type: 'email', to: 'file@acme.example' }],
    });

    await run(create, { from, email: ['flag@acme.example'], json: true });

    // The flag replaces the file's email action. What isn't an action is
    // of no kind, so it's left for the API to refuse, not tripped over.
    expect(createdBody()).toEqual({
      actions: [null, 'nope', 5, { type: 'email', to: ['flag@acme.example'] }],
    });
    expect(JSON.parse(output(console.log)).errors).toEqual([
      { path: 'actions.0', message: 'Not an action.' },
    ]);
    expect(process.exitCode).toBe(1);
  });

  it("leaves a file's action with no usable type where it is", async () => {
    const from = jsonFile({ actions: [{ type: 7 }, { to: 'x@acme.example' }] });

    await run(create, { from, webhook: 'https://hooks.example/formspree' });

    expect(createdBody()).toEqual({
      actions: [
        { type: 7 },
        { to: 'x@acme.example' },
        { type: 'webhook', url: 'https://hooks.example/formspree' },
      ],
    });
  });

  it('refuses a --from file that is not there', async () => {
    await run(create, { from: '/nowhere/form.json' });

    expect(formspree.calls).toEqual([]);
    expect(output(console.error)).toContain(
      '/nowhere/form.json could not be read',
    );
    expect(process.exitCode).toBe(2);
  });

  it('lists what to fix in a body the server refuses', async () => {
    formspree.fail(
      'createForm',
      new Refused(
        422,
        problem(422, 'Fix the fields listed in errors and try again.', {
          errors: [
            {
              path: 'actions.0.app',
              message: 'Use one of the apps in allowed.',
              allowed: ['mailchimp', 'slack'],
            },
            { path: '', message: 'Send project_id or project, not both.' },
          ],
          example: { name: 'Contact form' },
        }),
      ),
    );

    await run(create, { app: ['fax'] });

    const shown = output(console.error);
    expect(shown).toContain(
      'Fix the fields listed in errors and try again. (422)',
    );
    expect(shown).toContain(
      'actions.0.app: Use one of the apps in allowed. (allowed: mailchimp, slack)',
    );
    expect(shown).toContain('  Send project_id or project, not both.');
    expect(process.exitCode).toBe(1);
  });

  it('prints a refusal as JSON with --json, and still fails', async () => {
    const refusal = problem(422, 'Fix the fields listed in errors.', {
      errors: [{ path: 'key', message: 'Another form has this key.' }],
    });
    formspree.fail('createForm', new Refused(422, refusal));

    await run(create, { formKey: 'contact', json: true });

    expect(JSON.parse(output(console.log))).toEqual(refusal);
    expect(console.error).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  it('links to the plans when the plan does not include something', async () => {
    formspree.fail(
      'createForm',
      new Refused(
        403,
        problem(403, "The account's plan doesn't include a custom redirect.", {
          next_steps: [
            {
              step: 'upgrade_plan',
              title: 'Upgrade the plan',
              actor: 'user',
              detail: 'Compare plans and upgrade in the dashboard.',
              url: 'https://formspree.io/plans',
            },
          ],
        }),
      ),
    );

    const { framed } = answerPrompts();

    await run(create, { redirect: 'https://acme.example/thanks' });

    const shown = output(console.error);
    expect(shown).toContain("doesn't include a custom redirect. (403)");
    // The way out is boxed too, on stderr with the error.
    expect(framed).toEqual([
      {
        kind: 'box',
        title: 'Next steps',
        message: [
          '- Compare plans and upgrade in the dashboard.',
          '  https://formspree.io/plans',
        ].join('\n'),
        stderr: true,
        guide: false,
      },
    ]);
    expect(output(console.log)).not.toContain('https://formspree.io/plans');
    expect(process.exitCode).toBe(1);
  });

  it('links to the plans from a server that sends the old shape', async () => {
    formspree.fail(
      'createForm',
      new Refused(
        403,
        problem(403, "The account's plan doesn't include a custom redirect.", {
          // Before formspree-server#2338 this step's name was a sentence.
          next_steps: [
            {
              step: 'Ask the user to upgrade',
              detail: 'They can compare plans and upgrade in the dashboard.',
              url: 'https://formspree.io/plans',
            },
          ],
        }),
      ),
    );

    const { framed } = answerPrompts();

    await run(create, { redirect: 'https://acme.example/thanks' });

    expect(framed.map((drawn) => drawn.message)).toEqual([
      [
        '- They can compare plans and upgrade in the dashboard.',
        '  https://formspree.io/plans',
      ].join('\n'),
    ]);
    expect(framed[0]?.stderr).toBe(true);
    expect(process.exitCode).toBe(1);
  });

  it("leaves an agent's step out of an error", async () => {
    formspree.fail(
      'createForm',
      new Refused(
        422,
        problem(422, 'project_id is not a project id.', {
          next_steps: [
            {
              step: 'list_projects',
              title: 'List the projects this key can see',
              actor: 'agent',
              detail: 'The list has every id you can use.',
              operation: {
                id: 'listProjects',
                method: 'GET',
                href: 'https://formspree.io/api/v1/projects',
              },
            },
          ],
        }),
      ),
    );

    const { framed } = answerPrompts();

    await run(create, { project: 'nope' });

    // A step that is an API call is for whoever is calling the API.
    expect(output(console.error)).toContain('is not a project id. (422)');
    expect(framed).toEqual([]);
    expect(output(console.error)).not.toContain('every id you can use');
    expect(output(console.error)).not.toContain('/api/v1/projects');
    expect(process.exitCode).toBe(1);
  });
});

describe('forms create, showing how to use the form', () => {
  const websiteSnippet = (url: string) => [
    '<!-- modify this form HTML and place wherever you want your form -->',
    '<form',
    `  action="${url}"`,
    '  method="POST"',
    '>',
    '  <label>',
    '    Your email:',
    '    <input type="email" name="email">',
    '  </label>',
    '  <label>',
    '    Your message:',
    '    <textarea name="message"></textarea>',
    '  </label>',
    '  <!-- your other form fields go here -->',
    '  <button type="submit">Send</button>',
    '</form>',
  ];

  // Console output with its colors, to see what was highlighted.
  const colored = () =>
    vi
      .mocked(console.log)
      .mock.calls.map((args) => args.join(' '))
      .join('\n');

  /** Creates a form whose rules are `fields`, by way of --from. */
  const createWith = (fields: NonNullable<FormDetail['fields']>) =>
    run(create, { name: 'Contact form', from: jsonFile({ fields }) });

  beforeEach(() => {
    formspree.nextSteps = nextSteps;
  });

  it("prints the dashboard's HTML snippet for a form with no field rules", async () => {
    const { framed } = answerPrompts();

    await run(create, { name: 'Contact form' });

    expect(output(console.log)).toContain(
      websiteSnippet(made().url)
        .map((line) => `  ${line}`)
        .join('\n'),
    );
    // Nothing is drawn around it, so it copies out of the terminal clean.
    expect(framed.some((drawn) => drawn.message.includes('<form'))).toBe(false);
  });

  it('links to the code examples in the dashboard', async () => {
    await run(create, { name: 'Contact form' });

    const shown = output(console.log);
    const examples = `${made().links?.dashboard}/integration`;
    expect(shown).toContain(`Code examples  ${examples}`);
  });

  it('leaves out the step the snippet already covers', async () => {
    await run(create, { name: 'Contact form' });

    const shown = output(console.log);
    expect(shown).not.toContain("Set your HTML form's action");
    expect(shown).toContain(VERIFY);
  });

  it('prints no next steps when wiring the endpoint was the only one', async () => {
    formspree.nextSteps = [nextSteps[0]!];
    const { framed } = answerPrompts();

    await run(create, { name: 'Contact form' });

    expect(framed.map((drawn) => drawn.title)).toEqual([
      `Form created: Contact form (${made().id})`,
    ]);
  });

  it("builds the snippet from the form's own fields when it has rules", async () => {
    await createWith({
      name: { required: true },
      email: { type: 'email', required: true },
      age: { type: 'numeric' },
      when: { type: 'datetime-local' },
      site: { type: 'url' },
      cv: { type: 'file' },
      message: { required: true },
    });

    const shown = output(console.log);
    expect(shown).toContain('  enctype="multipart/form-data"');
    expect(shown).toContain(
      'Name:\n      <input type="text" name="name" required>',
    );
    expect(shown).toContain('<input type="email" name="email" required>');
    expect(shown).toContain('<input type="number" name="age">');
    expect(shown).toContain('<input type="datetime-local" name="when">');
    expect(shown).toContain('<input type="url" name="site">');
    expect(shown).toContain('<input type="file" name="cv">');
    expect(shown).toContain(
      'Your message:\n      <textarea name="message" required></textarea>\n    </label>\n    <!-- your other',
    );
    expect(shown.match(/name="email"/g)).toHaveLength(1);
  });

  it("keeps the dashboard's email and message beside a form's own fields", async () => {
    await createWith({ phone: { required: true } });

    const shown = output(console.log);
    const order = ['name="phone" required', 'name="email"', 'name="message"'];
    expect(order.map((text) => shown.indexOf(text))).toEqual(
      order.map((text) => shown.indexOf(text)).sort((a, b) => a - b),
    );
    expect(shown).toContain('Phone:');
    expect(shown).toContain(
      'Your email:\n      <input type="email" name="email">',
    );
    expect(shown).toContain('<textarea name="message"></textarea>');
  });

  it('gives the message an input of its own type when its rules name one', async () => {
    await createWith({ message: { type: 'file', required: true } });

    const shown = output(console.log);
    // A textarea couldn't upload it.
    expect(shown).toContain(
      'Your message:\n      <input type="file" name="message" required>',
    );
    expect(shown).not.toContain('<textarea');
    expect(shown).toContain('  enctype="multipart/form-data"');
  });

  it('keeps the message a textarea when its rules say it is text', async () => {
    await createWith({ message: { type: 'text', required: true } });

    expect(output(console.log)).toContain(
      '<textarea name="message" required></textarea>',
    );
  });

  it('adds no enctype without a file field', async () => {
    await createWith({ email: { type: 'email', required: true } });

    expect(output(console.log)).not.toContain('enctype');
  });

  it('escapes a field name that would break the HTML', async () => {
    await createWith({ 'a"b<c>&': {} });

    expect(output(console.log)).toContain(
      '<input type="text" name="a&quot;b&lt;c&gt;&amp;">',
    );
  });

  it('colors the snippet without changing a character of it', async () => {
    // The tests run with colors on: see vitest.config.ts.
    await run(create, { name: 'Contact form' });

    const { url } = made();
    const snippet = websiteSnippet(url);
    const raw = colored();
    // Comments, tag names, attribute names and attribute values.
    expect(raw).toContain(chalk.gray(snippet[0]));
    expect(raw).toContain(`${chalk.gray('<')}${chalk.cyan('form')}`);
    expect(raw).toContain(
      `${chalk.yellow('action')}=${chalk.green(`"${url}"`)}`,
    );
    expect(raw).toContain(`${chalk.gray('</')}${chalk.cyan('label')}`);
    expect(raw).toContain('\u001b[');

    expect(output(console.log)).toContain(
      snippet.map((line) => `  ${line}`).join('\n'),
    );
  });

  it('prints no snippet with --json', async () => {
    const { framed } = answerPrompts();

    await run(create, { name: 'Contact form', json: true });

    expect(JSON.parse(output(console.log))).toEqual({
      form: made(),
      next_steps: nextSteps,
    });
    expect(framed).toEqual([]);
  });
});

describe('forms create, asking', () => {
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
  const marketing: ListedProject = {
    id: 'proj_2pn3r0jq7zz0t',
    name: 'Marketing site',
  };
  const docs: ListedProject = { id: 'proj_docs000000000', name: 'Docs' };

  // The questions, as the stand-in for clack records them.
  const NAME = {
    kind: 'text',
    message: 'Form name',
    placeholder: 'New Form',
  };
  const PROJECT = {
    kind: 'select',
    message: 'Project',
    options: ['Marketing site', 'Docs', 'Default Project', 'New project…'],
  };
  const PROJECT_NAME = {
    kind: 'text',
    message: 'Project name',
    placeholder: 'Default Project',
  };
  const ACCOUNT = {
    kind: 'select',
    message: 'Account',
    options: ['Personal account', 'Acme Agency'],
  };
  const EMAIL = {
    kind: 'text',
    message: 'Email submissions to (optional)',
    placeholder: 'you@example.com, team@example.com',
  };
  const WEBHOOK = {
    kind: 'text',
    message: 'Webhook URL (optional)',
    placeholder: 'https://example.com/hook',
  };
  const APPS = expect.objectContaining({
    kind: 'multiselect',
    message: 'Apps to connect (optional)',
  });
  const REDIRECT = {
    kind: 'text',
    message: 'Redirect after submitting (optional)',
    placeholder: 'https://example.com/thanks',
  };
  const RECAPTCHA = {
    kind: 'select',
    message: 'reCAPTCHA',
    options: ['On', 'Off'],
  };
  const CONTENTS = [EMAIL, WEBHOOK, APPS, REDIRECT, RECAPTCHA];

  // Puts the accounts and projects the questions list into Formspree.
  const seed = ({
    accounts = [account],
    projects = [marketing, docs],
  }: {
    accounts?: Account[];
    projects?: ListedProject[];
  }) => {
    formspree.accounts = accounts;
    formspree.projects = projects.map((listed) => ({
      kind: 'dashboard',
      timezone: null,
      domain_whitelist: null,
      ...listed,
    }));
  };

  beforeEach(() => {
    formspree.nextSteps = nextSteps;
    setTTY(true);
  });

  it('asks for every value when no option is given', async () => {
    seed({});
    const { asked, framed, intro, outro, spinner } = answerPrompts([
      'Contact form',
      'Docs',
      'team@acme.example, sales@acme.example',
      'https://hooks.example/formspree',
      ['Slack', 'Mailchimp'],
      'https://acme.example/thanks',
      'Off',
    ]);

    await run(create, {});

    expect(intro).toHaveBeenCalledWith('New form', expect.anything());
    // The banner heads the questions, on stderr with them.
    expect(bannerAt(output(console.error).split('\n'))).toBe(1);
    expect(bannerAt(output(console.log).split('\n'))).toBe(-1);
    expect(asked).toEqual([NAME, PROJECT, ...CONTENTS]);
    expect(operations()).toEqual([
      'listAccounts',
      'listProjects',
      'createForm',
    ]);
    expect(createdBody()).toEqual({
      name: 'Contact form',
      redirect: 'https://acme.example/thanks',
      captcha: null,
      actions: [
        { type: 'email', to: ['team@acme.example', 'sales@acme.example'] },
        { type: 'webhook', url: 'https://hooks.example/formspree' },
        { app: 'slack' },
        { app: 'mailchimp' },
      ],
      project_id: 'proj_docs000000000',
    });
    expect(spinner.start).toHaveBeenCalledWith('Creating the form');
    // The spinner leaves no line of its own: the note says it was created.
    expect(spinner.clear).toHaveBeenCalledTimes(1);
    expect(spinner.stop).not.toHaveBeenCalled();
    expect(framed.map(({ kind, title }) => `${kind}: ${title}`)).toEqual([
      `note: Form created: Contact form (${made().id})`,
      'box: Next steps',
    ]);
    // The note is joined to the questions, which end under it.
    expect(framed[0]?.guide).toBe(true);
    expect(outro).toHaveBeenCalledWith(
      'Add it to your site with the HTML below.',
      expect.anything(),
    );
    // Said once, then the HTML with nothing around it.
    const shown = output(console.log);
    expect(shown.match(/Form created/g)).toHaveLength(1);
    expect(shown).toContain('  <form');
    expect(shown).toContain('Code examples');
  });

  it('stops the spinner with an error when the form is not created', async () => {
    seed({ projects: [] });
    formspree.fail(
      'createForm',
      new Refused(403, problem(403, "The plan doesn't include this.")),
    );
    const { outro, spinner } = answerPrompts([]);

    await run(create, {});

    expect(spinner.error).toHaveBeenCalledWith('The form was not created');
    expect(spinner.stop).not.toHaveBeenCalled();
    expect(outro).not.toHaveBeenCalled();
    expect(output(console.error)).toContain(
      "The plan doesn't include this. (403)",
    );
    expect(process.exitCode).toBe(1);
  });

  it('asks again for an email address or URL the API would refuse', async () => {
    seed({});
    const { asked } = answerPrompts([
      '',
      '',
      'not-an-address',
      'team@acme.example',
      'hooks.example/formspree',
      'https://hooks.example/formspree',
      [],
      'ftp://acme.example/thanks',
      'https://acme.example/thanks',
    ]);

    await run(create, {});

    // The stand-in asks again within the one question, as clack does.
    expect(asked).toEqual([NAME, PROJECT, ...CONTENTS]);
    expect(createdBody()).toEqual({
      captcha: null,
      name: 'New Form',
      redirect: 'https://acme.example/thanks',
      actions: [
        { type: 'email', to: ['team@acme.example'] },
        { type: 'webhook', url: 'https://hooks.example/formspree' },
      ],
    });
  });

  it('sends the default name, with reCAPTCHA off, when every question is left as it is', async () => {
    seed({});
    answerPrompts([]);

    await run(create, {});

    expect(createdBody()).toEqual({ name: 'New Form', captcha: null });
    expect(process.exitCode).toBeUndefined();
  });

  it('skips the name question when the name was given', async () => {
    seed({});
    const { asked } = answerPrompts([]);

    await run(create, { name: 'Contact form' });

    expect(asked).toEqual([PROJECT, ...CONTENTS]);
    expect(createdBody()).toEqual({ name: 'Contact form', captcha: null });
  });

  it('asks for a name, and insists on one, when a new project is picked', async () => {
    seed({});
    const { asked } = answerPrompts([
      '',
      'New project…',
      '  ',
      'Landing pages',
    ]);

    await run(create, {});

    expect(asked.slice(0, 3)).toEqual([
      NAME,
      PROJECT,
      { kind: 'text', message: 'Project name' },
    ]);
    expect(createdBody()).toEqual({
      captcha: null,
      name: 'New Form',
      project: 'Landing pages',
    });
  });

  it('offers the default project once, starting on it when it exists', async () => {
    const standing = { id: 'proj_default000000', name: 'Default Project' };
    seed({ projects: [marketing, standing] });
    const { asked } = answerPrompts([]);

    await run(create, {});

    expect(asked[1]?.options).toEqual([
      'Marketing site',
      'Default Project',
      'New project…',
    ]);
    expect(createdBody()).toEqual({
      captcha: null,
      name: 'New Form',
      project_id: 'proj_default000000',
    });
  });

  it("asks for a project's name when there are none to pick from", async () => {
    seed({ projects: [] });
    const { asked } = answerPrompts(['', 'Landing pages']);

    await run(create, {});

    expect(asked[1]).toEqual(PROJECT_NAME);
    expect(createdBody()).toEqual({
      captcha: null,
      name: 'New Form',
      project: 'Landing pages',
    });
  });

  it('still asks when the login cannot list projects', async () => {
    seed({});
    formspree.fail(
      'listProjects',
      new Refused(403, problem(403, 'This key lacks projects:read.')),
    );
    const { asked } = answerPrompts(['Contact form']);

    await run(create, {});

    expect(asked[1]).toEqual(PROJECT_NAME);
    expect(createdBody()).toEqual({ name: 'Contact form', captcha: null });
    expect(output(console.error)).not.toContain('projects:read');
    expect(process.exitCode).toBeUndefined();
  });

  it('asks which account when there are several and no existing project is picked', async () => {
    seed({ accounts: [personal, account] });
    const { asked } = answerPrompts(['', 'Default Project', 'Acme Agency']);

    await run(create, {});

    expect(asked).toEqual([NAME, PROJECT, ACCOUNT, ...CONTENTS]);
    expect(createdBody()).toEqual({
      captcha: null,
      name: 'New Form',
      account_id: 'acct_7d3f9a2c8e1b4f6a0c55',
    });
  });

  it('asks for no account when an existing project is picked', async () => {
    seed({ accounts: [personal, account] });
    const { asked } = answerPrompts(['', 'Marketing site']);

    await run(create, {});

    expect(asked).toEqual([NAME, PROJECT, ...CONTENTS]);
    expect(createdBody()).toEqual({
      captcha: null,
      name: 'New Form',
      project_id: 'proj_2pn3r0jq7zz0t',
    });
  });

  it('lists the apps to tick by name, and sends the ids of the ones ticked', async () => {
    seed({});
    const { asked } = answerPrompts([
      '',
      '',
      '',
      '',
      ['GitHub', 'Google Sheets'],
    ]);

    await run(create, {});

    // Each app is listed by the name people know it by, not the API's id.
    const apps = asked.find((question) => question.kind === 'multiselect');
    expect(apps?.options).toHaveLength(25);
    expect(apps?.options?.slice(0, 4)).toEqual([
      'ActiveCampaign',
      'Airtable',
      'Asana',
      'Constant Contact',
    ]);
    expect(apps?.options).toContain('Zendesk');
    expect(apps?.options).not.toContain('googlesheets');
    expect(createdBody()).toEqual({
      captcha: null,
      name: 'New Form',
      actions: [{ app: 'github' }, { app: 'googlesheets' }],
    });
  });

  it.each([
    ['On', { type: 'recaptcha' }],
    ['Off', null],
  ])('turns reCAPTCHA %s', async (choice, captcha) => {
    seed({});
    answerPrompts(['', '', '', '', [], '', choice]);

    await run(create, {});

    expect(createdBody()).toEqual({ name: 'New Form', captcha });
  });

  it('asks for the rest when --project says where the form goes', async () => {
    seed({ accounts: [personal, account] });
    const { asked } = answerPrompts(['Contact form', 'team@acme.example']);

    await run(create, { project: 'proj_2pn3r0jq7zz0t' });

    expect(asked).toEqual([NAME, ...CONTENTS]);
    // Nothing to pick from, so the projects aren't listed.
    expect(operations()).toEqual(['listAccounts', 'createForm']);
    expect(createdBody()).toEqual({
      captcha: null,
      name: 'Contact form',
      actions: [{ type: 'email', to: ['team@acme.example'] }],
      project_id: 'proj_2pn3r0jq7zz0t',
    });
  });

  it('asks for the account, not the project, when --project-name is given', async () => {
    seed({ accounts: [personal, account] });
    const { asked } = answerPrompts(['', 'Acme Agency']);

    await run(create, { projectName: 'Landing pages' });

    expect(asked).toEqual([NAME, ACCOUNT, ...CONTENTS]);
    expect(createdBody()).toEqual({
      captcha: null,
      name: 'New Form',
      project: 'Landing pages',
      account_id: 'acct_7d3f9a2c8e1b4f6a0c55',
    });
  });

  describe('with --account', () => {
    const theirs = { ...marketing, account_id: account.id };
    const mine = { ...docs, account_id: personal.id };

    it("lists only that account's projects, and sends a picked one alone", async () => {
      seed({ accounts: [personal, account], projects: [mine, theirs] });
      const { asked } = answerPrompts(['', 'Marketing site']);

      await run(create, { account: account.id });

      expect(asked[1]?.options).toEqual([
        'Marketing site',
        'Default Project',
        'New project…',
      ]);
      expect(asked).toHaveLength(7);
      // The API takes a project or an account, not both.
      expect(createdBody()).toEqual({
        captcha: null,
        name: 'New Form',
        project_id: 'proj_2pn3r0jq7zz0t',
      });
    });

    it('asks for no account, and sends the one given', async () => {
      seed({ accounts: [personal, account], projects: [mine, theirs] });
      const { asked } = answerPrompts([]);

      await run(create, { account: account.id });

      expect(asked.map((question) => question.message)).not.toContain(
        'Account',
      );
      expect(createdBody()).toEqual({
        captcha: null,
        name: 'New Form',
        account_id: account.id,
      });
    });
  });

  it('creates nothing when the questions are abandoned', async () => {
    seed({});
    const { cancel, spinner } = answerPrompts(['Contact form', CTRL_C]);

    await run(create, {});

    expect(formspree.sent('createForm')).toEqual([]);
    expect(formspree.forms).toEqual([]);
    expect(cancel).toHaveBeenCalledWith(
      'Cancelled. Nothing was changed.',
      expect.anything(),
    );
    expect(spinner.start).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(130);
  });

  it.each([
    ['an option is given', () => ({ email: ['team@acme.example'] })],
    ['--from is given', () => ({ from: jsonFile({ name: 'From the file' }) })],
    ['--no-interactive is given', () => ({ interactive: false })],
    ['--json is given', () => ({ json: true })],
  ])('asks nothing when %s', async (_case, args) => {
    seed({});
    const { asked } = answerPrompts([]);

    await run(create, args());

    expect(asked).toEqual([]);
    expect(operations()).toEqual(['createForm']);
  });

  it('asks nothing when nobody is at a terminal', async () => {
    seed({});
    setTTY(false);
    const { asked } = answerPrompts([]);

    await run(create, {});

    expect(asked).toEqual([]);
    expect(bannerAt(output(console.error).split('\n'))).toBe(-1);
    expect(operations()).toEqual(['createForm']);
    expect(createdBody()).toEqual({});
  });

  it('asks nothing about the form when there is no login to ask on behalf of', async () => {
    formspree.fail('listAccounts', new api.LoginRequired());
    const { asked } = answerPrompts([]);

    await run(create, {});

    expect(asked).toEqual([]);
    expect(operations()).toEqual(['listAccounts']);
    expect(output(console.error)).toContain('formspree login');
    expect(process.exitCode).toBe(4);
  });
});

describe('forms update', () => {
  beforeEach(() => {
    formspree.forms = [form];
  });

  it('sends only what the flags name', async () => {
    await run(update, {
      form: 'xyzabcde',
      name: 'Renamed',
      webhook: 'https://hooks.example/formspree',
    });

    expect(formspree.calls).toEqual([
      {
        operation: 'updateForm',
        args: [
          'xyzabcde',
          {
            name: 'Renamed',
            actions: [
              { type: 'webhook', url: 'https://hooks.example/formspree' },
            ],
          },
        ],
      },
    ]);
    expect(formspree.forms[0]?.name).toBe('Renamed');
    expect(output(console.log)).toContain(
      'Form updated: Renamed (form_2pn3z4prqzza1)',
    );
  });

  it('refuses to send a change that changes nothing', async () => {
    await run(update, { form: 'xyzabcde' });

    expect(formspree.calls).toEqual([]);
    expect(output(console.error)).toContain('Nothing to change');
    expect(process.exitCode).toBe(2);
  });
});

describe('forms delete', () => {
  beforeEach(() => {
    formspree.forms = [form];
  });

  it('deletes with --yes', async () => {
    await run(del, { form: 'xyzabcde', yes: true });

    expect(formspree.calls).toEqual([
      { operation: 'deleteForm', args: ['xyzabcde'] },
    ]);
    expect(formspree.forms).toEqual([]);
    expect(output(console.log)).toContain('Form deleted: xyzabcde');
    expect(process.exitCode).toBeUndefined();
  });

  it('refuses without --yes when nobody can confirm', async () => {
    setTTY(false);

    await run(del, { form: 'xyzabcde' });

    expect(formspree.calls).toEqual([]);
    expect(output(console.error)).toContain('--yes');
    expect(process.exitCode).toBe(2);
  });

  it('deletes once the prompt is answered yes', async () => {
    setTTY(true);
    const { asked } = answerPrompts([true]);

    await run(del, { form: 'xyzabcde' });

    expect(asked).toEqual([
      {
        kind: 'confirm',
        message: 'Delete form xyzabcde and its submissions?',
      },
    ]);
    expect(operations()).toEqual(['deleteForm']);
    expect(formspree.forms).toEqual([]);
    expect(output(console.log)).toContain('Form deleted: xyzabcde');
  });

  it.each([
    ['answered no', [false]],
    ['left at its default', []],
  ])('deletes nothing when the prompt is %s', async (_case, answers) => {
    setTTY(true);
    answerPrompts(answers);

    await run(del, { form: 'xyzabcde' });

    expect(formspree.calls).toEqual([]);
    expect(formspree.forms).toEqual([form]);
    expect(output(console.log)).toContain('Nothing deleted');
    expect(process.exitCode).toBeUndefined();
  });

  it('deletes nothing when the prompt is abandoned with Ctrl+C', async () => {
    setTTY(true);
    const { cancel } = answerPrompts([CTRL_C]);

    await run(del, { form: 'xyzabcde' });

    expect(formspree.calls).toEqual([]);
    expect(formspree.forms).toEqual([form]);
    expect(cancel).toHaveBeenCalledWith(
      'Cancelled. Nothing was changed.',
      expect.anything(),
    );
    expect(process.exitCode).toBe(130);
  });

  describe('with no form named', () => {
    const PICKER = {
      kind: 'select',
      message: 'Form to delete',
      options: ['Contact form', 'Newsletter'],
    };

    beforeEach(() => {
      formspree.forms = [form, other];
      setTTY(true);
    });

    it('lists the forms to pick from, then asks before deleting', async () => {
      const { asked } = answerPrompts(['Newsletter', true]);

      await run(del, {});

      // The form's id is grayed in the question; the words are what count.
      expect(
        asked.map((question) => ({
          ...question,
          message: plain(question.message),
        })),
      ).toEqual([
        PICKER,
        {
          kind: 'confirm',
          message:
            'Delete form Newsletter (form_8kq4m7wvxh3c9) and its submissions?',
        },
      ]);
      expect(formspree.calls).toEqual([
        { operation: 'listForms', args: [] },
        { operation: 'deleteForm', args: ['form_8kq4m7wvxh3c9'] },
      ]);
      expect(formspree.forms).toEqual([form]);
      expect(output(console.log)).toContain(
        'Form deleted: Newsletter (form_8kq4m7wvxh3c9)',
      );
      // One question and a confirmation aren't a form: no banner.
      expect(bannerAt(output(console.error).split('\n'))).toBe(-1);
    });

    it('deletes nothing when the confirmation is declined', async () => {
      answerPrompts(['Newsletter', false]);

      await run(del, {});

      expect(operations()).toEqual(['listForms']);
      expect(formspree.forms).toEqual([form, other]);
      expect(output(console.log)).toContain('Nothing deleted');
    });

    it('deletes the picked form without asking again, with --yes', async () => {
      const { asked } = answerPrompts(['Contact form']);

      await run(del, { yes: true });

      expect(asked).toEqual([PICKER]);
      expect(formspree.calls[1]).toEqual({
        operation: 'deleteForm',
        args: ['form_2pn3z4prqzza1'],
      });
      expect(formspree.forms).toEqual([other]);
    });

    it('deletes nothing when the picker is abandoned', async () => {
      const { cancel } = answerPrompts([CTRL_C]);

      await run(del, {});

      expect(operations()).toEqual(['listForms']);
      expect(cancel).toHaveBeenCalled();
      expect(process.exitCode).toBe(130);
    });

    it('says so when there are no forms to pick from', async () => {
      formspree.forms = [];
      const { asked } = answerPrompts([]);

      await run(del, {});

      expect(asked).toEqual([]);
      expect(operations()).toEqual(['listForms']);
      expect(output(console.log)).toContain('No forms to delete');
      expect(process.exitCode).toBeUndefined();
    });

    it('reports why the forms could not be listed, and deletes nothing', async () => {
      formspree.fail(
        'listForms',
        new Refused(403, problem(403, 'This key lacks project.forms:read.')),
      );
      const { asked } = answerPrompts([]);

      await run(del, {});

      expect(asked).toEqual([]);
      expect(operations()).toEqual(['listForms']);
      expect(output(console.error)).toContain(
        'This key lacks project.forms:read. (403)',
      );
      expect(process.exitCode).toBe(1);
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
      expect(output(console.error)).toContain('formspree forms delete <form>');
      expect(process.exitCode).toBe(2);
    });

    it('says so as JSON with --json, with how to find the id', async () => {
      const { asked } = answerPrompts([]);

      await run(del, { json: true });

      expect(asked).toEqual([]);
      expect(formspree.calls).toEqual([]);
      expect(JSON.parse(output(console.log))).toEqual({
        ok: false,
        error: {
          code: 'MISSING_ARGUMENT',
          message: 'Say which form to delete: formspree forms delete <form>',
        },
        detail: 'Say which form to delete: formspree forms delete <form>',
        retryable: false,
        next_steps: [
          {
            step: 'list_forms',
            detail: 'List the forms to find the one to delete, by its id.',
            command: 'formspree forms list --json',
          },
        ],
      });
      expect(console.error).not.toHaveBeenCalled();
      expect(process.exitCode).toBe(2);
    });
  });

  it('reports a form that is not there', async () => {
    await run(del, { form: 'nope', yes: true });

    expect(output(console.error)).toContain('Nothing with that id exists.');
    expect(output(console.log)).not.toContain('Form deleted');
    expect(formspree.forms).toEqual([form]);
    expect(process.exitCode).toBe(3);
  });
});

describe('forms validate', () => {
  const invalid = {
    valid: false,
    errors: [
      { field: 'email', message: 'Should be an email', code: 'TYPE_EMAIL' },
    ],
  };

  beforeEach(() => {
    formspree.forms = [form];
  });

  // That it sends no credential is the HTTP adapter's: see
  // test/formspree/http.test.ts.
  it('builds the submission from the name=value pairs', async () => {
    await run(validate, {
      form: 'xyzabcde',
      fields: [
        'email=ada@example.com',
        'message=a=b',
        'tag=1',
        'tag=2',
        'empty=',
      ],
    });

    expect(formspree.calls).toEqual([
      {
        operation: 'validateSubmission',
        args: [
          'xyzabcde',
          {
            email: 'ada@example.com',
            message: 'a=b',
            tag: ['1', '2'],
            empty: '',
          },
        ],
      },
    ]);
    expect(output(console.log)).toContain('The submission is valid');
    expect(process.exitCode).toBeUndefined();
  });

  it('lists the errors and fails when the submission is not valid', async () => {
    formspree.validation = invalid;

    await run(validate, { form: 'xyzabcde', fields: ['email=nope'] });

    const shown = output(console.error);
    expect(shown).toContain('The submission is not valid');
    expect(shown).toContain('email: Should be an email');
    expect(process.exitCode).toBe(1);
  });

  it('prints the result as JSON with --json, and still fails', async () => {
    formspree.validation = invalid;

    await run(validate, { form: 'xyzabcde', fields: [], json: true });

    expect(JSON.parse(output(console.log))).toEqual(invalid);
    expect(process.exitCode).toBe(1);
  });

  it('takes the submission from --from, with pairs set over it', async () => {
    const from = jsonFile({ email: 'file@example.com', age: 30 });

    await run(validate, {
      form: 'xyzabcde',
      from,
      fields: ['email=pair@example.com'],
    });

    expect(formspree.sent('validateSubmission')[0]?.[1]).toEqual({
      email: 'pair@example.com',
      age: 30,
    });
  });

  it('sends a field named like an Object.prototype member as it was given', async () => {
    await run(validate, {
      form: 'xyzabcde',
      fields: [
        'constructor=x',
        'toString=y',
        '__proto__=z',
        'hasOwnProperty=1',
        'hasOwnProperty=2',
      ],
    });

    expect(JSON.stringify(formspree.sent('validateSubmission')[0]?.[1])).toBe(
      JSON.stringify({
        constructor: 'x',
        toString: 'y',
        ['__proto__']: 'z',
        hasOwnProperty: ['1', '2'],
      }),
    );
  });

  it.each(['email', '=value'])('refuses the pair "%s"', async (pair) => {
    await run(validate, { form: 'xyzabcde', fields: [pair] });

    expect(formspree.calls).toEqual([]);
    expect(output(console.error)).toContain('is not a name=value pair');
    expect(process.exitCode).toBe(2);
  });

  it('reports a form that is not there', async () => {
    await run(validate, { form: 'nope', fields: [] });

    expect(output(console.error)).toContain('Nothing with that id exists.');
    expect(process.exitCode).toBe(3);
  });
});
