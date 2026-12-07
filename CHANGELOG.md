# Changelog

## Unreleased

- Add `login` (OAuth device flow), `logout` and `whoami` commands.
- Require Node 24 or later.
- Rewrite the CLI in TypeScript and publish it as ES modules, with every dependency on its current version.
- Show the Formspree banner at the top of `formspree login`, of the help (asked for with `--help`, `-h` or `help`, or shown for `formspree`, `formspree forms`, `formspree projects` or `formspree submissions` on their own), and of the questions `projects create` and `forms create` ask.
- Accept an account API key with `--key` or `FORMSPREE_API_KEY` in place of a login, for CI.
- Add `projects list`, `get`, `create` and `rename`.
- Add `forms list`, `get`, `create`, `update`, `delete` and `validate`.
- Add `--json` to those commands, and `--idempotency-key` to the two creates.
- `projects create` and `forms create` ask, in a terminal, for the values they weren't given.
- `forms create` prints an HTML snippet for the new form, and a link to more code examples.
- `forms create` and `projects create` show the new form or project in a note: that it was created, with its id in the Formspree red, over its details. Next steps are boxed wherever they're shown, errors included.
- `forms delete` with no form id lists your forms to pick from, in a terminal.
- Show a form by its `form_…` id, and its hashid on a row of its own. Every command that takes a form takes either id.
- Add `projects delete`. It deletes the project's forms first, once you agree in a terminal or pass `--yes --forms`, and with no project id it lists your projects to pick from.
- Add `open`, which opens the dashboard, a form's or project's page, or the docs in your browser. `--url` prints the link instead.
- A command that needs a login and finds none offers to log in, in a terminal, then carries on.
- When a login lacks the access a command needs, the error says to log in again with `formspree login`.
- Logging in opens the link in your browser as well as printing it. `login --no-browser` only prints it.
- Refuse an option or command the CLI doesn't know, instead of ignoring it.
- Add `--json` to `whoami`, `logout`, `init`, `deploy` and `forms add`.
- With `--json`, every failure is JSON on stdout: the API's error as it came, or the CLI's own in the same shape, with a stable `error.code` and the next steps to take.
- Exit with 2 for a command line that can't be used, 3 for not found, and 4 for a missing or refused login or key. Other failures still exit with 1.
- `forms add` exits with 1 when the key already exists. It used to print the error and exit with 0.
- Print JSON by default when an AI agent runs a command, detected from `AI_AGENT` or the agent's own variable. `--no-json` turns it off.
- `login --json` starts a login for someone else to approve: it prints the link and the code as JSON and returns, and `login --complete` finishes it. For agents, which have no browser.
- Every command's `--help` ends with examples, and help that's piped isn't wrapped, so an example's command stays on one line.
- A mistyped option, an unknown command or a missing argument gets a few lines saying what's wrong and what was probably meant ("Did you mean --email?"), where it got the command's whole help.
- Print plain text when the output is piped: no banner, version line or borders, with the note about the server on stderr. `FORCE_COLOR=1` keeps the terminal's look.
- Commands that call the API write the note about the server (`FORMSPREE_API_URL`) to stderr in a terminal too, so stdout holds only the command's output.
- Check for updates in the background, at most once a day and only in a terminal, instead of before every command.
- Add `submissions list`, `get`, `delete` and `export`. In a terminal, `list` shows a page at a time and asks before the next one.
- `forms get` asks, in a terminal, whether to show the submissions of the form. `--submissions` shows them without asking, and `--no-submissions` does not ask.
- Add `--after` and `--before` to `submissions list`, for the submissions of a date range. A time without an offset is in the time zone of your computer.
- `submissions list` prints the number of submissions in the list above the first page.

## 0.9.0

- Fix option parsing to support dashes (#6)

## 0.8.0

- Automatically install the shim package (if applicable).
- Accept a `--no-shim` argument to skip installing it.

## 0.7.0

- Add special error message for missing Mailchimp audience ID.

## 0.6.0

- Improve helpfulness of error messages.

## 0.5.0

- Add version check.
- Better error messages for missing secrets.
- Update `yargs`.

## 0.4.0

- Move `common-tags` to regular dependencies.

## 0.3.0

- Add `secrets {add|update|delete}` commands.
- Improve some failure states to include more help info.

## 0.2.0

- Add `init` and `forms add` commands.

## 0.1.0

- Initial release.
