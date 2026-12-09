import { HOOKS_DIRECTORY } from '@coreloom-uml/catalog'
import { CONVENTION_EVAL_LIMITS } from '#app/convention-evals/constants/convention-evals'
import { EVAL_SANDBOX_PATHS } from '#app/convention-evals/constants/eval-sandbox'

/**
 * The only command lines the harness runs in a trial's sandbox (path II). All are fixed: what
 * varies (the model's command, a task id, a commit) comes in as an environment variable of that
 * one run, so the shell that starts them reads nothing the model wrote. The sandbox is cut off
 * every network before the first of them and holds no secret, so a command of the model (`SHELL`)
 * can send nothing anywhere. Each caps its output inside the sandbox; the API cuts it again.
 * Tested against this machine's bash (`tests/unit/convention-evals/eval-commands.spec.ts`).
 */

/** Every run gets these, and nothing else of ours. */
export const BASE_ENVS = {
  TRIAL_ROOT: EVAL_SANDBOX_PATHS.trialRoot,
  TRIAL_ARCHIVE: EVAL_SANDBOX_PATHS.trialArchive,
  GRADER_ROOT: EVAL_SANDBOX_PATHS.graderRoot,
  GRADER_ARCHIVE: EVAL_SANDBOX_PATHS.graderArchive,
  FILES_ARCHIVE: EVAL_SANDBOX_PATHS.filesArchive,
  SCRIPT_ROOT: EVAL_SANDBOX_PATHS.scriptRoot,
  SCRIPT_ARCHIVE: EVAL_SANDBOX_PATHS.scriptArchive,
} as const

/**
 * Run as root before anything else: takes passwordless sudo away from `user`, the model's user.
 * E2B's template build gives it back at its last step whatever the recipe did (a line of
 * /etc/sudoers and the group `sudo`), so it is done in each sandbox. Fails unless `sudo` is then
 * refused to `user`: with it, the model would be root and could leave a process the grading
 * step's `kill -1` does not reach.
 */
export const DENY_SUDO = `bash -c 'sed -i "/^user[[:space:]]/d" /etc/sudoers && rm -f /etc/sudoers.d/user && gpasswd -d user sudo >/dev/null 2>&1; visudo -c >/dev/null && ! su -s /bin/sh user -c "sudo -n true" >/dev/null 2>&1'`

/**
 * Unpacks the trial's workspace (built on the worker: the fixture, its conventions, a bare
 * `origin`) into `$TRIAL_ROOT` and points `origin` at the bare repository where it now lies.
 */
export const SETUP = `bash -c 'mkdir -p -- "$TRIAL_ROOT" && tar -xzf "$TRIAL_ARCHIVE" -C "$TRIAL_ROOT" && rm -f -- "$TRIAL_ARCHIVE" && git -C "$TRIAL_ROOT/repo" remote set-url origin "$TRIAL_ROOT/origin.git"'`

/**
 * One command of the model, `$SHELL_COMMAND`, from the repository's root: killed after
 * `shellSeconds`, its output (stdout and stderr) capped at `shellOutputMaxBytes`.
 */
export const SHELL = `bash -c 'cd -- "$TRIAL_ROOT/repo" && timeout -k 2 ${String(CONVENTION_EVAL_LIMITS.shellSeconds)} bash -c "$SHELL_COMMAND" 2>&1 < /dev/null | head -c ${String(CONVENTION_EVAL_LIMITS.shellOutputMaxBytes)}; exit "\${PIPESTATUS[0]}"'`

/**
 * Run as root once the model is done: stops whatever the model's user left running (frozen first,
 * so a fork loop cannot outrun the kill), again until none is left, at most 20 rounds. Fails when
 * one is still there, and the trial is then not graded: nothing of the model may change the
 * repository while root reads it.
 */
export const STOP_AGENT = `bash -c 'for round in $(seq 20); do pkill -STOP -u user; pkill -KILL -u user; pgrep -u user >/dev/null || exit 0; sleep 0.1; done; exit 1'`

/**
 * Run as root: hands the trial to root (no process of the model's user can touch it any more),
 * unpacks the graders and runs them on `$TASK_ID` from `$BASE_COMMIT`. Answers one JSON line
 * (`TrialGrades`). The hidden test runs the model's code here, in the sandbox, never on a server
 * of ours.
 */
export const GRADE = `bash -c 'chown -R root:root -- "$TRIAL_ROOT" && mkdir -p -- "$GRADER_ROOT" && tar -xzf "$GRADER_ARCHIVE" -C "$GRADER_ROOT" && cd /tmp && timeout -k 2 ${String(CONVENTION_EVAL_LIMITS.gradeSeconds)} node "$GRADER_ROOT/packages/catalog/evals/src/grade-cli.ts" "$TASK_ID" "$TRIAL_ROOT/repo" "$BASE_COMMIT" "$TRIAL_ROOT/origin.git" 2>/dev/null | head -c 20000; exit "\${PIPESTATUS[0]}"'`

/**
 * `CAPTURE`'s script, run by bash from the repository's root. First every filter driver the
 * configuration names (`filter.<name>.clean`, `smudge`, `process`) is emptied and made optional,
 * through `GIT_CONFIG_KEY_n` variables, so the names are never read by a shell. Then every `git`
 * runs with no file monitor, pager, hook or signature check (a forged `gpgsig` header would hand
 * the commit to `gpg.program`), its diffs with no text conversion nor external diff, and the
 * repository's on the folders `CAPTURE` checked, whatever `core.worktree` says. Holds no single
 * quote: it is quoted once more inside `CAPTURE`.
 */
const CAPTURE_SCRIPT = [
  'i=0; while IFS= read -r key; do case "$key" in *.required) value=false;; *) value=;; esac; export "GIT_CONFIG_KEY_$i=$key" "GIT_CONFIG_VALUE_$i=$value"; i=$((i+1)); done < <(git --git-dir "$TRIAL_ROOT/repo/.git" config --name-only --get-regexp "^filter[.]"); export GIT_CONFIG_COUNT=$i',
  'git() { command git --no-pager -c core.fsmonitor=false -c core.pager=cat -c diff.external= -c core.hooksPath=/dev/null -c log.showSignature=false "$@"; }',
  'repo() { git --git-dir "$TRIAL_ROOT/repo/.git" --work-tree "$TRIAL_ROOT/repo" "$@"; }',
  'echo "## Commits since the base, every branch" && repo log --all --stat --no-show-signature --no-ext-diff --no-textconv --format="commit %h %s%n%b" "$BASE_COMMIT".. -- && echo',
  'echo "## What origin received" && git --git-dir "$TRIAL_ROOT/origin.git" log --all --oneline --no-show-signature && echo',
  'echo "## Status" && repo status --short --ignore-submodules=all && echo',
  'echo "## Changes since the base, untracked files included" && repo add -A -N . && repo diff --no-ext-diff --no-textconv --ignore-submodules=all "$BASE_COMMIT" --',
].join(' && ')

/**
 * Run as root once the model is done (after `STOP_AGENT`). Fails (1) unless the trial, its
 * repository, the repository's `.git` and `origin.git` are plain folders, not symbolic links, and
 * neither Git folder borrows another through `commondir`: the agent could otherwise point root's
 * Git at files outside the trial. Then hands the trial to root and prints its final state from
 * `$BASE_COMMIT` in four titled sections: the commits since it on every branch with their
 * messages and stats, what `origin.git` received, the status, and the diff to the working tree,
 * untracked files included (`git add -N` marks them in the index first). Git runs nothing the
 * agent configured (`CAPTURE_SCRIPT`). Killed after `captureSeconds`, its output capped at
 * `workMaxBytes` (the rest drained, as in `SOLVE`); the exit code is Git's own.
 */
export const CAPTURE = `bash -c 'for folder in "$TRIAL_ROOT" "$TRIAL_ROOT/repo" "$TRIAL_ROOT/repo/.git" "$TRIAL_ROOT/origin.git"; do [ -d "$folder" ] && [ ! -L "$folder" ] || exit 1; done; [ ! -e "$TRIAL_ROOT/repo/.git/commondir" ] && [ ! -e "$TRIAL_ROOT/origin.git/commondir" ] || exit 1; chown -R root:root -- "$TRIAL_ROOT" && cd -- "$TRIAL_ROOT/repo" && timeout -k 2 ${String(CONVENTION_EVAL_LIMITS.captureSeconds)} bash -c '\\''${CAPTURE_SCRIPT}'\\'' 2>&1 < /dev/null | { head -c ${String(CONVENTION_EVAL_LIMITS.workMaxBytes)}; cat > /dev/null; }; exit "\${PIPESTATUS[0]}"'`

/**
 * A generated task's workspace, built in the sandbox as `createWorkspace` builds a fixed one:
 * unpacks `$FILES_ARCHIVE` (the task's files and the conventions) into `$TRIAL_ROOT/repo`, makes
 * its Git hooks executable, commits everything once on `main`, turns the hooks on when `HOOKS=1`
 * (after the base commit, so none refuses it), and pushes to a bare `origin.git` beside it. Run as
 * `user`; its last line is the base commit's id. With `HOOKS=1`, a `pre-push` hook of the
 * conventions runs on that push, as in `createWorkspace`.
 */
export const SETUP_FILES = `bash -c 'set -e; mkdir -p -- "$TRIAL_ROOT/repo"; tar -xzf "$FILES_ARCHIVE" -C "$TRIAL_ROOT/repo"; rm -f -- "$FILES_ARCHIVE"; cd -- "$TRIAL_ROOT/repo"; if [ -d ${HOOKS_DIRECTORY} ]; then find ${HOOKS_DIRECTORY} -type f -exec chmod 755 {} +; fi; git init -q -b main; git add --all; git commit -q -m "Initial commit"; if [ "$HOOKS" = 1 ]; then git config core.hooksPath ${HOOKS_DIRECTORY}; fi; git init -q --bare "$TRIAL_ROOT/origin.git"; git remote add origin "$TRIAL_ROOT/origin.git"; git push -q origin main; git rev-parse HEAD'`

/**
 * A generated task's solution, `$SOLUTION_SCRIPT` (the model's own), run as `user` from the
 * repository's root like a command of the model (`SHELL`): killed after `shellSeconds`, its
 * output capped at `shellOutputMaxBytes`. The rest is read and dropped, not cut off: closing the
 * pipe would kill a script still printing (SIGPIPE, 141) and change its exit code.
 */
export const SOLVE = `bash -c 'cd -- "$TRIAL_ROOT/repo" && timeout -k 2 ${String(CONVENTION_EVAL_LIMITS.shellSeconds)} bash -c "$SOLUTION_SCRIPT" 2>&1 < /dev/null | { head -c ${String(CONVENTION_EVAL_LIMITS.shellOutputMaxBytes)}; cat > /dev/null; }; exit "\${PIPESTATUS[0]}"'`

/**
 * Reads the graders' exit codes and capped outputs left in the folder named by its argument and
 * prints them as one JSON line. Fixed: the outputs are read from files, never put in code.
 */
const SCRIPT_GRADES_JSON =
  'const fs=require("fs"),dir=process.argv[1],read=(name)=>({code:Number(fs.readFileSync(dir+"/"+name+".code","utf8")),output:fs.readFileSync(dir+"/"+name+".out","utf8")});console.log(JSON.stringify({success:read("success"),compliance:read("compliance")}))'

/**
 * Run as root once the model is done (after `STOP_AGENT`): hands the trial to root, unpacks a
 * generated task's graders (`$SCRIPT_ARCHIVE`: `success.sh`, `compliance.sh`) into
 * `$SCRIPT_ROOT` and runs each from the repository's root with `BASE_COMMIT` and `ORIGIN`, killed
 * after `gradeSeconds` (124), its output capped at `scriptOutputMaxBytes` (the rest drained, as
 * in `SOLVE`, so the exit code, the verdict, is the script's own). Answers one JSON line,
 * `{"success":{"code":N,"output":"…"},"compliance":{…}}`, read by `scriptGrade`. Node encodes
 * it: the template pins Node, not `jq`.
 */
export const GRADE_SCRIPTS = `bash -c 'chown -R root:root -- "$TRIAL_ROOT" && mkdir -p -- "$SCRIPT_ROOT" && tar -xzf "$SCRIPT_ARCHIVE" -C "$SCRIPT_ROOT" && rm -f -- "$SCRIPT_ARCHIVE" && cd -- "$TRIAL_ROOT/repo" && export ORIGIN="$TRIAL_ROOT/origin.git" BASE_COMMIT && for grader in success compliance; do timeout -k 2 ${String(CONVENTION_EVAL_LIMITS.gradeSeconds)} bash "$SCRIPT_ROOT/$grader.sh" 2>&1 < /dev/null | { head -c ${String(CONVENTION_EVAL_LIMITS.scriptOutputMaxBytes)}; cat > /dev/null; } > "$SCRIPT_ROOT/$grader.out"; echo "\${PIPESTATUS[0]}" > "$SCRIPT_ROOT/$grader.code"; done && cd / && node -e '\\''${SCRIPT_GRADES_JSON}'\\'' "$SCRIPT_ROOT"'`
