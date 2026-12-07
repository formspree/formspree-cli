import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Stopped } from '../src/formspree.ts';
import * as v1 from '../src/v1.ts';
import {
  oauthError,
  output,
  tokenResponse,
  useTempConfigDir,
} from './helpers/oauth.ts';
import { answer, login, post, problem, request } from './helpers/v1.ts';

vi.mock('axios');

/** A command that asks Formspree for its projects and prints nothing. */
const listProjects = v1.run<v1.CommonArgs>(async (_args, formspree) => {
  await formspree.listProjects();
});

let credentialsFile: string;

beforeEach(() => {
  credentialsFile = useTempConfigDir();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  process.exitCode = undefined;
});

afterEach(() => {
  vi.restoreAllMocks();
  request.mockReset();
  post.mockReset();
  process.exitCode = undefined;
});

describe('a command that was stopped', () => {
  it('ends with exit code 1', async () => {
    await v1.run(async () => {
      throw new Stopped();
    })({});

    expect(process.exitCode).toBe(1);
  });

  it('keeps the exit code that whatever stopped it set', async () => {
    await v1.run(async () => {
      process.exitCode = 4;
      throw new Stopped();
    })({});

    expect(process.exitCode).toBe(4);
  });
});

describe('a command with no login it can use', () => {
  it('says to log in when there is no login or key', async () => {
    await listProjects({});

    expect(request).not.toHaveBeenCalled();
    expect(output(console.error)).toContain('formspree login');
    expect(process.exitCode).toBe(4);
  });

  it("shows the server's reason when a key is rejected", async () => {
    answer(401, { detail: 'This API key was revoked.' });

    await listProjects({ key: 'fsk_revoked' });

    expect(output(console.error)).toContain('This API key was revoked.');
    expect(output(console.error)).toContain('FORMSPREE_API_KEY');
    expect(output(console.error)).not.toContain('formspree login');
    expect(process.exitCode).toBe(4);
  });

  it('prints the refusal of a key as JSON with --json', async () => {
    const refusal = problem(401, 'This API key was revoked.');
    answer(401, refusal);

    await listProjects({ key: 'fsk_revoked', json: true });

    expect(JSON.parse(output(console.log))).toEqual(refusal);
    expect(console.error).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(4);
  });

  it('prints the refusal of a login as JSON with --json', async () => {
    login(credentialsFile);
    const refusal = problem(401, 'This token was revoked.');
    answer(401, refusal);
    post.mockImplementation(() => tokenResponse('1'));

    await listProjects({ json: true });

    expect(request).toHaveBeenCalledTimes(2);
    expect(JSON.parse(output(console.log))).toEqual(refusal);
    expect(console.error).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(4);
  });

  it('prints the refusal as JSON with --json when the login cannot be refreshed', async () => {
    login(credentialsFile);
    const refusal = problem(401, 'This token was revoked.');
    answer(401, refusal);
    post.mockImplementation(() => oauthError('invalid_grant'));

    await listProjects({ json: true });

    expect(request).toHaveBeenCalledTimes(1);
    expect(JSON.parse(output(console.log))).toEqual(refusal);
    expect(console.error).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(4);
  });

  it('says to log in again, without --json, when the login cannot be refreshed', async () => {
    login(credentialsFile);
    answer(401, problem(401, 'This token was revoked.'));
    post.mockImplementation(() => oauthError('invalid_grant'));

    await listProjects({});

    expect(console.log).not.toHaveBeenCalled();
    expect(output(console.error)).toContain(
      'Your login has expired or was revoked',
    );
    expect(output(console.error)).toContain('formspree login');
    expect(process.exitCode).toBe(4);
  });

  it('says so as JSON with --json when a refused key gets no problem back', async () => {
    answer(401, '');

    await listProjects({ key: 'fsk_revoked', json: true });

    // The CLI's own failure, in the shape of the API's problems.
    expect(JSON.parse(output(console.log))).toEqual({
      ok: false,
      error: { code: 'INVALID_KEY', message: 'The API key was not accepted' },
      detail: 'The API key was not accepted',
      retryable: false,
      next_steps: [
        {
          step: 'check_key',
          detail: 'Check the --key flag or the FORMSPREE_API_KEY env variable.',
        },
      ],
    });
    expect(console.error).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(4);
  });

  it('says there is no login as JSON with --json, with the command to run', async () => {
    await listProjects({ json: true });

    const printed = JSON.parse(output(console.log));
    expect(printed.error).toEqual({
      code: 'NOT_LOGGED_IN',
      message: 'Not logged in',
    });
    // The login it points at is the one an agent can hand to a person.
    expect(printed.next_steps[0].command).toBe('formspree login --json');
    expect(printed.next_steps[1].step).toBe('or_use_key');
    expect(console.error).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(4);
  });
});

describe('a command whose request gets no answer', () => {
  beforeEach(() => {
    login(credentialsFile);
    request.mockRejectedValue(
      Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }),
    );
  });

  it('says so as JSON with --json', async () => {
    await listProjects({ json: true });

    const printed = JSON.parse(output(console.log));
    expect(printed.error.code).toBe('REQUEST_FAILED');
    expect(printed.detail).toContain('ECONNREFUSED');
    // Nothing reached the API: the same command can be tried again.
    expect(printed.retryable).toBe(true);
    expect(process.exitCode).toBe(1);
  });

  it('says what failed', async () => {
    await listProjects({});

    expect(output(console.error)).toContain(
      'Request failed unexpectedly (ECONNREFUSED from https://formspree.io)',
    );
    expect(process.exitCode).toBe(1);
  });
});
