# usage

Counts the tokens of every model and role, and keeps the limits and switches the user sets.

| | |
|---|---|
| Category | `integration` |
| Commands | `usage` |
| Skill | [skills/usage/SKILL.md](skills/usage/SKILL.md), how an assistant uses it |
| Depends on | `core` (text kit), `chat` (it tells what each turn took and asks before a model is started) |
| Data | `<YENA_DATA>/usage/months/<year>-<month>.jsonl` (13 months), `<YENA_DATA>/usage/rules.json` |
| Not exported | nothing |

No model is called for any of this: the numbers come from the providers' own answers. Where a provider tells none, the number is reckoned from the size of the chat or the text and shown as "about". No texts are kept, only numbers, the model, the role, the purpose and the chat's id.

- **Counted**: chats, subchats, team steps, pictures and the extra calls of every provider. A one-shot `ask` in a window is not counted yet, nor is speech, which is not paid by the token.
- **Agents**: what the provider's own agents took is counted apart, on their own model, with how many runs they had and how those went: `usage show --by agent`. Only Claude has such agents, and the last call of one in the background is not told. Notes from before 0.1.1 have them in the numbers of the chat's model.
- **Work**: `usage show --by work` shows each piece of work of a team or subchat (s1.2).
- **Limits**: of a day, for a provider or for all together. At a limit no subchat, team step, picture, report turn or extra call begins. The user's own messages always go. What a model reads again from its cache does not count.
- **Extra calls**: `auto`, `router` and `character` can each be switched off, here or in the settings, tab Usage. Claude Code answers its own auto mode by itself, so the switch `auto` does not reach it.

## Development

`mod check <folder>` compares the module with yena's layout, `mod test <folder>` runs its typecheck and tests, and `mod install <folder>` turns it on.
