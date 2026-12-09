<h1 align="center">Things 4</h1>

<p align="center">
  <b>A native macOS task manager in the spirit of Things 3.</b><br>
  Local-first, keyboard-first, with reminders on your iPhone and an API your AI agents can use.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3B82F6" alt="MIT licence"></a>
  <img src="https://img.shields.io/badge/macOS-14%2B-111?logo=apple" alt="macOS 14+">
  <img src="https://img.shields.io/badge/Swift-5.9-F05138?logo=swift&logoColor=white" alt="Swift 5.9">
  <img src="https://img.shields.io/badge/no%20account-no%20tracking-3DD68C" alt="No account, no tracking">
</p>

<p align="center">
  <img src="docs/screenshots/today.png" width="820" alt="The Today list with a cover image">
</p>

## Features

- **The Things 3 workflow**: Inbox, Today, This Evening, Upcoming, Anytime, Someday and Logbook, plus areas, projects, headings, checklists, tags, deadlines and repeating to-dos.
- **Know where everything stands**: six statuses (Backlog, Todo, In Progress, Waiting, Done, Canceled), priorities, estimates and "waiting on" for every to-do. An Active list gathers what is moving across all projects, and every project and area opens as a grouped list, a board or a table.
- **Scratchpad** (⇧⌘J): dump work thoughts in any shape, then turn them into to-dos in one review. Headings file lines into projects, indented lines become steps, and it reads “waiting on Sam”, “ask Feyikemi”, “by Friday”, “!!” and “30m”. Done lines are struck through and linked to their to-do.
- **Agents**: hand a to-do to Plain, Claude Code, Codex, Copilot or Gemini. Each to-do has a comment thread where agents post updates and ask questions, and you reply. Agents with a question waiting on you show a badge, and the project's notes act as the brief every agent reads.
- **People**: what you owe each person and what you're waiting on them for, how long each wait has lasted, one-click follow-ups and a 1:1 agenda to copy.
- **Where I left off**: pause an In Progress to-do and Things asks for one line about where you stopped, shown next time you open it.
- **Reviews**: Break It Down turns a vague to-do into steps or a project; Shut Down the Day (⌥⌘D) notes where things stand and moves leftovers to tomorrow; Weekly Review (⌥⌘R) goes card by card through quiet waits, stuck projects, vague and forgotten to-dos.
- **Ideas**: projects you haven't committed to yet, each a page of notes and research marked Raw, Researching or Ready. Start one now or save it for Someday, and its checkboxes become to-dos. Claude can read and add research through the MCP server, or copy an idea as a prompt.
- **Plan My Day** (⇧⌘D): say or type everything on your mind and Things sorts it into Today, most important first, matching the to-dos you already have. It works offline, and uses your AI provider or a local model when AI is on.
- **Keyboard-first**: Quick Entry from any app (⌃Space), Autofill links from Safari, Mail or Finder (⌃⌥Space), Quick Find (⌘F), and full undo.
- **Sync with your iPhone**: two-way sync with Apple Reminders through your own iCloud. Projects and areas become lists, and adding, completing or rescheduling on your phone shows up on your Mac. Reminders ring on your Mac, iPhone and Apple Watch.
- **Calendar events** from iCloud, Google and Outlook appear alongside Today and Upcoming.
- **Notes as pages**: live Markdown, plus drop-in links to emails, files and web pages.
- **Extras**: Notion-style cover images, a focus timer that logs time onto each to-do, a menu bar list, four dark themes, Markdown and PDF export, and an optional AI sidebar you can switch off.
- **Yours**: one SQLite file on your Mac, with no account, no servers and no telemetry.

<p align="center">
  <img src="docs/screenshots/project.png" width="820" alt="A project with tags and deadlines">
</p>

## Let your agents give you work

<p align="center">
  <img src="docs/agent.svg" width="820" alt="An agent adds a Learn Rust project to Things 4 and checks progress">
</p>

Things 4 has four ways in for other apps, scripts and AI agents. Set them up in **Settings › API**.

**MCP**: gives Claude Code, Codex, Copilot, Gemini, Cursor or your own harness tools such as `my_tasks`, `start_task`, `comment_on_task`, `finish_task`, `report_bug`, `project_overview`, `add_todo` and `search_todos`. Tell an agent “check Things” and it picks up what you assigned it.

```sh
claude mcp add --scope user things4 -- "/Applications/Things 4.app/Contents/MacOS/Things4" --mcp
```

**HTTP**: JSON on `127.0.0.1` only, with a bearer token from Settings or `~/Library/Application Support/Things4/api.json`.

```sh
curl http://127.0.0.1:7474/v1/tasks -H "Authorization: Bearer $TOKEN" \
  -d '{"title": "Read chapter 4", "when": "today", "tags": ["learning"], "reminder": "6pm"}'
```

**CLI**: install it with one click in Settings.

```sh
things4 add "Borrowing exercises" --when tomorrow --list "Learn Rust" --heading "Week 1"
things4 search --tag learning --completed-since 2026-11-01
```

**URL scheme**: Things 3's commands under `things4:///`, for Shortcuts, Raycast and web pages.

```
things4:///add?title=Read%20chapter%204&when=today&tags=learning
```

**Time on every to-do.** The focus timer, [Plain](https://github.com/mazidhee/plain) and your agents log focused time onto to-dos, so each one shows how long it took (projects add up their to-dos).

```sh
curl http://127.0.0.1:7474/v1/tasks/$ID/time -H "Authorization: Bearer $TOKEN" -d '{"minutes": 40, "note": "chapters 1-2"}'
things4 time --since monday      # totals per to-do
```

**Agents see where things stand.** Every to-do carries a `state` (`backlog`, `todo`, `in-progress`, `waiting`, `done`, `canceled`), a `priority` and an `estimate`, and can wait on a person or be blocked by another to-do.

```sh
curl -X PATCH http://127.0.0.1:7474/v1/tasks/$ID -H "Authorization: Bearer $TOKEN" -d '{"state": "waiting", "waiting_on": "Henry", "priority": "high"}'
curl "http://127.0.0.1:7474/v1/tasks?list=active" -H "Authorization: Bearer $TOKEN"   # in progress or waiting
```

**Agents organise their own work.** Each agent's to-dos are tagged with its name, so you can filter your tutor's tasks in one click. Set the name with `"env": {"THINGS4_SOURCE": "tutor"}` in the MCP config, or send an `X-Things-Source` header. If an agent names a project or area that doesn't exist yet, Things 4 creates it, and headings inside projects are created too.

`GET /v1` lists every endpoint. Dates accept `today`, `evening`, `friday`, `in 3 days`, `tomorrow 9am` or `2026-11-20@14:30`.

## Install

Build from source on macOS 14 or later. You need Xcode or the Command Line Tools.

```sh
git clone https://github.com/mazidhee/things-4.git && cd things-4
./build.sh                       # builds "build/Things 4.app" (universal)
./scripts/package.sh 1.1.0       # optional: build/Things4-1.1.0.dmg
cp -R "build/Things 4.app" /Applications/
```

The app is ad-hoc signed. On first launch, right-click it and choose **Open**.

## Development

```
Sources/Things4/
  Models/  Store/      data model and SQLite store with undo
  UI/      Settings/   AppKit views, lists, editor, popovers
  Support/             reminders, calendar, API server, MCP and CLI, export, Markdown
  AI/                  optional AI sidebar
```

To run the tests, use `"build/Things 4.app/Contents/MacOS/Things4" --selftest` for the store and parsers, or `--uitest` for the UI. Point `THINGS4_DB=/tmp/scratch.sqlite` at a scratch database so your own data stays untouched.

## Disclaimer

Things 4 is an independent project and is not affiliated with Cultured Code. *Things* is a trademark of Cultured Code GmbH & Co. KG.

## License

[MIT](LICENSE)
