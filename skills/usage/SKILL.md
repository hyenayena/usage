---
name: usage
description: See how many tokens the models, roles and chats took, and set limits of a day or switch off extra model calls, with the usage console command. Use when the user asks what something cost, wants to save tokens, or a line says a limit is used up.
commands: usage
---

# Tokens and limits

Console tool: `mcp__yena__run_command`.

- `usage show`: today by provider. `usage show week --by model`, `usage show month --by role`, `usage show --by purpose --here` (this chat with its subchats). `--by work`: each subchat. `--by agent`: Claude's own agents, how many runs, failures and actions; how good the work of a role was is in `team stats`.
- `usage limit`: the limits. `usage limit gemini 500k`, `usage limit all 3m`, `usage limit all none`: the user is asked.
- `usage extra`: model calls nobody asked for. `usage extra router off`: the user is asked.

When a line says a limit is used up, do not try the same again. Do the work yourself, give it to another provider that has room, or tell the user which limit it is and what waits. Never ask to raise a limit just to go on; say what it would be for.

"about" means the provider told no numbers. Say so when you pass such a number on.
