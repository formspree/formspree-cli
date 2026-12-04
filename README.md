# Formspree CLI

The command line interface for [Formspree](https://formspree.io).

## Installation

The CLI needs Node 24 or later. Run this command to install the CLI:

```bash
npm i -g @formspree/cli
```

The install adds the `formspree` command to your path.

## Logging in

Run this command to log in through your browser:

```bash
formspree login
```

The CLI prints a link and a code, and opens the link in your browser. In the browser, make sure that the code is the same as the code in your terminal. Then approve the login. If you use SSH or the `--no-browser` flag, the CLI only prints the link. You open the link yourself.

The CLI stores the token in `~/.config/formspree/credentials.json`. If `$XDG_CONFIG_HOME` is set, the CLI stores the token in `$XDG_CONFIG_HOME/formspree` instead. The CLI refreshes the token in the background. If the login is revoked or expires, run `formspree login` again.

You do not have to log in first. In a terminal, a command that needs a login and finds none offers to log in now. If you say yes, the command continues after you log in. If you say no, the command stops. Outside a terminal, the command stops and does not ask.

`formspree whoami` lists the accounts that you are logged in to. `formspree logout` revokes the login and removes the stored token.

### API keys for CI and scripts

In CI (continuous integration) and in scripts, nobody can approve a login in a browser. Use an account API key (`fsk_...`) there. Give the key with the `--key` (`-k`) flag, or set the `FORMSPREE_API_KEY` environment variable. The CLI then uses the key in place of the stored login:

```bash
FORMSPREE_API_KEY=<your-api-key> formspree whoami
```

The CLI uses a key as it is and does not refresh it. If the server rejects the key, fix or replace the key. A new login does not fix this problem. A key needs no login, so `formspree login` does not accept a key. While `FORMSPREE_API_KEY` is set, the CLI uses the key instead of any login.

`formspree deploy` uses neither a login nor an API key. It still uses a deploy key.

## Projects and forms

After you log in or set an API key, you can manage projects and forms with these commands:

```bash
formspree projects list
formspree projects create "Marketing site"
formspree projects get <project-id>
formspree projects rename <project-id> "Docs site"
formspree projects delete <project-id>

formspree forms list --project <project-id>
formspree forms create "Contact" --project <project-id> --email you@example.com --app slack
formspree forms get <form-id>
formspree forms update <form-id> --webhook https://example.com/hook
formspree forms delete <form-id>
```

A form has two IDs. The CLI shows the form ID, for example `form_2pn3z4prqzza1`. The endpoint of the form uses the hashid, for example `xyzabcde` in `https://formspree.io/f/xyzabcde`. The endpoint is the URL that receives the submissions. Use the hashid in the code of your site. Every command that takes a form accepts either ID.

### Creating projects and forms

In a terminal, `projects create` and `forms create` ask for each value that you did not give. Use these keys to answer:

- Use the arrow keys to pick an item from a list.
- Press Space to select an app.
- Press Enter to skip an optional question.
- Press Ctrl+C to stop the command. The command creates nothing.

A name, `--project`, `--project-name`, or `--account` on the command line answers its own question. The command still asks the other questions:

```bash
formspree forms create "Contact" --project <project-id>
```

If you give an option that sets the contents of the form, for example `--email` or `--from`, the command asks no questions. It creates the form from the options alone.

`forms create` prints these items:

- The endpoint of the form.
- An HTML snippet to paste into your site.
- A link to more code examples in the dashboard.
- The steps that remain, for example to verify an email address or to connect an app.

If you do not give `--project`, the form goes into the project that `--project-name` names. If that project does not exist, the CLI makes it. If you give neither option, the form goes into "Default Project".

Flags set the name, the key, the redirect, and the reCAPTCHA of a form. Flags also set its email, webhook, and app actions. For field rules, and for anything else that a form in `formspree.json` can hold, give a JSON file with `--from`. You can also pipe the JSON in with `--stdin`. If a flag and the file set the same value, the flag wins:

```bash
formspree forms create --from contact.json --project <project-id>
```

```json
{
  "name": "Contact",
  "fields": { "email": { "type": "email", "required": true } },
  "actions": [{ "type": "email", "to": "you@example.com" }]
}
```

### Updating and deleting

`forms update` changes only the values that you give. It adds or replaces fields by field name, and actions by action type. It cannot remove a field or an action.

`forms delete` asks before it deletes. Where nobody can answer, give `--yes`. If you run the command in a terminal without a form ID, it lists your forms so that you can pick one.

`projects delete` works the same way, with one difference. Formspree only deletes a project that has no forms, so the command deletes the forms of the project first. In a terminal, the command names the forms and asks once for all of them. With `--yes`, the command also needs `--forms` before it deletes anything:

```bash
formspree projects delete <project-id> --yes --forms
```

Without `--forms`, the command does not change a project that has forms.

You cannot undo a delete. When you delete a form, its submissions are deleted too. When you delete a project, its email templates, its deployment history, and the API keys that are limited to it are deleted too. An API key that is limited to one project cannot delete that project.

After you delete a form, the server takes a short time to remove it. Until the server removes the form, you cannot delete its project. The command waits up to 30 seconds. If the server is still not done, nothing is lost. Run `projects delete` again.

### Opening the dashboard

`formspree open` opens a dashboard page in your browser:

```bash
formspree open               # the dashboard
formspree open <form-id>     # a form's page
formspree open <project-id>  # a project's page
formspree open docs          # the help site
```

The command also prints the link. With `--url`, it prints only the link and opens nothing. If no browser is available, the command does the same. This happens over SSH, or when the output of the command is piped.

### Reading submissions

`submissions list` shows the submissions of a form, newest first, in pages of 20. The first line gives the number of submissions in the list:

```bash
formspree submissions list <form-id>
formspree submissions list <form-id> --all --json   # every submission, as JSON
```

In a terminal, the command asks before it shows the next page. Where nobody can answer, it prints the command for the next page, with `--cursor`. Use `--limit` to change the page size, up to 100. Use `--no-content` to list only the IDs and times.

Use `--after` and `--before` to list only the submissions of a date range:

```bash
formspree submissions list <form-id> --after 2026-12-01 --before 2026-12-08
formspree submissions list <form-id> --after 2026-12-01T09:00:00Z
```

These rules apply to the two options:

- A submission that arrived at exactly the `--after` time is in the list. A submission that arrived at exactly the `--before` time is not in the list.
- A value is a date, for example `2026-12-01`, or a date and a time, for example `2026-12-01T09:00`. A date alone is the start of that day.
- A value without an offset is in the time zone of your computer. The API is different, because it reads such a value as UTC. To give an exact time, add `Z` or an offset, for example `+01:00`.
- The first line of the output shows the date range in your time zone. With `--json`, `total_count` in the response is the number of submissions in the date range.
- A cursor keeps the date range of its first page. Do not give `--after` or `--before` together with `--cursor`. A cursor does not keep `--limit` or `--no-content`, so the command for the next page includes them.

`forms get` asks in a terminal if you want to see the submissions of the form. Give `--submissions` to show them without the question, or `--no-submissions` to skip it. With `--json --submissions`, the first page of submissions goes in the same JSON document as the form.

`submissions get <submission-id>` shows one submission. `submissions delete <submission-id>` deletes one, and asks first. Where nobody can answer, give `--yes`. A submission ID is unique across Formspree, so these two commands do not need the form. If you run `submissions delete` in a terminal without a submission ID, it asks for the form, then lists its newest submissions so that you can pick one. Give `--form` to skip the question about the form.

`submissions export` makes a file of all the submissions of a form, and prints a link to it. An export has no date range:

```bash
formspree submissions export <form-id> --format csv
```

The command waits until the file is ready. The link works for one hour. To get a new link, run `formspree submissions export --id <export-id>`. This command does not need the form. With `--no-wait`, the command prints the export when it starts, and does not wait.

### Testing a submission

`forms validate` tests a submission against the rules of a form. It does not send the submission, and it needs no login:

```bash
formspree forms validate <form-id> email=ada@example.com message=Hello
```

If the submission is not valid, the command exits with 1.

## Scripts

If a script runs the CLI, these rules apply:

- The create commands ask questions only in a terminal. If the input is piped, they ask nothing. If you give `--json`, `--no-interactive`, or an option that sets the contents of a form, they also ask nothing.
- `--json` prints the result as JSON on stdout, and nothing else. Every command accepts it. For the commands that call the API, the result is the response from the API.
- When you pipe the output to a file or to another program, the output is plain text. It has no banner, no version line, and no borders around the details of a new form or the next steps. The note about which server is in use goes to stderr. If you set `FORCE_COLOR=1`, the output looks the same as in a terminal, with colors.
- If the input is piped or you give `--json`, a command never offers a login. If there is no login, the command tells you how to get one and exits with 4.
- `--idempotency-key <key>` on `projects create` and `forms create` makes a retry safe. For 24 hours, the same key with the same options returns the first result. The command does not create a second project or form.

### AI agents

When an AI coding agent runs a command, the command prints JSON without a flag. On success, it prints the result. On failure, it prints the error with its `next_steps`. Give `--no-json` to get plain text instead.

The CLI uses two conditions to detect an agent. First, the output does not go to a terminal. Second, an agent environment variable is set. `AI_AGENT` is a shared variable that agents are starting to use. Many agents also set their own variable, for example `CLAUDECODE`, `CURSOR_AGENT`, `CODEX_SANDBOX`, `GEMINI_CLI`, or `OPENCODE`. A person who types in a terminal gets the usual output, also inside the session of an agent.

The `--help` output of every command ends with examples. An agent learns a command from these examples. If an option is mistyped, the CLI gives a short error that names the option that was probably meant.

An agent has no browser to log in with. The login then has two commands, and you approve it between them:

1. The agent runs `formspree login --json`. This command starts a login, prints the link and the code as JSON, and returns immediately.
2. The agent gives you the link. You open the link and approve the login.
3. The agent runs `formspree login --complete`. This command waits up to one minute for your approval and stores the login. To change the wait time, give `--wait <seconds>`.

If you did not approve yet, `formspree login --complete` says so with `"retryable": true`. The agent can run it again. When a command finds no login, it points the agent to these steps. An API key in `FORMSPREE_API_KEY` also works, and it needs no approval.

### Exit codes

| Code | Meaning                                                                |
| ---- | ---------------------------------------------------------------------- |
| 0    | The command succeeded.                                                 |
| 1    | The command failed. The API refused the request, or an error occurred. |
| 2    | The command line is not valid. Correct it and run the command again.   |
| 3    | Not found. The API has no item with that ID that this login can see.   |
| 4    | There is no login or key, or the API does not accept the login or key. |
| 130  | You stopped the command with Ctrl+C.                                   |

### Errors with `--json`

With `--json`, a failure also prints JSON on stdout, with an exit code from the table above. If the API refused the request, the JSON is the error from the API, unchanged. If the CLI stopped the command itself, the JSON has the same shape. One parser can read both:

```json
{
  "ok": false,
  "error": {
    "code": "CONFIRMATION_REQUIRED",
    "message": "Pass --yes to delete a form when nobody can confirm it"
  },
  "detail": "Pass --yes to delete a form when nobody can confirm it",
  "retryable": false,
  "next_steps": [
    {
      "step": "confirm",
      "detail": "Run the command again with --yes. The form and its submissions are deleted for good."
    }
  ]
}
```

The fields have these meanings:

- `error.code` is a stable name that your code can branch on. The codes from the CLI are `INVALID_USAGE`, `MISSING_ARGUMENT`, `CONFIRMATION_REQUIRED`, `INVALID_INPUT`, `NOT_LOGGED_IN`, `INVALID_KEY`, and `REQUEST_FAILED`. Some other codes are for `login`, `deploy`, `logout`, and the local `formspree.json` file.
- `retryable` is a boolean. If it is `true`, the same command can succeed later without changes.
- If a step in `next_steps` is a command that you can run as it is, the step has a `command` field. An example is `formspree login`. This command is never the same as the command that you typed.

## Development

The CLI is written in TypeScript, in `src/`. Node runs the TypeScript source directly, so you do not need a build step during development:

```bash
npm install
node src/cli.ts --help
```

These scripts are available:

- `npm test` runs the tests with vitest.
- `npm run typecheck` finds type errors in the source and in the tests.
- `npm run build` compiles `src/` to `dist/`. npm publishes `dist/`. `npm pack` and `npm publish` run the build first.
- `npm run format` formats all files with Prettier.
- `npm run release` publishes a new version.
