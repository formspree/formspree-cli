import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useTempConfigDir, output, plain, response } from '../helpers/oauth.ts';
import {
  login,
  answer,
  requests,
  headers,
  problem,
  run,
  request,
  type SentRequest,
} from '../helpers/v1.ts';
import { CTRL_C, setTTY, unsetTTY, answerPrompts } from '../helpers/clack.ts';
import type { Submission, SubmissionsResponse } from '../../src/types.ts';
import { command as list } from '../../src/cmds/submissions/list.ts';
import { command as get } from '../../src/cmds/submissions/get.ts';
import { command as del } from '../../src/cmds/submissions/delete.ts';
import { command as exportFile } from '../../src/cmds/submissions/export.ts';
import { command as getForm } from '../../src/cmds/forms/get.ts';

vi.mock('axios');
vi.mock('@clack/prompts', () => import('../helpers/clack.ts'));

const FORM = 'form_2pn3z4prqzza1';
const API = 'https://formspree.io/api/v1';
const FORM_URL = `${API}/forms/${FORM}`;

// Times are shown in the reader's zone: the tests read them in UTC.
process.env.TZ = 'UTC';

/** A submission; null for one listed without its fields. */
const submission = (
  id: string,
  fields: Record<string, unknown> | null = {
    email: 'ada@example.com',
    message: 'Hello',
  },
): Submission => ({
  id,
  form_id: FORM,
  created_at: '2026-12-02T12:00:00Z',
  ...(fields ? { fields } : {}),
  links: { self: `${API}/submissions/${id}`, form: FORM_URL },
});

const ada = submission('sub_2pbfeqrs7zzbx', {
  email: 'ada@example.com',
  message: 'I would like a quote\nfor the spring order.',
  extras: { size: 'L', count: 2 },
});
const bob = submission('sub_2pbfeqrs7zzby', {
  email: 'bob@example.com',
  message: 'Hi',
});

/** The forms list, for the picker. */
const forms = [
  {
    id: FORM,
    name: 'Contact form',
    project_id: null,
    hashid: 'xyzabcde',
    url: 'https://formspree.io/f/xyzabcde',
    key: null,
  },
];

const pageOf = (
  submissions: Submission[],
  next: string | null = null,
  total: number = submissions.length,
): SubmissionsResponse => ({
  submissions,
  total_count: total,
  has_more: next !== null,
  next_cursor: next,
  links: { self: `${API}/submissions?form_id=${FORM}`, form: FORM_URL },
});

/** Answers the submission list with `pages`, by the cursor asked for. */
const servePages = (pages: Record<string, SubmissionsResponse>): void => {
  request.mockImplementation((config: SentRequest) =>
    response(200, pages[config.params?.cursor ?? 'first']),
  );
};

let credentialsFile: string;
const stdoutTTY = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');

/** Makes stdout look like a terminal, or piped. */
const setStdoutTTY = (value: boolean): void => {
  Object.defineProperty(process.stdout, 'isTTY', {
    value,
    configurable: true,
  });
};

/** Someone at a terminal, reading stdout and answering on stdin. */
const attended = (): void => {
  setTTY(true);
  setStdoutTTY(true);
};

beforeEach(() => {
  credentialsFile = useTempConfigDir();
  login(credentialsFile);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  setStdoutTTY(false);
  answerPrompts([]);
  process.exitCode = undefined;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  request.mockReset();
  unsetTTY();
  if (stdoutTTY) Object.defineProperty(process.stdout, 'isTTY', stdoutTTY);
  else Reflect.deleteProperty(process.stdout, 'isTTY');
  process.exitCode = undefined;
});

describe('submissions list', () => {
  const defaults = { form: FORM, limit: 20, content: true };

  it('shows each submission in a block of its fields', async () => {
    answer(200, pageOf([ada, bob]));

    await run(list, defaults);

    expect(requests()).toEqual([
      {
        method: 'get',
        url: `${API}/submissions`,
        params: { form_id: FORM, limit: '20' },
      },
    ]);
    const shown = output(console.log);
    expect(shown).toMatch(/^ {2}sub_2pbfeqrs7zzbx {2}2 Dec 2026, 12:00$/m);
    expect(shown).toMatch(/^ {2}email {4}ada@example\.com$/m);
    // A value's own lines stay lines, under the first.
    expect(shown).toMatch(
      /^ {2}message {2}I would like a quote\n {11}for the spring order\.$/m,
    );
    expect(shown).toMatch(/^ {2}extras {3}\{"size":"L","count":2\}$/m);
    expect(shown).toContain('sub_2pbfeqrs7zzby');
    expect(shown).not.toContain('More submissions');
  });

  it('starts every value on the page in the same column', async () => {
    answer(
      200,
      pageOf([
        submission('sub_2pbfeqrs7zzbx', { email: 'ada@example.com' }),
        submission('sub_2pbfeqrs7zzby', {
          email: 'bob@example.com',
          'project-terminated': 'N/a',
        }),
      ]),
    );

    await run(list, defaults);

    // "project-terminated" is 18 wide: both emails start 20 past the indent.
    const shown = output(console.log);
    expect(shown).toMatch(/^ {2}email {15}ada@example\.com$/m);
    expect(shown).toMatch(/^ {2}email {15}bob@example\.com$/m);
    expect(shown).toMatch(/^ {2}project-terminated {2}N\/a$/m);
  });

  it('lists ids and times in a table with --no-content', async () => {
    answer(200, pageOf([submission('sub_2pbfeqrs7zzbx', null)]));

    await run(list, { ...defaults, content: false });

    expect(requests()[0]?.params).toEqual({
      form_id: FORM,
      limit: '20',
      exclude: 'content',
    });
    const shown = output(console.log);
    expect(shown).toMatch(/^ {2}ID {17}Received$/m);
    expect(shown).toMatch(/^ {2}sub_2pbfeqrs7zzbx {2}2 Dec 2026/m);
  });

  it('says so when there are none', async () => {
    answer(200, pageOf([]));

    await run(list, defaults);

    expect(output(console.log)).toContain('No submissions yet');
  });

  it('prints the command for the next page when nobody is at a terminal', async () => {
    answer(200, pageOf([ada], '3HQgJcTp1RX.5'));
    const { asked } = answerPrompts([]);

    await run(list, { ...defaults, limit: 1, content: false });

    expect(asked).toEqual([]);
    expect(output(console.log)).toContain(
      `More submissions: formspree submissions list ${FORM} --limit 1 --no-content --cursor 3HQgJcTp1RX.5`,
    );
  });

  it('asks before each next page in a terminal', async () => {
    attended();
    servePages({
      first: pageOf([ada], '3HQgJcTp1RX.5'),
      '3HQgJcTp1RX.5': pageOf([bob], '3HQgJcTp1RX.10'),
    });
    const { asked } = answerPrompts([true, false]);

    await run(list, { ...defaults, limit: 1 });

    expect(asked).toEqual([
      { kind: 'confirm', message: 'Show the next 1?' },
      { kind: 'confirm', message: 'Show the next 1?' },
    ]);
    expect(requests().map((r) => r.params)).toEqual([
      { form_id: FORM, limit: '1' },
      { form_id: FORM, limit: '1', cursor: '3HQgJcTp1RX.5' },
    ]);
    expect(output(console.log)).toContain('bob@example.com');
    expect(output(console.log)).not.toContain('More submissions');
  });

  it('does not ask when stdout is piped, even with someone at the keyboard', async () => {
    setTTY(true);
    answer(200, pageOf([ada], '3HQgJcTp1RX.5'));
    const { asked } = answerPrompts([]);

    await run(list, defaults);

    expect(asked).toEqual([]);
    expect(output(console.log)).toContain('--cursor 3HQgJcTp1RX.5');
  });

  it('starts after --cursor', async () => {
    answer(200, pageOf([]));

    await run(list, { ...defaults, cursor: '3HQgJcTp1RX.5' });

    expect(requests()[0]?.params).toEqual({
      form_id: FORM,
      limit: '20',
      cursor: '3HQgJcTp1RX.5',
    });
    expect(output(console.log)).toContain('No more submissions');
  });

  it('prints the page as the API sent it with --json', async () => {
    const sent = pageOf([ada], '3HQgJcTp1RX.5');
    answer(200, sent);

    await run(list, { ...defaults, json: true });

    expect(JSON.parse(output(console.log))).toEqual(sent);
  });

  it('follows every page with --all, and prints them together with --json', async () => {
    attended();
    servePages({
      first: pageOf([ada], '3HQgJcTp1RX.5'),
      '3HQgJcTp1RX.5': pageOf([bob]),
    });
    const { asked } = answerPrompts([]);

    await run(list, { ...defaults, all: true, json: true });

    expect(asked).toEqual([]);
    expect(requests()).toHaveLength(2);
    expect(JSON.parse(output(console.log))).toEqual({
      submissions: [ada, bob],
    });
  });

  it.each([0, 101, 2.5])(
    'refuses --limit %s without asking the API',
    async (limit) => {
      await run(list, { ...defaults, limit });

      expect(request).not.toHaveBeenCalled();
      expect(output(console.error)).toContain(
        '--limit must be a whole number from 1 to 100',
      );
      expect(process.exitCode).toBe(2);
    },
  );

  describe('in a date window', () => {
    const week = {
      after: '2026-12-01',
      before: '2026-12-08',
    };

    it('sends --after and --before as ISO times', async () => {
      answer(200, pageOf([]));

      await run(list, { ...defaults, ...week });

      expect(requests()[0]?.params).toEqual({
        form_id: FORM,
        limit: '20',
        created_after: '2026-12-01T00:00:00.000Z',
        created_before: '2026-12-08T00:00:00.000Z',
      });
    });

    it('sends only the side that was given', async () => {
      answer(200, pageOf([]));

      await run(list, { ...defaults, before: '2026-12-08T09:30' });

      expect(requests()[0]?.params).toEqual({
        form_id: FORM,
        limit: '20',
        created_before: '2026-12-08T09:30:00.000Z',
      });
    });

    it("reads a time with no offset in the reader's zone", async () => {
      const zone = process.env.TZ;
      process.env.TZ = 'America/New_York';
      try {
        answer(200, pageOf([]));

        await run(list, { ...defaults, ...week, before: '2026-12-08 09:00' });

        expect(requests()[0]?.params).toMatchObject({
          created_after: '2026-12-01T05:00:00.000Z',
          created_before: '2026-12-08T14:00:00.000Z',
        });
        expect(output(console.log)).toContain(
          'No submissions since 1 Dec 2026, 00:00 and before 8 Dec 2026, 09:00',
        );
      } finally {
        process.env.TZ = zone;
      }
    });

    it('reads Z and an offset as the same instant', async () => {
      answer(200, pageOf([]));
      await run(list, { ...defaults, after: '2026-12-01T09:00:00Z' });
      answer(200, pageOf([]));
      await run(list, { ...defaults, after: '2026-12-01T10:00:00+01:00' });

      const [z, offset] = requests().map((r) => r.params?.created_after);
      expect(z).toBe('2026-12-01T09:00:00.000Z');
      expect(offset).toBe(z);
    });

    it.each([
      ['--after', { after: 'yesterday' }],
      ['--before', { before: '2026-13-40' }],
      ['--after', { after: '12/01/2026' }],
      ['--before', { before: '2026-02-30' }],
    ])('refuses a bad %s without asking the API', async (flag, bad) => {
      await run(list, { ...defaults, ...bad });

      expect(request).not.toHaveBeenCalled();
      expect(output(console.error)).toContain(
        `${flag} must be a date or a time, like 2026-12-01 or 2026-12-01T09:00:00Z`,
      );
      expect(process.exitCode).toBe(2);
    });

    it.each([{ after: '2026-12-01' }, { before: '2026-12-08' }])(
      'refuses --cursor with %o without asking the API',
      async (window) => {
        await run(list, { ...defaults, cursor: '3HQgJcTp1RX.5', ...window });

        expect(request).not.toHaveBeenCalled();
        expect(output(console.error)).toContain(
          '--cursor keeps the dates of its first page. Leave out --after and --before, or start again without --cursor',
        );
        expect(process.exitCode).toBe(2);
      },
    );

    it('says how many there are, and the window', async () => {
      answer(200, pageOf([ada], null, 12));

      await run(list, { ...defaults, ...week });

      expect(output(console.log)).toContain(
        '12 submissions since 1 Dec 2026, 00:00 and before 8 Dec 2026, 00:00',
      );
    });

    it('shows the seconds and the fraction of a time that has them', async () => {
      answer(200, pageOf([ada], null, 12));

      await run(list, {
        ...defaults,
        after: '2026-12-01T09:00:59',
        before: '2026-12-08T09:00:00.5Z',
      });

      expect(output(console.log)).toContain(
        '12 submissions since 1 Dec 2026, 09:00:59 and before 8 Dec 2026, 09:00:00.500',
      );
    });

    it('says only the part of the window that was given', async () => {
      answer(200, pageOf([ada], null, 3));

      await run(list, { ...defaults, after: '2026-12-01' });

      expect(output(console.log)).toContain('3 submissions since 1 Dec 2026');
      expect(output(console.log)).not.toContain('before');
    });

    it('says so when the window is empty', async () => {
      answer(200, pageOf([], null, 0));

      await run(list, { ...defaults, ...week });

      expect(output(console.log)).toContain(
        'No submissions since 1 Dec 2026, 00:00 and before 8 Dec 2026, 00:00',
      );
    });

    it('prints a next-page command with the cursor and no dates', async () => {
      answer(200, pageOf([ada], '3HQgJcTp1RX.5.8dZwUuOwE', 2));

      await run(list, { ...defaults, ...week });

      const shown = output(console.log);
      expect(shown).toContain(
        `More submissions: formspree submissions list ${FORM} --cursor 3HQgJcTp1RX.5.8dZwUuOwE`,
      );
      expect(shown).not.toContain('--after');
      expect(shown).not.toContain('--before');
    });

    it('prints the page as sent, with no count line, for --json', async () => {
      const sent = pageOf([ada], null, 12);
      answer(200, sent);

      await run(list, { ...defaults, ...week, json: true });

      expect(output(console.log)).not.toContain('submissions since');
      expect(JSON.parse(output(console.log))).toEqual(sent);
    });
  });

  it('counts the submissions before the first page', async () => {
    answer(200, pageOf([ada, bob], null, 134));

    await run(list, defaults);

    expect(output(console.log)).toMatch(/^> 134 submissions$/m);
  });

  it('counts one submission in the singular', async () => {
    answer(200, pageOf([ada]));

    await run(list, defaults);

    expect(output(console.log)).toMatch(/^> 1 submission$/m);
  });

  it('counts only before the first page', async () => {
    servePages({
      first: pageOf([ada], '3HQgJcTp1RX.5', 2),
      '3HQgJcTp1RX.5': pageOf([bob], null, 2),
    });

    await run(list, { ...defaults, limit: 1, all: true });

    expect(output(console.log).match(/2 submissions/g)).toHaveLength(1);
  });

  it('reports a form that is not there', async () => {
    answer(404, problem(404, 'Form not found'));

    await run(list, defaults);

    expect(output(console.error)).toContain('Form not found (404)');
    expect(process.exitCode).toBe(3);
  });
});

describe('submissions get', () => {
  it('shows the submission', async () => {
    answer(200, { submission: ada });

    await run(get, { submission: ada.id });

    expect(requests()).toEqual([
      { method: 'get', url: `${API}/submissions/sub_2pbfeqrs7zzbx` },
    ]);
    expect(output(console.log)).toMatch(/^ {2}email {4}ada@example\.com$/m);
  });

  it('prints it as JSON with --json', async () => {
    answer(200, { submission: ada });

    await run(get, { submission: ada.id, json: true });

    expect(JSON.parse(output(console.log))).toEqual({ submission: ada });
  });
});

describe('submissions delete', () => {
  it('deletes with --yes', async () => {
    answer(204, '');

    await run(del, { submission: ada.id, yes: true });

    expect(requests()).toEqual([
      { method: 'delete', url: `${API}/submissions/sub_2pbfeqrs7zzbx` },
    ]);
    expect(output(console.log)).toContain(
      'Submission deleted: sub_2pbfeqrs7zzbx',
    );
  });

  it('refuses without --yes when nobody can confirm', async () => {
    setTTY(false);

    await run(del, { submission: ada.id });

    expect(request).not.toHaveBeenCalled();
    expect(output(console.error)).toContain('--yes');
    expect(process.exitCode).toBe(2);
  });

  it.each([
    ['answered no', [false]],
    ['left at its default', []],
  ])('deletes nothing when the prompt is %s', async (_case, answers) => {
    setTTY(true);
    const { asked } = answerPrompts(answers);

    await run(del, { submission: ada.id });

    expect(asked).toEqual([
      { kind: 'confirm', message: 'Delete submission sub_2pbfeqrs7zzbx?' },
    ]);
    expect(request).not.toHaveBeenCalled();
    expect(output(console.log)).toContain('Nothing deleted');
  });

  describe('with no submission named', () => {
    const other = {
      ...forms[0]!,
      id: 'form_8kq4m7wvxh3c9',
      name: 'Newsletter',
    };
    const LIST = {
      method: 'get',
      url: `${API}/submissions`,
      params: { form_id: FORM, limit: '20' },
    };

    beforeEach(() => {
      setTTY(true);
      request.mockImplementation((config: SentRequest) => {
        if (config.method === 'delete') return response(204, '');
        if (config.url === `${API}/forms`) {
          return response(200, { forms: [...forms, other] });
        }
        return response(200, pageOf([ada, bob]));
      });
    });

    it("lists --form's newest to pick from, then asks before deleting", async () => {
      const { asked } = answerPrompts(['', true]);

      await run(del, { form: FORM });

      expect(asked[0]?.kind).toBe('select');
      expect(asked[0]?.message).toBe('Submission to delete');
      expect(asked[0]?.options?.map(plain)).toEqual([
        '2 Dec 2026, 12:00  ada@example.com',
        '2 Dec 2026, 12:00  bob@example.com',
      ]);
      expect(asked[1]).toEqual({
        kind: 'confirm',
        message: 'Delete submission sub_2pbfeqrs7zzbx?',
      });
      expect(requests()).toEqual([
        LIST,
        { method: 'delete', url: `${API}/submissions/sub_2pbfeqrs7zzbx` },
      ]);
    });

    it('asks which form first without --form', async () => {
      const { asked } = answerPrompts(['Contact form', '', true]);

      await run(del, {});

      expect(asked.map((question) => question.message)).toEqual([
        'Form the submission came to',
        'Submission to delete',
        'Delete submission sub_2pbfeqrs7zzbx?',
      ]);
      expect(asked[0]?.options).toEqual(['Contact form', 'Newsletter']);
      expect(requests()).toEqual([
        { method: 'get', url: `${API}/forms` },
        LIST,
        { method: 'delete', url: `${API}/submissions/sub_2pbfeqrs7zzbx` },
      ]);
    });

    it('says so when there are no forms to pick from', async () => {
      answer(200, { forms: [] });

      await run(del, {});

      expect(requests()).toHaveLength(1);
      expect(output(console.log)).toContain(
        'No forms, so no submissions to delete',
      );
    });

    it('deletes nothing when the picker is abandoned', async () => {
      answerPrompts([CTRL_C]);

      await run(del, { form: FORM });

      expect(requests().map((r) => r.method)).toEqual(['get']);
      expect(process.exitCode).toBe(130);
    });

    it('asks for the id with --json', async () => {
      await run(del, { form: FORM, json: true });

      expect(request).not.toHaveBeenCalled();
      const failure = JSON.parse(output(console.log));
      expect(failure.error.code).toBe('MISSING_ARGUMENT');
      expect(failure.error.message).toBe(
        'Say which submission to delete: formspree submissions delete <submission>',
      );
      expect(failure.next_steps[0].command).toBe(
        'formspree submissions list <form> --json',
      );
      expect(process.exitCode).toBe(2);
    });
  });
});

describe('submissions export', () => {
  const EXPORT_ID = 'xyzabcde_0123456789abcdef0123456789abcdef';
  const exported = (
    status: 'pending' | 'completed' | 'error',
    url: string | null = null,
  ) => ({
    export: {
      id: EXPORT_ID,
      form_id: FORM,
      status,
      url,
      links: { form: FORM_URL, self: `${API}/exports/${EXPORT_ID}` },
    },
  });
  const FILE = 'https://files.example/export.csv';
  const defaults = { form: FORM, format: 'json' as const, wait: true };

  /** Answers the start, then each check in turn. */
  const serve = (...checks: ReturnType<typeof exported>[]): void => {
    request.mockImplementation((config: SentRequest) =>
      response(
        200,
        config.method === 'post' ? exported('pending') : checks.shift(),
      ),
    );
  };

  /** Runs the command with the waits between checks skipped. */
  const runWaiting = async (args: Record<string, unknown>): Promise<void> => {
    vi.useFakeTimers();
    const done = run(exportFile, args);
    await vi.runAllTimersAsync();
    await done;
  };

  it('starts the export, waits for the file, then prints its link', async () => {
    serve(exported('pending'), exported('completed', FILE));

    await runWaiting({ ...defaults, format: 'csv', idempotencyKey: 'k1' });

    expect(requests()).toEqual([
      {
        method: 'post',
        url: `${API}/exports`,
        data: { form_id: FORM, format: 'csv' },
      },
      { method: 'get', url: `${API}/exports/${EXPORT_ID}` },
      { method: 'get', url: `${API}/exports/${EXPORT_ID}` },
    ]);
    expect(headers(0)['Idempotency-Key']).toBe('k1');
    const shown = output(console.log);
    expect(shown).toContain('Export ready');
    expect(shown).toContain(FILE);
    expect(shown).toContain(`formspree submissions export --id ${EXPORT_ID}`);
  });

  it('prints the export as it starts with --no-wait', async () => {
    serve();

    await run(exportFile, { ...defaults, wait: false, json: true });

    expect(requests()).toHaveLength(1);
    expect(JSON.parse(output(console.log))).toEqual(exported('pending'));
  });

  it('checks on an export with --id, without the form', async () => {
    answer(200, exported('completed', FILE));

    await run(exportFile, {
      format: 'json',
      wait: true,
      id: EXPORT_ID,
      json: true,
    });

    expect(requests()).toEqual([
      { method: 'get', url: `${API}/exports/${EXPORT_ID}` },
    ]);
    expect(JSON.parse(output(console.log))).toEqual(
      exported('completed', FILE),
    );
  });

  it('asks for the form when there is neither a form nor --id', async () => {
    await run(exportFile, { format: 'json', wait: true });

    expect(request).not.toHaveBeenCalled();
    expect(output(console.error)).toContain(
      'Say which form to export: formspree submissions export <form>',
    );
    expect(process.exitCode).toBe(2);
  });

  it('fails when the export does', async () => {
    serve(exported('error'));

    await runWaiting(defaults);

    expect(output(console.error)).toContain('The export failed');
    expect(process.exitCode).toBe(1);
  });

  it('reports a check that fails, and stops asking', async () => {
    request.mockImplementation((config: SentRequest) =>
      config.method === 'post'
        ? response(200, exported('pending'))
        : response(500, problem(500, 'Something broke')),
    );

    await runWaiting(defaults);

    expect(requests()).toHaveLength(2);
    expect(output(console.error)).toContain('Something broke (500)');
    expect(process.exitCode).toBe(1);
  });
});

describe('forms get, then its submissions', () => {
  const form = {
    id: FORM,
    name: 'Contact form',
    project_id: null,
    hashid: 'xyzabcde',
    url: 'https://formspree.io/f/xyzabcde',
    key: null,
  };

  // The form by whichever id was typed; its submissions by its form_ id.
  beforeEach(() => {
    request.mockImplementation((config: SentRequest) =>
      config.url.endsWith('/submissions')
        ? response(200, pageOf([ada]))
        : response(200, { form }),
    );
  });

  it('asks in a terminal, and lists them when answered yes', async () => {
    attended();
    const { asked } = answerPrompts(['']);

    await run(getForm, { form: 'xyzabcde' });

    expect(asked).toEqual([
      { kind: 'confirm', message: "Show this form's submissions?" },
    ]);
    expect(requests()).toEqual([
      { method: 'get', url: 'https://formspree.io/api/v1/forms/xyzabcde' },
      {
        method: 'get',
        url: `${API}/submissions`,
        params: { form_id: FORM, limit: '20' },
      },
    ]);
    expect(output(console.log)).toMatch(/^> 1 submission$/m);
    expect(output(console.log)).toContain('ada@example.com');
  });

  it('lists nothing when answered no', async () => {
    attended();
    answerPrompts([false]);

    await run(getForm, { form: FORM });

    expect(requests()).toHaveLength(1);
    expect(output(console.log)).toContain('Contact form (form_2pn3z4prqzza1)');
  });

  it.each([
    ['stdout is piped', () => setTTY(true), {}],
    ['nobody is at a terminal', () => setTTY(false), {}],
    ['--no-submissions is given', attended, { submissions: false }],
    ['--json is given', attended, { json: true }],
  ])('does not ask when %s', async (_case, setUp, args) => {
    setUp();
    const { asked } = answerPrompts([]);

    await run(getForm, { form: FORM, ...args });

    expect(asked).toEqual([]);
    expect(requests()).toHaveLength(1);
  });

  it('lists them without asking with --submissions', async () => {
    const { asked } = answerPrompts([]);

    await run(getForm, { form: FORM, submissions: true });

    expect(asked).toEqual([]);
    expect(output(console.log)).toContain('ada@example.com');
  });

  it('puts them beside the form in one JSON document', async () => {
    await run(getForm, { form: FORM, submissions: true, json: true });

    expect(JSON.parse(output(console.log))).toEqual({
      form,
      submissions: pageOf([ada]),
    });
  });
});
