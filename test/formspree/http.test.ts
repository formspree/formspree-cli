import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../src/api.ts';
import * as browser from '../../src/browser.ts';
import type { Formspree } from '../../src/formspree.ts';
import {
  optional,
  Refused,
  RequestFailed,
  Stopped,
} from '../../src/formspree.ts';
import { connect } from '../../src/formspree/http.ts';
import { Cancelled } from '../../src/prompt.ts';
import { sleep } from '../../src/util.ts';
import { CTRL_C, answerPrompts, setTTY, unsetTTY } from '../helpers/clack.ts';
import {
  deviceResponse,
  oauthError,
  output,
  response,
  tokenResponse,
  useTempConfigDir,
} from '../helpers/oauth.ts';
import {
  ENDPOINT,
  answer,
  headers,
  login,
  post,
  problem,
  request,
  requests,
} from '../helpers/v1.ts';

vi.mock('axios');
vi.mock('@clack/prompts', () => import('../helpers/clack.ts'));
vi.mock('../../src/browser.ts', () => ({
  available: vi.fn(() => false),
  open: vi.fn(),
}));
vi.mock('../../src/util.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/util.ts')>()),
  sleep: vi.fn(),
}));

const project = { id: 'proj_2pn3r0jq7zz0t', name: 'Marketing site' };

let credentialsFile: string;

beforeEach(() => {
  credentialsFile = useTempConfigDir();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.mocked(browser.available).mockReset().mockReturnValue(false);
  vi.mocked(browser.open).mockReset().mockResolvedValue(true);
  process.exitCode = undefined;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  request.mockReset();
  post.mockReset();
  unsetTTY();
  process.exitCode = undefined;
});

describe('each operation', () => {
  type Case = [
    name: string,
    send: (formspree: Formspree) => Promise<unknown>,
    sent: Record<string, unknown>,
  ];

  const since = new Date('2026-12-01T00:00:00Z');
  const until = new Date('2026-12-08T00:00:00Z');

  const cases: Case[] = [
    [
      'listAccounts',
      (f) => f.listAccounts(),
      { method: 'get', url: '/api/v1/accounts' },
    ],
    [
      'listProjects',
      (f) => f.listProjects(),
      { method: 'get', url: '/api/v1/projects' },
    ],
    [
      'listProjects in an account',
      (f) => f.listProjects({ account: 'acct_1' }),
      {
        method: 'get',
        url: '/api/v1/projects',
        params: { account_id: 'acct_1' },
      },
    ],
    [
      'getProject',
      (f) => f.getProject('proj_1'),
      { method: 'get', url: '/api/v1/projects/proj_1' },
    ],
    [
      'createProject',
      (f) => f.createProject({ name: 'Docs' }),
      { method: 'post', url: '/api/v1/projects', data: { name: 'Docs' } },
    ],
    [
      'updateProject',
      (f) => f.updateProject('proj_1', { name: 'Docs' }),
      {
        method: 'patch',
        url: '/api/v1/projects/proj_1',
        data: { name: 'Docs' },
      },
    ],
    [
      'deleteProject',
      (f) => f.deleteProject('proj_1'),
      { method: 'delete', url: '/api/v1/projects/proj_1' },
    ],
    [
      'listForms',
      (f) => f.listForms(),
      { method: 'get', url: '/api/v1/forms' },
    ],
    [
      'listForms in a project',
      (f) => f.listForms({ project: 'proj_1' }),
      { method: 'get', url: '/api/v1/forms', params: { project_id: 'proj_1' } },
    ],
    [
      'getForm',
      (f) => f.getForm('form_1'),
      { method: 'get', url: '/api/v1/forms/form_1' },
    ],
    [
      'createForm',
      (f) => f.createForm({ name: 'Contact', project_id: 'proj_1' }),
      {
        method: 'post',
        url: '/api/v1/forms',
        data: { name: 'Contact', project_id: 'proj_1' },
      },
    ],
    [
      'updateForm',
      (f) => f.updateForm('form_1', { name: 'Contact' }),
      {
        method: 'patch',
        url: '/api/v1/forms/form_1',
        data: { name: 'Contact' },
      },
    ],
    [
      'deleteForm',
      (f) => f.deleteForm('form_1'),
      { method: 'delete', url: '/api/v1/forms/form_1' },
    ],
    [
      'validateSubmission',
      (f) => f.validateSubmission('xyzabcde', { email: 'ada@example.com' }),
      {
        method: 'post',
        url: '/api/v1/forms/xyzabcde/validate',
        data: { email: 'ada@example.com' },
      },
    ],
    [
      'listSubmissions',
      (f) => f.listSubmissions({ form: 'form_1', limit: 20, content: true }),
      {
        method: 'get',
        url: '/api/v1/submissions',
        params: { form_id: 'form_1', limit: '20' },
      },
    ],
    [
      'listSubmissions, a later page without content, in a date window',
      (f) =>
        f.listSubmissions({
          form: 'form_1',
          limit: 5,
          cursor: 'c2',
          content: false,
          after: since,
          before: until,
        }),
      {
        method: 'get',
        url: '/api/v1/submissions',
        params: {
          form_id: 'form_1',
          limit: '5',
          cursor: 'c2',
          exclude: 'content',
          created_after: '2026-12-01T00:00:00.000Z',
          created_before: '2026-12-08T00:00:00.000Z',
        },
      },
    ],
    [
      'getSubmission',
      (f) => f.getSubmission('sub_1'),
      { method: 'get', url: '/api/v1/submissions/sub_1' },
    ],
    [
      'deleteSubmission',
      (f) => f.deleteSubmission('sub_1'),
      { method: 'delete', url: '/api/v1/submissions/sub_1' },
    ],
    [
      'exportSubmissions',
      (f) => f.exportSubmissions({ form: 'form_1', format: 'csv' }),
      {
        method: 'post',
        url: '/api/v1/exports',
        data: { form_id: 'form_1', format: 'csv' },
      },
    ],
    [
      'getExport',
      (f) => f.getExport('exp_1'),
      { method: 'get', url: '/api/v1/exports/exp_1' },
    ],
  ];

  it.each(cases)('%s sends its route', async (_, send, sent) => {
    login(credentialsFile);
    answer(200, {});

    await send(connect({}));

    expect(requests()).toEqual([{ ...sent, url: `${ENDPOINT}${sent.url}` }]);
  });

  it('resolves with the API body as it came', async () => {
    login(credentialsFile);
    const body = { projects: [project], links: { self: 'x' } };
    answer(200, body);

    await expect(connect({}).listProjects()).resolves.toEqual(body);
  });

  it('sends the stored login', async () => {
    login(credentialsFile);
    answer(200, { forms: [] });

    await connect({}).listForms();

    expect(headers().Authorization).toBe('Bearer fso_access_0');
  });

  it('sends an API key in place of the login', async () => {
    answer(200, { forms: [] });

    await connect({ key: 'fsk_1' }).listForms();

    expect(headers().Authorization).toBe('Bearer fsk_1');
  });

  it('sends the API key from FORMSPREE_API_KEY in place of the login', async () => {
    vi.stubEnv('FORMSPREE_API_KEY', 'fsk_from_env');
    answer(200, { forms: [] });

    await connect({}).listForms();

    expect(headers().Authorization).toBe('Bearer fsk_from_env');
  });

  it('validates a submission with no credential, and needs no login', async () => {
    answer(200, { valid: true, errors: [] });

    await expect(
      connect({}).validateSubmission('xyzabcde', {}),
    ).resolves.toEqual({ valid: true, errors: [] });
    expect(headers().Authorization).toBeUndefined();
  });

  it('puts an id into the path as one segment', async () => {
    login(credentialsFile);
    answer(200, {});

    await connect({}).getForm('../accounts?x=1');

    expect(requests()[0]?.url).toBe(
      `${ENDPOINT}/api/v1/forms/..%2Faccounts%3Fx%3D1`,
    );
  });

  describe('a create', () => {
    it('sends the idempotency key, and says when the answer is a replay', async () => {
      login(credentialsFile);
      answer(
        201,
        { form: { id: 'form_1' } },
        { 'idempotent-replayed': 'true' },
      );

      const created = await connect({}).createForm(
        { name: 'Contact' },
        { idempotencyKey: 'k-1' },
      );

      expect(headers()['Idempotency-Key']).toBe('k-1');
      expect(created).toEqual({
        body: { form: { id: 'form_1' } },
        replayed: true,
      });
    });

    it('sends no idempotency key unless given one', async () => {
      login(credentialsFile);
      answer(201, { project: { id: 'proj_1' } });

      const created = await connect({}).createProject({});

      expect(headers()['Idempotency-Key']).toBeUndefined();
      expect(created.replayed).toBe(false);
    });
  });

  it('rejects with Refused, naming the problem, when the API says no', async () => {
    login(credentialsFile);
    const body = problem(409, 'The project has forms.', {
      type: 'https://help.formspree.io/problems/project-not-empty',
      retryable: true,
    });
    answer(409, body);

    const error = await connect({})
      .deleteProject('proj_1')
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(Refused);
    expect(error).toMatchObject({
      status: 409,
      problem: 'project-not-empty',
      retryable: true,
      body,
    });
  });

  it('rejects with Refused for an answer with no problem in it', async () => {
    login(credentialsFile);
    answer(502, '<html>Bad gateway</html>');

    const error = await connect({})
      .listForms()
      .catch((e: unknown) => e);

    expect(error).toMatchObject({
      status: 502,
      problem: undefined,
      retryable: false,
    });
  });

  it('rejects with RequestFailed when no answer comes back', async () => {
    login(credentialsFile);
    const cause = Object.assign(new Error('connect ECONNREFUSED'), {
      code: 'ECONNREFUSED',
    });
    request.mockRejectedValue(cause);

    const error = await connect({})
      .listForms()
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(RequestFailed);
    expect(error).toMatchObject({ endpoint: ENDPOINT, cause });
  });

  it('rejects with InvalidKey for an API key the server refuses', async () => {
    answer(401, problem(401, 'This API key was revoked.'));

    await expect(connect({ key: 'fsk_revoked' }).listForms()).rejects.toThrow(
      api.InvalidKey,
    );
  });
});

describe('the note about the server', () => {
  const REVIEW = 'https://review.formspree.io';

  beforeEach(() => {
    vi.stubEnv('FORMSPREE_API_URL', REVIEW);
    fs.writeFileSync(
      credentialsFile,
      JSON.stringify({
        [REVIEW]: {
          client_id: 'cli-client',
          access_token: 'fso_access_0',
          refresh_token: 'fso_refresh_0',
          expires_at: Date.now() + 60 * 60 * 1000,
          scope: 'projects:write',
        },
      }),
    );
    answer(200, { forms: [] });
  });

  it('goes to stderr once per command, however many requests it sends', async () => {
    const formspree = connect({});

    await formspree.listForms();
    await formspree.listForms();

    const notes = output(console.error)
      .split('\n')
      .filter((line) => line.includes('FORMSPREE_API_URL'));
    expect(notes).toEqual([`Using ${REVIEW} (FORMSPREE_API_URL)`]);
    expect(output(console.log)).toBe('');
  });

  it('is left out for formspree.io', async () => {
    vi.unstubAllEnvs();
    login(credentialsFile);

    await connect({}).listForms();

    expect(output(console.error)).not.toContain('FORMSPREE_API_URL');
  });
});

describe('a command that finds no login, in a terminal', () => {
  const QUESTION = { kind: 'confirm', message: 'Not logged in. Log in now?' };
  const LINK = 'https://formspree.io/device?user_code=WDJB-MJHT';
  const listed = { projects: [project] };

  /**
   * Answers the login's requests: the device code, then each poll for a
   * token with `token`. A refresh of a stored login is refused.
   */
  const serveLogin = (token = () => tokenResponse()) => {
    post.mockImplementation((url, body) => {
      if (url.endsWith('/oauth/device')) return deviceResponse();
      const grant = new URLSearchParams(body).get('grant_type');
      return grant === 'refresh_token' ? oauthError('invalid_grant') : token();
    });
  };

  beforeEach(() => {
    vi.stubEnv('FORMSPREE_CLIENT_ID', 'cli-client');
    setTTY(true);
    vi.mocked(sleep).mockReset();
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    answer(200, listed);
  });

  it('offers to log in, then sends the request with the new login', async () => {
    serveLogin();
    const { asked } = answerPrompts([true]);

    await expect(connect({}).listProjects()).resolves.toEqual(listed);

    expect(asked).toEqual([QUESTION]);
    expect(requests()).toEqual([
      { method: 'get', url: `${ENDPOINT}/api/v1/projects` },
    ]);
    expect(headers().Authorization).toBe('Bearer fso_access_1');
  });

  it('logs in when the question is left at its default', async () => {
    serveLogin();
    answerPrompts([]);

    await expect(connect({}).listProjects()).resolves.toEqual(listed);
  });

  it("keeps the login's lines on stderr, off the command's output", async () => {
    serveLogin();
    answerPrompts([true]);

    await connect({}).listProjects();

    expect(output(console.error)).toContain(LINK);
    expect(output(console.error)).toContain('Logged in');
    expect(output(console.log)).toBe('');
  });

  it('opens the login link in the browser, where there is one', async () => {
    vi.mocked(browser.available).mockReturnValue(true);
    serveLogin();
    answerPrompts([true]);

    await connect({}).listProjects();

    expect(browser.open).toHaveBeenCalledWith(LINK);
    // The login talks on stderr here, so that's the terminal that's checked.
    expect(browser.available).toHaveBeenCalledWith(process.stderr);
  });

  it('stops, saying how to log in later, when the offer is turned down', async () => {
    vi.mocked(browser.available).mockReturnValue(true);
    serveLogin();
    answerPrompts([false]);

    await expect(connect({}).listProjects()).rejects.toThrow(Stopped);

    expect(post).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    expect(browser.open).not.toHaveBeenCalled();
    expect(output(console.error)).toContain('Not logged in');
    expect(output(console.error)).toContain('formspree login');
    expect(process.exitCode).toBe(4);
  });

  it('stops on Ctrl+C', async () => {
    serveLogin();
    const { cancel } = answerPrompts([CTRL_C]);

    await expect(connect({}).listProjects()).rejects.toThrow(Cancelled);

    expect(post).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalled();
  });

  it('stops when the login is denied in the browser, and says only that', async () => {
    serveLogin(() => oauthError('access_denied'));
    answerPrompts([true]);

    await expect(connect({}).listProjects()).rejects.toThrow(Stopped);

    expect(request).not.toHaveBeenCalled();
    expect(output(console.error)).toContain('Login was denied in the browser');
    expect(output(console.error)).not.toContain('formspree login');
  });

  it('offers again for a login that has expired or was revoked', async () => {
    login(credentialsFile);
    // The stored token is refused, and so is refreshing it.
    request.mockImplementation((config) =>
      config.headers.Authorization === 'Bearer fso_access_0'
        ? response(401, problem(401, 'Token expired.'))
        : response(200, listed),
    );
    serveLogin();
    const { asked } = answerPrompts([true]);

    await expect(connect({}).listProjects()).resolves.toEqual(listed);

    expect(asked).toEqual([
      {
        kind: 'confirm',
        message: 'Your login has expired or was revoked. Log in now?',
      },
    ]);
  });

  it('asks on the first request, even one the command could do without', async () => {
    serveLogin();
    answer(200, { project });
    const { asked } = answerPrompts([true]);

    await expect(optional(connect({}).getProject(project.id))).resolves.toEqual(
      { project },
    );

    expect(asked).toEqual([QUESTION]);
  });

  it('ends the command when the offer on a request it could do without is turned down', async () => {
    serveLogin();
    answerPrompts([false]);

    await expect(optional(connect({}).getProject(project.id))).rejects.toThrow(
      Stopped,
    );
  });

  it('asks on the first request only', async () => {
    login(credentialsFile);
    // The first request goes through; then the login is revoked.
    let sent = 0;
    request.mockImplementation(() =>
      sent++ === 0
        ? response(200, listed)
        : response(401, problem(401, 'Token revoked.')),
    );
    serveLogin();
    const { asked } = answerPrompts([true]);
    const formspree = connect({});

    await formspree.listProjects();
    await expect(formspree.listProjects()).rejects.toThrow(api.LoginRequired);

    expect(asked).toEqual([]);
  });

  describe('but does not offer', () => {
    const notOffered = async (
      formspree: Formspree,
      error: new (...args: never[]) => Error = api.LoginRequired,
    ) => {
      serveLogin();
      const { asked } = answerPrompts([true]);

      await expect(formspree.listProjects()).rejects.toThrow(error);

      expect(asked).toEqual([]);
      expect(post).not.toHaveBeenCalled();
    };

    it('with --json', async () => {
      await notOffered(connect({ json: true }));
    });

    it('off a terminal', async () => {
      setTTY(false);

      await notOffered(connect({}));
    });

    it('on a server the CLI has no client id for', async () => {
      vi.unstubAllEnvs();
      vi.stubEnv('FORMSPREE_API_URL', 'https://review.formspree.io');

      await notOffered(connect({}));
    });

    it('for an API key the server rejects', async () => {
      answer(401, problem(401, 'This API key was revoked.'));

      await notOffered(connect({ key: 'fsk_revoked' }), api.InvalidKey);
    });

    it('for a command whose answer is whether there is a login', async () => {
      await notOffered(connect({}, { offerLogin: false }));
    });
  });
});
