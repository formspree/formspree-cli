import fs from 'node:fs';
import { stripVTControlCharacters } from 'node:util';
import chalk from 'chalk';
import type { Argv } from 'yargs';
import * as agent from './agent.ts';
import * as api from './api.ts';
import * as failure from './failure.ts';
import type { Failure } from './failure.ts';
import { UsageError } from './failure.ts';
import type { Formspree } from './formspree.ts';
import { Refused, RequestFailed, Stopped } from './formspree.ts';
import * as http from './formspree/http.ts';
import * as log from './log.ts';
import * as messages from './messages.ts';
import * as prompt from './prompt.ts';
import type { NextStep, Problem } from './types.ts';
import { errorCode, isObject } from './util.ts';

export { UsageError } from './failure.ts';

/** What every command that calls /api/v1 is given. */
export interface CommonArgs {
  key?: string | undefined;
  json?: boolean | undefined;
}

/** The options every command that calls /api/v1 takes. */
export const options = <T>(yargs: Argv<T>) =>
  yargs
    .option('key', {
      alias: 'k',
      type: 'string',
      describe:
        'API key to use instead of your login (or set FORMSPREE_API_KEY)',
    })
    .option('json', {
      type: 'boolean',
      describe: `Print the API response as JSON. ${agent.JSON_BY_DEFAULT}`,
    });

/** The option for the creates that honor an Idempotency-Key. */
export const idempotencyOption = <T>(yargs: Argv<T>) =>
  yargs.option('idempotency-key', {
    type: 'string',
    describe:
      'Makes a retry safe: the same key within 24 hours returns the first result instead of creating again',
  });

/** The option for the creates that ask for what they weren't given. */
export const interactiveOption = <T>(yargs: Argv<T>) =>
  yargs.option('interactive', {
    type: 'boolean',
    describe:
      'Ask for the values when no options are given. On in a terminal; turn off with --no-interactive',
  });

/**
 * Whether a create should ask for its values: none of the options that
 * say what the new thing is were passed, and someone is there to answer.
 * --json and --no-interactive turn it off, as does a script's stdin.
 * Options that only say where it goes (a project, an account) aren't in
 * `contents`: they answer their own question and leave the rest to be
 * asked.
 *
 * @param contents The values of the options that say what is created
 */
export const asks = (
  args: { interactive?: boolean | undefined; json?: boolean | undefined },
  contents: readonly unknown[],
): boolean =>
  args.interactive !== false &&
  !args.json &&
  prompt.interactive() &&
  contents.every((value) => value === undefined);

/** Writes an indented line to stderr. */
const detail = (line: string): void => {
  console.error(`  ${line}`);
};

/**
 * Prints the steps a response says are left, in a box. `rewrite` maps a
 * step's name to a line that replaces the server's, which is written for
 * API callers, or to null to leave the step out. With `linkedOnly`, steps
 * without a link are left out, unless `rewrite` has a line for them: those
 * are the agent's steps, which name routes and tools. With `stderr` the box
 * goes there, for the steps that come with an error.
 *
 * `linkedOnly` reads `url` and not `actor`. The server gives every user's
 * step a `url` and no agent's step one, so the two tests agree wherever
 * there is an `actor`, and `url` is the only one of them a body from before
 * formspree-server#2338 has.
 */
export const nextSteps = (
  steps: readonly NextStep[] | undefined,
  {
    rewrite = {},
    linkedOnly = false,
    stderr = false,
  }: {
    rewrite?: Record<string, string | null>;
    linkedOnly?: boolean;
    stderr?: boolean;
  } = {},
): void => {
  const shown = (steps ?? []).filter((step) => {
    const replacement = rewrite[step.step];
    if (replacement !== undefined) return replacement !== null;
    return !linkedOnly || Boolean(step.url);
  });
  if (!shown.length) return;

  const lines = shown.flatMap((step) => {
    const replacement = rewrite[step.step];
    if (replacement) return [`- ${replacement}`];
    return [
      `- ${step.detail}`,
      ...(step.url ? [`  ${chalk.cyan(step.url)}`] : []),
    ];
  });
  prompt.box(lines.join('\n'), 'Next steps', { stderr });
  (stderr ? console.error : console.log)('');
};

/**
 * Says why the API refused a request. v1 answers with an RFC 9457 problem;
 * a few older errors are still { ok: false, error }.
 */
const reportProblem = (status: number, data: unknown): void => {
  const body: Problem = isObject(data) ? data : {};
  const legacy = isObject(body.error) ? body.error.message : body.error;
  const reason = body.detail || legacy || 'Request failed';
  const errors = Array.isArray(body.errors) ? body.errors : [];
  const accounts = Array.isArray(body.accounts) ? body.accounts : [];

  log.error(`${reason} ${chalk.gray(`(${status})`)}`);
  if (!errors.length && !accounts.length && !body.next_steps) return;
  console.error('');

  for (const error of errors) {
    const allowed = Array.isArray(error.allowed)
      ? chalk.gray(` (allowed: ${error.allowed.join(', ')})`)
      : '';
    const path = error.path ? `${log.variable(error.path)}: ` : '';
    detail(`${path}${error.message}${allowed}`);
  }
  if (errors.length) console.error('');

  if (accounts.length) {
    for (const account of accounts) {
      detail(
        `${account.name || 'Personal account'} ${chalk.gray(`(${account.id})`)}`,
      );
    }
    console.error('');
    detail(`Pick one with ${log.variable('--account <id>')}`);
    console.error('');
  }

  nextSteps(body.next_steps, {
    rewrite: {
      // Sent to a login that lacks a scope, never to a key. A login asks
      // for every scope the CLI's commands need, so a new one has it.
      request_scope: `Log in again to approve the missing access: ${log.variable(
        'formspree login',
      )}`,
    },
    linkedOnly: true,
    stderr: true,
  });
};

/** What there is to do about having no login the API will take. */
const notLoggedIn = (reason: string): Failure => ({
  code: 'NOT_LOGGED_IN',
  message: reason,
  next: [
    {
      step: 'start_login',
      detail:
        'Start a login for the user to approve in their browser. It prints the link to give them, and how to finish.',
      command: 'formspree login --json',
    },
    {
      step: 'or_use_key',
      detail: 'Or set FORMSPREE_API_KEY to an API key.',
    },
  ],
});

/** The 401 a refused credential's error carries, if it has a body. */
const refusal = (error: api.LoginRequired | api.InvalidKey): unknown =>
  error.response?.data;

/**
 * Reports a request that got no answer from the API to act on: there was
 * no credential to send, the key was refused, or the request failed. A
 * refused credential is the API's answer too: with --json its body goes to
 * stdout like any other refusal.
 */
const reportFailure = (
  args: CommonArgs,
  error: api.LoginRequired | api.InvalidKey | RequestFailed,
): void => {
  if (!(error instanceof RequestFailed)) {
    const body = refusal(error);
    if (args.json && isObject(body)) {
      process.exitCode = failure.EXIT.auth;
      console.log(JSON.stringify(body, null, 2));
      return;
    }
  }

  if (error instanceof api.LoginRequired) {
    failure.report(args, notLoggedIn(error.message), () =>
      messages.loginRequired(error.message),
    );
  } else if (error instanceof api.InvalidKey) {
    const fix = 'Check the --key flag or the FORMSPREE_API_KEY env variable.';
    failure.report(
      args,
      {
        code: 'INVALID_KEY',
        message: error.message,
        next: [{ step: 'check_key', detail: fix }],
      },
      () => {
        log.error(error.message);
        detail(
          `Check the ${log.variable('--key')} flag or the ${log.variable(
            'FORMSPREE_API_KEY',
          )} env variable.`,
        );
      },
    );
  } else {
    const { cause, endpoint } = error;
    const why =
      errorCode(cause) ?? (cause instanceof Error ? cause.message : 'error');
    failure.report(
      args,
      {
        code: 'REQUEST_FAILED',
        message: `Request failed unexpectedly (${why} from ${endpoint})`,
        // Nothing reached the API, or nothing came back: worth another try.
        retryable: true,
      },
      () =>
        log.error(
          `Request failed unexpectedly ${chalk.gray(`(${why} from ${endpoint})`)}`,
        ),
    );
  }
};

/**
 * Reports a request the API refused, and sets the exit code from its
 * status. With --json its body goes to stdout as it came, so a script
 * gets the problem's `errors` and `next_steps`. A refusal with no JSON
 * body, like a proxy's error page, is reported as the CLI's own failures
 * are.
 */
export const refused = (args: CommonArgs, { status, body }: Refused): void => {
  if (!args.json) {
    reportProblem(status, body);
  } else if (isObject(body)) {
    console.log(JSON.stringify(body, null, 2));
  } else {
    failure.report(args, {
      code: 'REQUEST_FAILED',
      message: `Request failed (${status})`,
      retryable: status >= 500,
      extra: { status },
    });
  }
  process.exitCode = failure.exitForStatus(status);
};

/** Prints an API body: as JSON with --json, else with `render`. */
export const print = <T>(
  args: CommonArgs,
  data: T,
  render: (data: T) => void,
): void => {
  if (args.json) {
    console.log(JSON.stringify(data, null, 2));
  } else {
    render(data);
  }
};

/** Builds the Formspree port a command runs with. */
export type Connect = (
  args: CommonArgs,
  options: { offerLogin: boolean },
) => Formspree;

let connect: Connect = http.connect;

/**
 * Has every command from now on run with the port `factory` builds: for
 * tests, which hand commands a fake Formspree.
 */
export const connectWith = (factory: Connect): void => {
  connect = factory;
};

/**
 * Wraps a command's handler. It hands the handler the Formspree port, and
 * reports what the handler leaves over: input the CLI can't use, a prompt
 * that was abandoned, and a request that failed.
 *
 * `offerLogin: false` is for a command whose answer is whether there's a
 * login: it reports that there's none, without offering one.
 */
export const run =
  <A>(
    handler: (args: A, formspree: Formspree) => Promise<void>,
    { offerLogin = true }: { offerLogin?: boolean } = {},
  ) =>
  async (args: A): Promise<void> => {
    const common = args as CommonArgs;
    try {
      await handler(args, connect(common, { offerLogin }));
    } catch (error) {
      if (error instanceof prompt.Cancelled) {
        // The prompt has already said so.
        process.exitCode = 130;
      } else if (error instanceof Stopped) {
        // So has whatever stopped the command.
        process.exitCode ??= 1;
      } else if (error instanceof UsageError) {
        failure.report(common, {
          code: error.code,
          message: error.message,
          next: error.next,
        });
      } else if (error instanceof Refused) {
        refused(common, error);
      } else if (
        error instanceof api.LoginRequired ||
        error instanceof api.InvalidKey ||
        error instanceof RequestFailed
      ) {
        reportFailure(common, error);
      } else {
        throw error;
      }
    }
  };

/** Reads a JSON object from a file, or from stdin when there's no path. */
export const readJson = (file?: string): Record<string, unknown> => {
  const name = file || 'The input';
  let text: string;
  try {
    text = fs.readFileSync(file || 0, 'utf8');
  } catch {
    throw new UsageError(`${name} could not be read`, {
      code: 'INVALID_INPUT',
    });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new UsageError(`${name} is not valid JSON`, {
      code: 'INVALID_INPUT',
    });
  }
  if (!isObject(parsed)) {
    throw new UsageError(`${name} must hold a JSON object`, {
      code: 'INVALID_INPUT',
    });
  }
  return parsed;
};

/**
 * The JSON object a command was given with --from or --stdin, else an
 * empty one.
 */
export const input = (args: {
  from?: string | undefined;
  stdin?: boolean | undefined;
}): Record<string, unknown> => {
  if (args.stdin) return readJson();
  return args.from ? readJson(args.from) : {};
};

type Cell = string | readonly string[] | null | undefined | false;

/** Labels with their values, for `table` and `rows`. */
export type Pairs = ReadonlyArray<readonly [label: string, value: Cell]>;

/**
 * Lays label and value pairs out in two columns, a line each, skipping
 * empty values. A value can be an array of lines. The label column is as
 * wide as its widest label, and at least `minWidth`: tables printed one
 * after another line up when they share it.
 */
export const table = (pairs: Pairs, minWidth = 0): string[] => {
  const shown = pairs
    .map(([label, value]) => [label, value ? [value].flat() : []] as const)
    .filter(([, lines]) => lines.length);
  const width = Math.max(minWidth, ...shown.map(([label]) => label.length));

  return shown.flatMap(([label, lines]) =>
    lines.map((line, i) => {
      const head = (i === 0 ? label : '').padEnd(width);
      return `${chalk.gray(head)}  ${line}`;
    }),
  );
};

/**
 * Lays rows out under gray column headers, each column as wide as its
 * widest cell. A cell can be colored: widths count only what's shown.
 * The last column isn't padded, so no line ends in spaces.
 */
export const columns = (
  headers: readonly string[],
  cells: ReadonlyArray<readonly string[]>,
): string[] => {
  const shown = (cell: string): number => stripVTControlCharacters(cell).length;
  const widths = headers.map((header, i) =>
    Math.max(header.length, ...cells.map((row) => shown(row[i] ?? ''))),
  );
  const pad = (cell: string, i: number, last: boolean): string =>
    last ? cell : cell + ' '.repeat(widths[i]! - shown(cell));
  const line = (row: readonly string[]): string =>
    row.map((cell, i) => pad(cell, i, i === row.length - 1)).join('  ');

  return [chalk.gray(line(headers)), ...cells.map(line)];
};

/** Prints label and value pairs as a table, indented, then a blank line. */
export const rows = (pairs: Pairs, minWidth = 0): void => {
  const lines = table(pairs, minWidth);
  for (const line of lines) console.log(`  ${line}`);
  if (lines.length) console.log('');
};
