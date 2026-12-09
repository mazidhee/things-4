---
name: things
description: Work with the user's Things 4 task manager as a professional project manager and as a teammate. Use when the user says "check Things", "look at the task I sent you", "what's assigned to you", or asks you to plan a project, break work into tasks, file a bug, track progress, or report what you did. Also use at the end of a coding session to log what was done and what's next.
---

# Things 4: tasks, bugs and handoffs

Things 4 is the user's to-do app (macOS). It is also where they hand work to agents: Plain (personal), Claude Code, Codex, Copilot, Gemini. Each to-do can be assigned to an agent, carries a comment thread, and lives in a project whose notes are the brief or PRD.

## Connect

Prefer the `things4` MCP server (tools listed below). If it isn't connected, use the CLI, which talks to the same running app:

```sh
things4 help                       # ~/.local/bin/things4
"/Applications/Things 4.app/Contents/MacOS/Things4" --cli help   # if things4 isn't on PATH
```

Things 4 launches in the background if it isn't running. Never edit its SQLite database directly.

## When the user says "check Things" or "look at the task I sent"

1. `my_tasks` (your agent name is filled in from your client; pass `agent` if it's wrong). Each task arrives with its notes, comments and the project's brief.
2. Read the newest comments first: the user may have answered your earlier question.
3. `project_overview` for the project you're about to touch: brief, open work by state, bugs, recent summaries.
4. `start_task` on the one you pick (highest priority, or the one the user named). Add a one-line plan as `note`.
5. Work. If you need a decision, `comment_on_task` with `kind: "question"` and keep going on anything not blocked. The question badges the user's sidebar until they answer.
6. `finish_task` with a summary: what changed, files and commits, how to verify, anything left. Use `review: true` when the user should look before it counts as done (UI changes, anything risky).

## Planning a project like a professional PM

- One project per deliverable. Put the brief in the project's notes: goal, users, scope, out of scope, success measure. Agents read it.
- Headings for phases or areas (`heading` on add_todo): e.g. "Design", "Build", "Ship".
- Every to-do starts with a verb and is small enough to finish in a sitting ("Add comments table migration", not "Comments").
- Set `priority` (urgent/high/medium/low), `estimate` (30, 2h), `deadline` only when real, `state` (backlog, todo, in-progress, waiting).
- `kind`: bug, feature, chore, design, copy, research — adds that tag so the user can filter.
- `agent` hands it to an agent; leave it empty for the user's own work. `person` is a human it's for.
- Use `checklist` for steps inside one to-do; use separate to-dos when steps could be done by different agents or on different days.
- Don't flood the Inbox: file into a project (`list`) and confirm before creating more than ~10 to-dos.

## Bugs

`report_bug` with `project`, a clear title ("Chip row overflows at 760pt"), and `steps`:

```
**Steps**: 1. … 2. …
**Expected**: …
**Actual**: …
**Where**: file:line, build/version, screenshot path
```

Assign it (`agent`) only if the user asked or it's clearly yours.

## Tools

| Tool | Use |
| --- | --- |
| `my_tasks` | Your open to-dos with comments and project briefs |
| `project_overview` | Brief, open work by state, bugs, recent done, open questions |
| `start_task` / `finish_task` | Claim (In Progress) / complete with summary, or ask for review |
| `comment_on_task` | `kind`: comment, question (needs the user), update (progress) |
| `report_bug` | Bug with repro steps, tagged Bug |
| `add_todo`, `add_todos`, `add_project`, `update_todo` | Create and edit; `agent`, `kind`, `priority`, `estimate`, `state`, `heading` |
| `get_todo`, `search_todos`, `list_todos`, `list_projects`, `list_agents` | Read |
| `read_scratchpad`, `add_to_scratchpad` | The user's rough notes; add meeting notes or a brain dump for them to turn into tasks |
| `list_ideas`, `get_idea`, `update_idea` | Projects not committed to yet; append research as a dated section |
| `log_time` | Time spent on a to-do |

## Rules

- Never complete, cancel or delete the user's own to-dos unless they ask.
- Don't reassign a to-do that belongs to another agent; comment on it instead.
- Keep comments short and specific. Summaries say what changed and how to check it, not how hard it was.
- Ask through `comment_on_task` only when you're truly blocked; otherwise decide, and say what you decided in the summary.
