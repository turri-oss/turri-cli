# Existing codebases

You do not have to start from an empty folder to use turri. With `turri login --global` run once (`~/.turri/config.turri.yaml`), starting `turri` inside an existing repository sets up a \*\*\*plain project in `plain/` automatically and opens there ([where turri opens](using.md#where-turri-opens)).

From there you can choose between two ways to work:

- **`turri` (standalone regeneration, the default)** sets `capture-from: ..` in `plain/config.turri.yaml`. Your existing codebase is read-only and never modified; captured \*\*\*plain is regenerated cleanly into `plain/plain_modules/`.
- **`turri --in-place` (building into the existing codebase)** sets `build-into: ..` alongside `capture-from: ..`. Regenerated code and new features are built directly inside your repository, alongside the code you already have.

## Capture a whole codebase

Capture reads an existing codebase and writes down what it does today as \*\*\*plain. First turri maps the repository in seconds with Tree-sitter - sorting code, tests and non-code files, resolving imports, and ordering files by build dependency with no model needed. Then the chat's agent captures the software at the user and interface level, using parallel writer and helper sub-agents on ~1,000-line slices when the repository is large:

- \*\*\*plain modules ordered in a `requires` chain, shared `template/` import modules, and exact public interfaces under `resources/`;
- non-code runtime files (templates, prompts, assets, data) copied into `plain/base` (`base-folder: base`);
- conformance test scenarios checked against a sandboxed copy of the original codebase, plus unit and conformance testing scripts written in `plain/test_scripts/` in the background;
- a coverage check (`capture_coverage`) ensuring no code is silently dropped, and a report in `plain/.turri/capture/report.md`.

Run it interactively in the chat:

```bash
cd ~/my-app
turri
```

```text
/capture
/capture --guide capture-guide.md     # steer module boundaries, concepts, naming and exclusions
```

Or run it unattended from the command line - turri asks nothing and exits when the capture ends (run the same command again to continue an interrupted capture):

```bash
turri capture my-app
turri capture my-app --guide capture-guide.md
turri capture ./my-app --into ../my-app-plain
```

Once the capture finishes, review the \*\*\*plain and `report.md` in `plain/`, and run `/regenerate` (or `turri regenerate`) to regenerate the implementation into `plain/plain_modules/`. Compare it against the original using conformance tests and `launch`; once you are satisfied, \*\*\*plain is your source of truth and the original codebase can be retired.

## Capture part of a codebase

A large or tangled codebase does not have to be captured in one go. Give `/capture` (or `turri capture`) words describing the functionality you want - in your own words, or naming a subfolder - and turri finds that piece in the codebase map: its entry points (routes, CLI commands, public APIs, screens), the code and shared helpers they reach, and the original tests covering them.

```text
/capture the billing functionality: invoices, payments and refunds
/capture the authoring functionality --guide authoring.md
/capture                                  # later, capture everything that remains
```

Unattended on the command line (write the folder as a path such as `.` or `./my-app` when combining a folder with words):

```bash
turri capture the billing functionality --guide billing.md
turri capture ./my-app the billing functionality
```

- **Each piece builds on the ones before.** Its modules continue their `requires` chain without recapturing what is already covered.
- **Unmentioned code waits.** Everything outside the piece is left for future pieces - or never captured at all when you only want \*\*\*plain for one subsystem.
- **Continue from `plain/`.** Once inside `plain/`, `/capture <next piece>` continues capturing from the parent codebase without switching directories.

## Building into an existing codebase

When you want to keep working inside your existing repository rather than regenerating a separate codebase in `plain_modules/`, start turri with `--in-place`:

```bash
cd ~/my-app
turri --in-place
```

turri sets up `plain/config.turri.yaml` with `build-into: ..` (and switches a `plain/` project opened without `--in-place` to `build-into: ..`, as long as no module has been built in `plain_modules/` yet). Every pulse then builds directly in your repository:

- **New features need no capture first.** Describe a new feature in the chat and turri writes \*\*\*plain for that feature alone and builds it onto your existing code, keeping your project's structure, conventions and existing tests.
- **Untouched code stays as it is.** Files and code that no \*\*\*plain functional spec describes are kept intact. Even regenerating from scratch in place (`/regenerate <module> from scratch`) only takes out and rebuilds the code belonging to tracked functional specs.
- **Safe in-place pulses, your `.git` untouched.** turri never writes to your `.git`. It keeps its own history, code map (`.turri-codemap.json`, recording which files implement each functional spec), and working notes in `.turri/build-into/` at the repository root. Any manual edits or `git pull` changes you make between pulses are committed into turri's history as found and built on, while a pulse that fails rolls back cleanly to where it started.
- **Tests and launch run in place.** Testing scripts reuse your installed dependencies (`node_modules`, `.venv`, build caches) directly without copying the repository, and `launch` starts your application where it lives rather than exporting to `dist/`.

## Workflow: capture a feature and regenerate it into an existing codebase

Combining partial capture with `--in-place` lets you bring an existing codebase under regenerative control one feature at a time - capturing a feature as it works today, evolving its \*\*\*plain definition, and regenerating it back into the repository:

1. **Configure global models once** (if you haven't already):

   ```bash
   turri login --global
   ```

2. **Open your repository in place:**

   ```bash
   cd ~/my-app
   turri --in-place
   ```

   turri sets up `plain/` with `build-into: ..` and `capture-from: ..` and opens the chat there, leaving your code and `.git` untouched.

3. **Capture the feature you want under \*\*\*plain:**

   ```text
   /capture the password reset flow
   /capture the password reset flow --guide reset-guide.md   # optional guidance
   ```

   *(Or unattended from your shell: `turri capture --in-place the password reset flow`.)*

   turri maps `my-app`, traces the password reset endpoints, handlers, helpers and tests, writes the \*\*\*plain module, interface files and conformance scenarios into `plain/`, and generates unit and conformance testing scripts in `plain/test_scripts/` wired to your repository.

4. **Review and evolve the \*\*\*plain definition.** Read the captured `.plain` file and `.turri/capture/report.md` to check what the code currently does. You can regenerate it as-is first to bring the feature under turri's code map and conformance suite, or evolve its behaviour first - by editing `.plain` or asking in the chat:

   > Expire reset tokens after 15 minutes instead of 24 hours, and invalidate active sessions when a password is reset.

   turri updates the \*\*\*plain specification and scenarios so you can review the change before any code is touched.

5. **Regenerate into the codebase.** Run `/regenerate` in the chat (or let turri start the pulse when you ask for the change, or run `turri regenerate` inside `plain/`). turri regenerates the password reset implementation directly inside `~/my-app`, running your existing unit tests alongside the feature's unit and conformance tests until everything passes. Unrelated code in `~/my-app` stays untouched.

6. **Commit and expand at your own pace.** Check `git status` and `git diff` in your repository as usual, and commit `plain/`, `.turri/` (whose `.gitignore` ignores machine-local logs, caches and histories while keeping `.turri/build-into/`), and the regenerated code. Whenever you touch another area of the codebase next - `/capture the billing functionality` - it extends the \*\*\*plain module chain in place.

For the full reference on how capture maps code, coordinates sub-agents, checks coverage and resumes interrupted runs, see [Capture](capture.md).
