# The Formspree port returns API bodies, not unwrapped values

With `--json`, most commands print the API response body exactly as Formspree sent it, and agents and scripts depend on that output. So each operation of the Formspree port returns the typed API body, for example `{ forms: [...] }`, and the caller reads the one key it needs. If the port unwrapped the value, the command would have to rebuild the JSON. Top-level fields that the CLI does not declare, such as `next_steps` or new fields from the server, would then be lost.

## Considered Options

- Return the typed API body. This option was chosen.
- Return the unwrapped value and the raw body together. The interface gets larger, and the in-memory adapter has to produce both.
- Return only the unwrapped value and build the JSON in each command. This option changes the `--json` output for agents.
