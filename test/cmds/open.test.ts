import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { output } from '../helpers/oauth.ts';
import { run } from '../helpers/v1.ts';
import { fakeFormspree, type FakeFormspree } from '../helpers/formspree.ts';
import * as browser from '../../src/browser.ts';
import { command as open } from '../../src/cmds/open.ts';
import type { FormDetail, Project } from '../../src/types.ts';

vi.mock('../../src/browser.ts', () => ({
  available: vi.fn(),
  open: vi.fn(),
}));

const FORM_PAGE = 'https://formspree.io/forms/xyzabcde';
const PROJECT_PAGE = 'https://formspree.io/projects/3122252403177421850';

const form: FormDetail = {
  id: 'form_2pn3z4prqzza1',
  name: 'Contact form',
  project_id: 'proj_2pn3r0jq7zz0t',
  hashid: 'xyzabcde',
  url: 'https://formspree.io/f/xyzabcde',
  key: null,
  links: { dashboard: FORM_PAGE },
};
const project: Project = {
  id: 'proj_2pn3r0jq7zz0t',
  kind: 'dashboard',
  name: 'Marketing site',
  timezone: 'UTC',
  domain_whitelist: null,
  links: { dashboard: PROJECT_PAGE },
};

let formspree: FakeFormspree;

beforeEach(() => {
  formspree = fakeFormspree();
  formspree.forms = [form];
  formspree.projects = [project];
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.mocked(browser.available).mockReturnValue(true);
  vi.mocked(browser.open).mockResolvedValue(true);
  process.exitCode = undefined;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(browser.available).mockReset();
  vi.mocked(browser.open).mockReset();
  vi.unstubAllEnvs();
  process.exitCode = undefined;
});

describe('open', () => {
  it('opens the dashboard when nothing is named, with no request', async () => {
    await run(open, {});

    expect(formspree.calls).toEqual([]);
    expect(browser.open).toHaveBeenCalledWith('https://formspree.io/forms');
    expect(output(console.log)).toContain('Opening https://formspree.io/forms');
    expect(process.exitCode).toBeUndefined();
  });

  it("opens the dashboard of the server that's in use", async () => {
    vi.stubEnv('FORMSPREE_API_URL', 'https://review.example.com/');

    await run(open, {});

    expect(browser.open).toHaveBeenCalledWith(
      'https://review.example.com/forms',
    );
  });

  it('opens the help site for `docs`, with no request', async () => {
    await run(open, { target: 'docs' });

    expect(formspree.calls).toEqual([]);
    expect(browser.open).toHaveBeenCalledWith('https://help.formspree.io');
  });

  it("opens a form's page, where the API says it is", async () => {
    await run(open, { target: 'xyzabcde' });

    expect(formspree.calls).toEqual([
      { operation: 'getForm', args: ['xyzabcde'] },
    ]);
    expect(browser.open).toHaveBeenCalledWith(FORM_PAGE);
  });

  it("works a form's page out from its endpoint when the API gives no link", async () => {
    formspree.forms = [{ ...form, links: undefined }];

    await run(open, { target: 'xyzabcde' });

    expect(browser.open).toHaveBeenCalledWith(FORM_PAGE);
  });

  it.each(['proj_2pn3r0jq7zz0t', '3122252403177421850'])(
    "opens a project's page for the id %s",
    async (id) => {
      // Formspree knows a project by either id.
      formspree.projects = [{ ...project, id }];

      await run(open, { target: id });

      expect(formspree.calls).toEqual([
        { operation: 'getProject', args: [id] },
      ]);
      expect(browser.open).toHaveBeenCalledWith(PROJECT_PAGE);
    },
  );

  it('says so when the API gives no link for a project', async () => {
    formspree.projects = [{ ...project, links: undefined }];

    await run(open, { target: 'proj_2pn3r0jq7zz0t' });

    expect(browser.open).not.toHaveBeenCalled();
    expect(output(console.error)).toContain('no dashboard link');
    expect(process.exitCode).toBe(1);
  });

  it('reports a form that is not there, and opens nothing', async () => {
    await run(open, { target: 'nope' });

    expect(browser.open).not.toHaveBeenCalled();
    expect(output(console.error)).toContain('Nothing with that id exists.');
    expect(process.exitCode).toBe(3);
  });

  it('prints the link alone with --url, and opens nothing', async () => {
    await run(open, { target: 'xyzabcde', url: true });

    expect(browser.open).not.toHaveBeenCalled();
    expect(output(console.log)).toBe(FORM_PAGE);
  });

  it('prints the link, and opens nothing, when no browser is at hand', async () => {
    vi.mocked(browser.available).mockReturnValue(false);

    await run(open, {});

    expect(browser.open).not.toHaveBeenCalled();
    expect(output(console.log)).toBe('https://formspree.io/forms');
  });

  it('prints the link as JSON with --json, and opens nothing', async () => {
    await run(open, { target: 'proj_2pn3r0jq7zz0t', json: true });

    expect(browser.open).not.toHaveBeenCalled();
    expect(JSON.parse(output(console.log))).toEqual({ url: PROJECT_PAGE });
  });

  it('fails, with the link still printed, when the browser will not open', async () => {
    vi.mocked(browser.open).mockResolvedValue(false);

    await run(open, {});

    expect(output(console.log)).toContain('https://formspree.io/forms');
    expect(output(console.error)).toContain("Couldn't open a browser");
    expect(process.exitCode).toBe(1);
  });
});
