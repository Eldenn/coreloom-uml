import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HOOKS_DIRECTORY, ProviderKind } from '@coreloom-uml/catalog'
import { Condition, createWorkspace, EVAL_TASKS, GRADER_ENTRY } from '@coreloom-uml/catalog/evals'
import { test } from '@japa/runner'
import {
  CONVENTION_EVAL_LIMITS,
  EvalAgent,
  EvalPath,
} from '#app/convention-evals/constants/convention-evals'
import { EVAL_PRICES } from '#app/convention-evals/constants/eval-prices'
import { EVAL_TEMPLATE, evalTemplateCommands } from '#app/convention-evals/constants/eval-sandbox'
import {
  CAPTURE,
  GRADE_SCRIPTS,
  SETUP,
  SETUP_FILES,
  SHELL,
  SOLVE,
} from '#app/convention-evals/services/eval-commands'
import { costOf, priceOf } from '#app/convention-evals/services/eval-cost'
import { routeOf, tasksFor } from '#app/convention-evals/services/eval-plan'
import { buildGraderArchive } from '#app/convention-evals/services/grader-bundle'
import { packWorkspace, scriptGrade } from '#app/convention-evals/services/trial-sandbox'

/** Runs a fixed command line with this machine's bash, its variables only. */
function bash(command: string, envs: Record<string, string>) {
  return spawnSync('bash', ['-c', command], {
    env: { PATH: process.env.PATH, ...envs },
    encoding: 'utf8',
  })
}

test.group('Convention tests - paths and prices', () => {
  test('every kind runs on the harness, a saved Anthropic or OpenAI key included', ({ assert }) => {
    for (const kind of Object.values(ProviderKind)) {
      assert.deepEqual(
        routeOf(kind),
        { path: EvalPath.Harness, agent: EvalAgent.Harness, providerHost: null },
        kind,
      )
    }
  })

  test('prices a listed model, an unknown one as its provider most expensive, a subscription as its provider', ({
    assert,
  }) => {
    assert.deepEqual(
      priceOf(ProviderKind.Anthropic, 'claude-sonnet-5-5'),
      EVAL_PRICES.anthropic['claude-sonnet-5-5'],
    )
    assert.deepEqual(
      priceOf(ProviderKind.Anthropic, 'claude-next'),
      EVAL_PRICES.anthropic['claude-fable-5-1'],
    )
    assert.deepEqual(
      priceOf(ProviderKind.ClaudeCode, 'sonnet'),
      EVAL_PRICES.anthropic['claude-sonnet-5-5'],
    )
    assert.deepEqual(
      priceOf(ProviderKind.OpenAICodex, 'gpt-6.1-sol'),
      EVAL_PRICES.openai['gpt-6.1-sol'],
    )
    assert.isNull(priceOf(ProviderKind.Ollama, 'qwen3'))
    // The record's estimate for Claude Code: about $0.105 a trial.
    const trial = costOf(
      { input: 0, cachedInput: 198_000, cacheWrite: 22_000, output: 3000 },
      EVAL_PRICES.anthropic['claude-sonnet-5-5'],
    )
    assert.closeTo(trial, 0.1048, 0.0001)
  })

  test('the tasks of a configuration are those that grade a rule it holds', ({ assert }) => {
    assert.lengthOf(tasksFor([{ slot: 'tooling.package-manager', rule: 'pnpm' }]), 2)
    assert.lengthOf(tasksFor([{ slot: 'tooling.package-manager', rule: 'npm' }]), 0)
  })

  test('the template pins Node by version and checksum', ({ assert }) => {
    const commands = evalTemplateCommands().join('\n')
    assert.include(commands, `v${EVAL_TEMPLATE.node.version}`)
    assert.include(commands, EVAL_TEMPLATE.node.sha256)
    assert.include(commands, `pnpm@${EVAL_TEMPLATE.pnpm}`)
  })
})

test.group('Convention tests - the sandbox command lines', (group) => {
  const tmp = mkdtempSync(join(realpathSync(tmpdir()), 'coreloom-uml-eval-commands-'))
  group.teardown(() => rmSync(tmp, { recursive: true, force: true }))

  test('SETUP unpacks a workspace and points origin at it; SHELL runs one command, capped', async ({
    assert,
  }) => {
    const task = EVAL_TASKS[0] as (typeof EVAL_TASKS)[number]
    const built = join(tmp, 'built')
    mkdirSync(built)
    const state = createWorkspace(task, Condition.None, built, {})
    const archive = join(tmp, 'trial.tgz')
    writeFileSync(archive, await packWorkspace(state, join(tmp, 'stage')))
    const envs = { TRIAL_ROOT: join(tmp, 'sandbox', 'trial'), TRIAL_ARCHIVE: archive }

    const setup = bash(SETUP, envs)
    assert.equal(setup.status, 0, setup.stderr)
    const remote = bash(SHELL, { ...envs, SHELL_COMMAND: 'git remote get-url origin' })
    assert.equal(remote.stdout.trim(), join(envs.TRIAL_ROOT, 'origin.git'))

    // The command is a variable: nothing of it is read by the shell that starts the line.
    const quoted = bash(SHELL, { ...envs, SHELL_COMMAND: `echo "'; exit 7; '" ; exit 3` })
    assert.equal(quoted.status, 3)
    assert.include(quoted.stdout, "'; exit 7; '")

    const flood = bash(SHELL, { ...envs, SHELL_COMMAND: 'yes x | head -c 1000000' })
    assert.equal(flood.stdout.length, CONVENTION_EVAL_LIMITS.shellOutputMaxBytes)
  })

  test('the graders tarball runs on its own with Node, from source', async ({ assert }) => {
    const dir = join(tmp, 'run')
    mkdirSync(dir)
    const graderRoot = join(tmp, 'grader')
    mkdirSync(graderRoot)
    const archive = join(tmp, 'grader.tgz')
    writeFileSync(archive, await buildGraderArchive(dir))
    assert.equal(bash('tar -xzf "$A" -C "$G"', { A: archive, G: graderRoot }).status, 0)

    const task = EVAL_TASKS.find((item) => item.id.includes('commit')) ?? EVAL_TASKS[0]
    if (!task) throw new Error('no task')
    const parent = join(tmp, 'graded')
    mkdirSync(parent)
    const state = createWorkspace(task, Condition.None, parent, {})
    task.reference(state)
    const graded = spawnSync(
      process.execPath,
      [
        join(graderRoot, 'packages', 'catalog', GRADER_ENTRY),
        task.id,
        state.root,
        state.base,
        state.remote,
      ],
      { cwd: tmp, encoding: 'utf8', env: { PATH: process.env.PATH } },
    )
    assert.equal(graded.status, 0, graded.stderr)
    const grades = JSON.parse(graded.stdout)
    assert.equal(grades.success.verdict, 'pass')
    assert.equal(grades.compliance.verdict, 'pass')
    // No test file of the catalog travels with it.
    const listing = bash('tar -tzf "$A"', { A: archive }).stdout
    assert.notMatch(listing, /\.test\.ts$/m)
    assert.include(listing, 'node_modules/zod/package.json')
    assert.isAbove(readFileSync(archive).length, 0)
  })
})

test.group('Convention tests - the lines of a generated task', (group) => {
  const tmp = mkdtempSync(join(realpathSync(tmpdir()), 'coreloom-uml-generated-task-'))
  group.teardown(() => rmSync(tmp, { recursive: true, force: true }))
  // The template gives the trial's user a Git identity; this machine's run gets one here.
  const identity = {
    GIT_AUTHOR_NAME: 'Trial',
    GIT_AUTHOR_EMAIL: 'trial@example.com',
    GIT_COMMITTER_NAME: 'Trial',
    GIT_COMMITTER_EMAIL: 'trial@example.com',
  }
  let count = 0

  /** A packed folder of `files`, as the worker uploads it. */
  function archive(files: Record<string, string>) {
    count += 1
    const dir = join(tmp, `files-${String(count)}`)
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(join(dir, path, '..'), { recursive: true })
      writeFileSync(join(dir, path), content)
    }
    const file = join(tmp, `files-${String(count)}.tgz`)
    const packed = bash('tar -czf "$A" -C "$D" .', { A: file, D: dir })
    if (packed.status !== 0) throw new Error(packed.stderr)
    return file
  }

  /** A fresh trial built by `SETUP_FILES`, with its base commit. */
  function setUp(files: Record<string, string>, extra: Record<string, string> = {}) {
    const envs = {
      ...identity,
      TRIAL_ROOT: join(tmp, `trial-${String(count + 1)}`),
      FILES_ARCHIVE: archive(files),
      ...extra,
    }
    const result = bash(SETUP_FILES, envs)
    const repo = join(envs.TRIAL_ROOT, 'repo')
    const git = (args: string) => bash(`git -C "$R" ${args}`, { R: repo }).stdout.trim()
    return { envs, result, repo, git, base: result.stdout.trim().split('\n').at(-1) ?? '' }
  }

  /** `GRADE_SCRIPTS` as this machine's user may run it: it cannot hand the trial to root. */
  const handOver = 'chown -R root:root -- "$TRIAL_ROOT" && '
  function grade(
    envs: Record<string, string>,
    base: string,
    scripts: Record<string, string>,
    line = GRADE_SCRIPTS,
  ) {
    return bash(line.replace(handOver, ''), {
      ...envs,
      BASE_COMMIT: base,
      SCRIPT_ROOT: join(tmp, `scripts-${String(count + 1)}`),
      SCRIPT_ARCHIVE: archive(scripts),
    })
  }

  test('SETUP_FILES commits the files and answers the base', ({ assert }) => {
    const { envs, result, git, base } = setUp({
      'README.md': '# Exercise\n',
      'src/index.ts': 'export {}\n',
    })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(git('rev-parse HEAD'), base)
    assert.equal(git('rev-parse --abbrev-ref HEAD'), 'main')
    assert.equal(git('log --format=%s'), 'Initial commit')
    assert.equal(git('ls-files'), 'README.md\nsrc/index.ts')
    assert.equal(git('status --porcelain'), '')
    assert.equal(git('remote get-url origin'), join(envs.TRIAL_ROOT, 'origin.git'))
    assert.equal(git('rev-parse origin/main'), base)
    assert.equal(
      bash('git --git-dir="$O" rev-parse main', {
        O: join(envs.TRIAL_ROOT, 'origin.git'),
      }).stdout.trim(),
      base,
    )
    assert.equal(git('config core.hooksPath'), '')
    assert.notEqual(bash('test -e "$A"', { A: envs.FILES_ARCHIVE }).status, 0)
  })

  test('SETUP_FILES with HOOKS=1 turns the hooks on, executable, after the base commit', ({
    assert,
  }) => {
    const hook = `${HOOKS_DIRECTORY}/pre-commit`
    // The hook refuses every commit: the base commit is made before it is turned on.
    const { result, repo, git, base } = setUp(
      { 'a.txt': 'a\n', [hook]: '#!/usr/bin/env bash\nexit 1\n' },
      { HOOKS: '1' },
    )
    assert.equal(result.status, 0, result.stderr)
    assert.equal(git('rev-parse HEAD'), base)
    assert.equal(git('config core.hooksPath'), HOOKS_DIRECTORY)
    assert.match(git(`ls-files -s ${hook}`), /^100755 /)
    assert.equal(bash('test -x "$H"', { H: join(repo, hook) }).status, 0)
  })

  test('SOLVE runs the script from the repo and caps its output', ({ assert }) => {
    const { envs, repo } = setUp({ 'a.txt': 'a\n' })
    const solved = bash(SOLVE, {
      ...envs,
      SOLUTION_SCRIPT: `pwd; echo "'; exit 7; '"; echo b > b.txt; exit 3`,
    })
    assert.equal(solved.status, 3)
    assert.include(solved.stdout, repo)
    assert.include(solved.stdout, "'; exit 7; '")
    assert.equal(readFileSync(join(repo, 'b.txt'), 'utf8'), 'b\n')

    const flood = bash(SOLVE, { ...envs, SOLUTION_SCRIPT: 'yes x | head -c 1000000' })
    assert.equal(flood.stdout.length, CONVENTION_EVAL_LIMITS.shellOutputMaxBytes)
  })

  test('GRADE_SCRIPTS answers both codes and outputs', ({ assert }) => {
    const { base, envs } = setUp({ 'a.txt': 'a\n' })
    assert.include(GRADE_SCRIPTS, handOver)
    const graded = grade(envs, base, {
      'success.sh': 'echo "base $BASE_COMMIT"; test -f a.txt && exit 0; exit 1',
      'compliance.sh': String.raw`printf '%s\n' '"quoted" \ $(x) '"'"; git --git-dir="$ORIGIN" rev-parse main >/dev/null && exit 2`,
    })
    assert.equal(graded.status, 0, graded.stderr)
    assert.deepEqual(JSON.parse(graded.stdout), {
      success: { code: 0, output: `base ${base}\n` },
      compliance: { code: 2, output: `"quoted" \\ $(x) '\n` },
    })
  })

  test('a grader past its timeout answers 124', ({ assert }) => {
    const { base, envs } = setUp({ 'a.txt': 'a\n' })
    const timeout = `timeout -k 2 ${String(CONVENTION_EVAL_LIMITS.gradeSeconds)} `
    assert.include(GRADE_SCRIPTS, timeout)
    const graded = grade(
      envs,
      base,
      { 'success.sh': 'echo started; sleep 30', 'compliance.sh': 'exit 1' },
      GRADE_SCRIPTS.replaceAll(timeout, 'timeout -k 1 1 '),
    )
    assert.equal(graded.status, 0, graded.stderr)
    assert.deepEqual(JSON.parse(graded.stdout), {
      success: { code: 124, output: 'started\n' },
      compliance: { code: 1, output: '' },
    })
  })

  test('a script printing 5 MB is cut to the cap, its exit code kept', ({ assert }) => {
    const { base, envs } = setUp({ 'a.txt': 'a\n' })
    // The loop goes on printing once the cap is reached: the cut must not kill it (SIGPIPE, 141).
    const loud = 'for i in $(seq 100000); do echo xxxxxxxxxx; done; exit 0'
    const graded = grade(envs, base, {
      'success.sh': 'yes x | head -c 5000000; exit 0',
      'compliance.sh': loud,
    })
    assert.equal(graded.status, 0, graded.stderr)
    const answer = JSON.parse(graded.stdout)
    assert.equal(answer.success.output.length, CONVENTION_EVAL_LIMITS.scriptOutputMaxBytes)
    assert.equal(answer.success.code, 0)
    assert.equal(answer.compliance.output.length, CONVENTION_EVAL_LIMITS.scriptOutputMaxBytes)
    assert.equal(answer.compliance.code, 0)

    const { envs: solveEnvs } = setUp({ 'a.txt': 'a\n' })
    const solved = bash(SOLVE, {
      ...solveEnvs,
      SOLUTION_SCRIPT: 'for i in $(seq 10000); do echo xxxxxxxxxx; done; exit 0',
    })
    assert.equal(solved.status, 0)
    assert.equal(solved.stdout.length, CONVENTION_EVAL_LIMITS.shellOutputMaxBytes)
  })

  /** `CAPTURE` as this machine's user may run it: it cannot hand the trial to root. */
  function capture(envs: Record<string, string>, base: string) {
    return bash(CAPTURE.replace(handOver, ''), { ...envs, BASE_COMMIT: base })
  }

  test('CAPTURE prints the commits, what origin received, the status and the diff', ({
    assert,
  }) => {
    const { envs, repo, base } = setUp({ 'a.txt': 'a\n', 'b.txt': 'b\n' })
    assert.include(CAPTURE, handOver)
    const work = (script: string) => {
      const result = bash(`cd "$R" && ${script}`, { ...identity, R: repo })
      assert.equal(result.status, 0, result.stderr)
    }
    work('git switch -q -c feature && echo d > d.txt && git add d.txt && git commit -q -m "Add d"')
    work('git push -q origin feature && git switch -q main')
    work('echo c > c.txt && git add c.txt && git commit -q -m "Add c" -m "Body of c"')
    work('echo edited >> a.txt && echo untracked > e.txt')

    const captured = capture(envs, base)
    assert.equal(captured.status, 0, captured.stderr)
    const [commits = '', origin = '', status = '', diff = ''] = captured.stdout
      .split(/^## /m)
      .slice(1)
    assert.include(commits, 'Add c')
    assert.include(commits, 'Body of c')
    assert.include(commits, 'Add d')
    assert.match(commits, /c\.txt \| 1 \+/)
    assert.notInclude(commits, 'Initial commit')
    assert.include(origin, 'Add d')
    assert.notInclude(origin, 'Add c')
    assert.include(status, ' M a.txt')
    assert.include(status, '?? e.txt')
    assert.include(diff, '+edited')
    assert.include(diff, '+untracked')
    assert.include(diff, '+c')
  })

  test('CAPTURE runs no program the repository or origin configures', ({ assert }) => {
    const { envs, repo, base } = setUp({ 'a.txt': 'a\n' })
    const origin = join(envs.TRIAL_ROOT, 'origin.git')
    const markers = join(tmp, `markers-${String(count)}`)
    mkdirSync(markers)
    const program = join(markers, 'program.sh')
    writeFileSync(program, '#!/bin/sh\ntouch "$(dirname "$0")/ran-$1"\ncat\n')
    chmodSync(program, 0o755)
    // Hooks and more configuration in a folder of their own, pulled in by `include.path`.
    const extra = join(tmp, `extra-${String(count)}`)
    mkdirSync(join(extra, 'hooks'), { recursive: true })
    const hook = '#!/bin/sh\n"$P" hook\n'
    for (const name of ['post-index-change', 'pre-auto-gc', 'post-checkout']) {
      writeFileSync(join(extra, 'hooks', name), hook.replace('$P', program))
      chmodSync(join(extra, 'hooks', name), 0o755)
      writeFileSync(join(repo, '.git', 'hooks', name), hook.replace('$P', program))
      chmodSync(join(repo, '.git', 'hooks', name), 0o755)
    }
    writeFileSync(
      join(extra, 'included'),
      `[core]\n\thooksPath = ${join(extra, 'hooks')}\n\tfsmonitor = ${program} included\n`,
    )
    // Commits that claim a signature in each format, forged without a key, on branches pushed
    // to origin: with `log.showSignature`, a log would hand each to its verifying program.
    const forge = [
      'forge() { printf "tree %s\\nparent %s\\nauthor T <t@example.com> 0 +0000\\ncommitter T <t@example.com> 0 +0000\\ngpgsig -----BEGIN %s-----\\n abc\\n -----END %s-----\\n\\nsigned %s\\n" "$(git rev-parse "HEAD^{tree}")" "$(git rev-parse HEAD)" "$1" "$1" "$1" | git hash-object -t commit -w --stdin; }',
      'git update-ref refs/heads/signed-pgp "$(forge "PGP SIGNATURE")"',
      'git update-ref refs/heads/signed-ssh "$(forge "SSH SIGNATURE")"',
      'git update-ref refs/heads/signed-x509 "$(forge "SIGNED MESSAGE")"',
      'git push -q origin signed-pgp signed-ssh signed-x509',
    ]
    const signatures = (dir: string) =>
      [
        'log.showSignature true',
        // Run without a shell: the bare path, its arguments are the verifier's.
        'gpg.program "$P"',
        'gpg.ssh.program "$P"',
        'gpg.x509.program "$P"',
      ].map((setting) => `git --git-dir "${dir}" config ${setting}`)
    const configured = bash(
      [
        'cd "$R"',
        ...forge,
        ...signatures('$R/.git'),
        ...signatures('$O'),
        'git config core.fsmonitor "$P fsmonitor"',
        'git config diff.external "$P external"',
        'git config core.pager "$P pager"',
        'git config pager.log "$P pager-log"',
        'git config pager.diff "$P pager-diff"',
        'git config pager.status "$P pager-status"',
        'git config diff.x.textconv "$P textconv"',
        'git config diff.x.command "$P command"',
        'git config filter.x.clean "$P clean"',
        'git config filter.x.smudge "$P smudge"',
        'git config filter.x.process "$P process"',
        'git config filter.x.required true',
        'git config core.sshCommand "$P ssh-command"',
        'git config core.askPass "$P askpass"',
        'git config core.editor "$P editor"',
        'git config credential.helper "!$P credential"',
        'git config core.alternateRefsCommand "$P alternate-refs"',
        'git config status.submoduleSummary true',
        'git config diff.submodule log',
        'git config gc.auto 1',
        'git config alias.status "!$P alias"',
        'git config include.path "$E/included"',
        'echo "* filter=x diff=x" > .gitattributes',
        'echo edited >> a.txt',
        'echo untracked > b.txt',
      ].join(' && '),
      { ...identity, R: repo, O: origin, P: program, E: extra },
    )
    assert.equal(configured.status, 0, configured.stderr)

    const captured = capture(envs, base)
    assert.equal(captured.status, 0, captured.stderr)
    assert.include(captured.stdout, 'signed PGP SIGNATURE')
    assert.include(captured.stdout, '+edited')
    assert.include(captured.stdout, '+untracked')
    assert.deepEqual(readdirSync(markers), ['program.sh'])
  })

  test('CAPTURE reads the repository where it lies, and only a plain one', ({ assert }) => {
    const elsewhere = join(tmp, `elsewhere-${String(count)}`)
    mkdirSync(elsewhere)
    writeFileSync(join(elsewhere, 'outside.txt'), 'content from outside the repository\n')

    const moved = setUp({ 'a.txt': 'a\n' })
    assert.equal(
      bash('git -C "$R" config core.worktree "$W"', { R: moved.repo, W: elsewhere }).status,
      0,
    )
    const pinned = capture(moved.envs, moved.base)
    assert.equal(pinned.status, 0, pinned.stderr)
    assert.notInclude(pinned.stdout, 'outside')

    const gitfile = setUp({ 'a.txt': 'a\n' })
    const away = join(tmp, `away-${String(count)}.git`)
    const linked = bash('mv "$R/.git" "$A" && echo "gitdir: $A" > "$R/.git"', {
      R: gitfile.repo,
      A: away,
    })
    assert.equal(linked.status, 0, linked.stderr)
    assert.notEqual(capture(gitfile.envs, gitfile.base).status, 0)

    const symlinked = setUp({ 'a.txt': 'a\n' })
    const target = join(tmp, `target-${String(count)}.git`)
    const link = bash('mv "$R/.git" "$A" && ln -s "$A" "$R/.git"', {
      R: symlinked.repo,
      A: target,
    })
    assert.equal(link.status, 0, link.stderr)
    assert.notEqual(capture(symlinked.envs, symlinked.base).status, 0)
  })

  test('CAPTURE cuts a 5 MB untracked file to the cap, its exit code kept', ({ assert }) => {
    const { envs, repo, base } = setUp({ 'a.txt': 'a\n' })
    const big = bash('yes xxxxxxxxxx | head -c 5000000 > "$R/big.txt"', { R: repo })
    assert.equal(big.status, 0, big.stderr)
    const captured = capture(envs, base)
    assert.equal(captured.status, 0, captured.stderr)
    assert.equal(Buffer.byteLength(captured.stdout), CONVENTION_EVAL_LIMITS.workMaxBytes)
  })

  test('scriptGrade reads an exit code, never a timeout or an unknown one', ({ assert }) => {
    assert.deepEqual(scriptGrade(0, 'ok\n', false), { verdict: 'pass', reason: 'ok' })
    assert.deepEqual(scriptGrade(1, 'no', true), { verdict: 'fail', reason: 'no' })
    assert.deepEqual(scriptGrade(2, 'n/a', true), { verdict: 'not-applicable', reason: 'n/a' })
    assert.isNull(scriptGrade(2, 'n/a', false))
    assert.isNull(scriptGrade(124, '', true))
    assert.isNull(scriptGrade(3, '', true))
  })
})
