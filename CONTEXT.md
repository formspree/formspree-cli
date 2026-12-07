# Formspree CLI

The command line tool that people and AI agents use to manage their Formspree accounts, projects, forms and submissions.

## Language

**Formspree port**:
The CLI's one way to ask Formspree for accounts, projects, forms, submissions and exports. Commands use it and never build a request themselves.
_Avoid_: API client, client, v1 call

**Refusal**:
An answer from Formspree that says no to a request, with a problem that names the reason, such as `project-not-empty`.
_Avoid_: error response, rejection
