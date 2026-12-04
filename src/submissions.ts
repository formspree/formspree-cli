import chalk from 'chalk';
import * as log from './log.ts';
import * as prompt from './prompt.ts';
import type { Prompts } from './prompt.ts';
import type { Submission, SubmissionsResponse } from './types.ts';
import * as v1 from './v1.ts';

/**
 * How many submissions a page holds in a terminal. The API's default is
 * 50, which scrolls the first ones out of sight.
 */
export const PAGE_SIZE = 20;

/** The most the API sends in one page. */
export const MAX_PAGE_SIZE = 100;

/** When a submission came in, in the reader's time zone. */
export const when = (createdAt: string): string => {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return createdAt;
  return date.toLocaleString('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
};

const TIME =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:\d{2})?)?$/;

/**
 * Reads a date or a time typed for `flag`. A date is midnight, and a time
 * with no Z or offset is, in both cases in the reader's time zone, as
 * `when` shows it. Anything else is refused.
 */
export const parseTime = (flag: string, text: string): Date => {
  const match = TIME.exec(text);
  const [, y, mo, d, h = '0', mi = '0', s = '0', fraction = '', zone] =
    match ?? [];
  const [year, month, day, hour, minute, second] = [y, mo, d, h, mi, s].map(
    Number,
  ) as [number, number, number, number, number, number];
  const ms = Number(fraction.slice(0, 3).padEnd(3, '0'));
  const date = match
    ? zone
      ? new Date(
          `${y}-${mo}-${d}T${h.padStart(2, '0')}:${mi.padStart(2, '0')}:${s.padStart(2, '0')}.${String(ms).padStart(3, '0')}${zone}`,
        )
      : new Date(year, month - 1, day, hour, minute, second, ms)
    : new Date(NaN);
  const real = new Date(Date.UTC(year, month - 1, day));
  const exists =
    real.getUTCMonth() === month - 1 &&
    real.getUTCDate() === day &&
    hour < 24 &&
    minute < 60 &&
    second < 60;
  if (!match || !exists || Number.isNaN(date.getTime())) {
    throw new v1.UsageError(
      `${flag} must be a date or a time, like 2026-12-01 or 2026-12-01T09:00:00Z`,
      { code: 'INVALID_INPUT' },
    );
  }
  return date;
};

/** A field's value as lines: text keeps its own, anything else is JSON. */
const lines = (value: unknown): string[] => {
  if (typeof value === 'string') {
    return value === '' ? [chalk.gray('(empty)')] : value.split(/\r?\n/);
  }
  if (value === null || value === undefined) return [chalk.gray('(none)')];
  return [typeof value === 'object' ? JSON.stringify(value) : String(value)];
};

/** The first text a submission holds, cut to fit on one line. */
const preview = (submission: Submission, width = 40): string => {
  const text = Object.values(submission.fields ?? {}).find(
    (value): value is string => typeof value === 'string' && value !== '',
  );
  if (!text) return '';
  const line = text.split(/\r?\n/)[0] ?? '';
  return line.length > width ? `${line.slice(0, width - 1)}…` : line;
};

/** Prints one submission: its id and time, over its fields. */
export const show = (submission: Submission): void => {
  console.log(`  ${submission.id}  ${chalk.gray(when(submission.created_at))}`);
  const pairs = Object.entries(submission.fields ?? {}).map(
    ([name, value]) => [name, lines(value)] as const,
  );
  v1.rows(pairs);
  if (!pairs.length) console.log('');
};

/**
 * Prints a page of submissions: each in a block of its fields, or, when
 * the page has none (`--no-content`), as a table of ids and times.
 */
const showPage = (submissions: readonly Submission[]): void => {
  console.log('');
  if (submissions.some((submission) => submission.fields)) {
    for (const submission of submissions) show(submission);
    return;
  }
  const table = v1.columns(
    ['ID', 'Received'],
    submissions.map((submission) => [
      submission.id,
      when(submission.created_at),
    ]),
  );
  for (const line of table) console.log(`  ${line}`);
  console.log('');
};

/** Which page of submissions to ask for. */
export interface PageOptions {
  limit: number;
  cursor?: string | undefined;
  /** False leaves out each submission's fields. */
  content: boolean;
  /** Only submissions from this time on. */
  after?: Date | undefined;
  /** Only submissions before this time, not at it. */
  before?: Date | undefined;
}

/** Asks for one page of a form's submissions. */
export const page = (
  args: v1.CommonArgs,
  form: string,
  { limit, cursor, content, after, before }: PageOptions,
) =>
  v1.call<SubmissionsResponse>(args, {
    method: 'get',
    path: '/api/v1/submissions',
    params: {
      form_id: form,
      limit: String(limit),
      ...(cursor ? { cursor } : {}),
      ...(content ? {} : { exclude: 'content' }),
      ...(after ? { created_after: after.toISOString() } : {}),
      ...(before ? { created_before: before.toISOString() } : {}),
    },
  });

/** Refuses a page size the API would refuse. */
export const checkLimit = (limit: number): void => {
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
    throw new v1.UsageError(
      `--limit must be a whole number from 1 to ${MAX_PAGE_SIZE}`,
      { code: 'INVALID_INPUT' },
    );
  }
};

/** The date window in the reader's time zone, like `since … and before …`. */
const windowText = ({ after, before }: PageOptions): string =>
  [
    after && `since ${when(after.toISOString())}`,
    before && `before ${when(before.toISOString())}`,
  ]
    .filter(Boolean)
    .join(' and ');

/** The command that lists the page after `cursor`, with the same options. */
const nextCommand = (
  form: string,
  cursor: string,
  { limit, content }: PageOptions,
): string =>
  [
    `formspree submissions list ${form}`,
    ...(limit === PAGE_SIZE ? [] : [`--limit ${limit}`]),
    ...(content ? [] : ['--no-content']),
    `--cursor ${cursor}`,
  ].join(' ');

/**
 * Lists a form's submissions. With --json it prints the page the API
 * sent, or with `all` every page's submissions together. In a terminal it
 * prints a page at a time and asks before the next one; elsewhere it ends
 * with the command that prints the next one.
 */
export const list = async (
  args: v1.CommonArgs,
  form: string,
  options: PageOptions & { all?: boolean | undefined },
): Promise<void> => {
  let cursor = options.cursor;
  const gathered: Submission[] = [];

  for (let first = true; ; first = false) {
    const response = await page(args, form, { ...options, cursor });
    if (!response) return;
    const data = response.data;

    if (args.json) {
      if (!options.all) {
        console.log(JSON.stringify(data, null, 2));
        return;
      }
      gathered.push(...data.submissions);
    } else if (first && !data.submissions.length) {
      const window = windowText(options);
      log.meta(
        cursor
          ? 'No more submissions'
          : window
            ? `No submissions ${window}`
            : 'No submissions yet',
      );
      return;
    } else {
      if (first) {
        const count = data.total_count;
        log.meta(
          [
            `${count} ${count === 1 ? 'submission' : 'submissions'}`,
            windowText(options),
          ]
            .filter(Boolean)
            .join(' '),
        );
      }
      showPage(data.submissions);
    }

    if (!data.has_more || !data.next_cursor) break;
    cursor = data.next_cursor;
    if (options.all) continue;

    if (!prompt.attended()) {
      log.meta(`More submissions: ${nextCommand(form, cursor, options)}`);
      return;
    }
    const more = await prompt.session((p) =>
      p.confirm({
        message: `Show the next ${options.limit}?`,
        initialValue: true,
      }),
    );
    if (!more) return;
  }

  if (args.json) {
    console.log(JSON.stringify({ submissions: gathered }, null, 2));
  }
};

/** Asks which of `choices` is meant. Resolves with its id. */
export const pick = (
  p: Prompts,
  message: string,
  choices: readonly Submission[],
): Promise<string> =>
  p.select<string>({
    message,
    options: choices.map((submission) => ({
      value: submission.id,
      label: [when(submission.created_at), preview(submission)]
        .filter(Boolean)
        .join('  '),
      hint: submission.id,
    })),
    maxItems: 10,
  });
