import { chmodSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { createCliRunner } from '../src/engine/cli-runner';
import type { EngineEvent, EngineJob } from '../src/engine/types';

const FAKE_SRC = join(__dirname, 'fixtures', 'fake-cli.mjs');
const FAKE = join(__dirname, 'fixtures', 'bin', 'claude');
const FAKE_CODEX = join(__dirname, 'fixtures', 'bin', 'codex');
beforeAll(() => chmodSync(FAKE_SRC, 0o755));

function setup(mode: string): { job: EngineJob; out: string } {
  const root = mkdtempSync(join(tmpdir(), 'vc-run-'));
  return {
    out: join(root, 'Vaults', 'T'),
    job: {
      prompt: `MODE: ${mode}\nhello`,
      vaultRoot: root,
      outputFolder: 'Vaults/T',
      sources: ['Inbox/a.pdf'],
      skillDir: join(root, 'skill'),
    },
  };
}

const alive = (pid: number): boolean => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond: () => boolean, ms = 4000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await sleep(25);
}

describe('createCliRunner (fake CLI)', () => {
  for (const engine of ['claude', 'codex'] as const) {
    it(`${engine}: runs, creates the output dir, passes prompt on stdin, reports files`, async () => {
      const { job, out } = setup('ok');
      const events: EngineEvent[] = [];
      const res = await createCliRunner(engine, engine === 'codex' ? FAKE_CODEX : FAKE, '').run(job, (e) => events.push(e), new AbortController().signal);
      expect(res).toEqual({ ok: true, cancelled: false, filesWritten: 2 });
      expect(events.filter((e) => e.kind === 'file').map((e) => e.kind === 'file' && e.path).sort())
        .toEqual(['Vaults/T/Concepts/One.md', 'Vaults/T/Two.md']);
      if (engine === 'claude') expect(events).toContainEqual({ kind: 'phase', label: 'Phase 2 of 9: 2 notes' });
      const seen = JSON.parse(readFileSync(join(out, '.argv.json'), 'utf8')) as { argv: string[]; input: string };
      expect(seen.input).toContain('MODE: ok');
      expect(seen.argv.join(' ')).not.toContain('MODE');
      if (engine === 'claude') expect(seen.argv).toContain('stream-json');
      else expect(seen.argv[0]).toBe('exec');
    });
  }

  it('maps a non-zero exit to a readable error with the stderr tail', async () => {
    const { job } = setup('fail');
    const res = await createCliRunner('claude', FAKE, '').run(job, () => undefined, new AbortController().signal);
    expect(res.ok).toBe(false);
    expect(res.cancelled).toBe(false);
    expect(res.error).toMatch(/exited with code 3/);
    expect(res.error).toMatch(/something broke/);
  });

  it('maps auth failures to a sign-in hint', async () => {
    const { job } = setup('auth');
    const res = await createCliRunner('claude', FAKE, '').run(job, () => undefined, new AbortController().signal);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/sign in/i);
    expect(res.error).toMatch(/claude/);
  });

  it('maps ENOENT to a not-found message', async () => {
    const { job } = setup('ok');
    const res = await createCliRunner('codex', '/nope/codex', '').run(job, () => undefined, new AbortController().signal);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/could not be started|not found/i);
  });

  it('aborts: kills the whole process group and reports cancelled', async () => {
    const { job, out } = setup('hang');
    const ac = new AbortController();
    const events: EngineEvent[] = [];
    const p = createCliRunner('claude', FAKE, '', { killGraceMs: 500 }).run(job, (e) => events.push(e), ac.signal);
    const pidFile = join(out, '.grandchild.pid');
    await waitFor(() => existsSync(pidFile) && events.some((e) => e.kind === 'file'));
    const grandchild = Number(readFileSync(pidFile, 'utf8'));
    expect(alive(grandchild)).toBe(true);
    ac.abort();
    const res = await p;
    expect(res).toMatchObject({ ok: false, cancelled: true });
    await waitFor(() => !alive(grandchild));
    expect(alive(grandchild)).toBe(false);
  });

  it('escalates to SIGKILL when SIGTERM is ignored', async () => {
    const { job, out } = setup('stubborn');
    const ac = new AbortController();
    const events: EngineEvent[] = [];
    const p = createCliRunner('claude', FAKE, '', { killGraceMs: 150 }).run(job, (e) => events.push(e), ac.signal);
    await waitFor(() => existsSync(join(out, '.grandchild.pid')) && events.some((e) => e.kind === 'file'));
    const started = Date.now();
    ac.abort();
    const res = await p;
    expect(res.cancelled).toBe(true);
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('returns cancelled at once if already aborted', async () => {
    const { job } = setup('ok');
    const ac = new AbortController();
    ac.abort();
    const res = await createCliRunner('claude', FAKE, '').run(job, () => undefined, ac.signal);
    expect(res).toEqual({ ok: false, cancelled: true, filesWritten: 0 });
  });

  it('times out a hung run', async () => {
    const { job } = setup('hang');
    const res = await createCliRunner('claude', FAKE, '', { timeoutMs: 400, killGraceMs: 200 })
      .run(job, () => undefined, new AbortController().signal);
    expect(res.ok).toBe(false);
    expect(res.cancelled).toBe(false);
    expect(res.error).toMatch(/timed out/i);
  });

  it('never spawns through a shell and never passes a bypass flag', async () => {
    const { job } = setup('ok');
    const calls: Array<{ file: string; args: readonly string[]; opts: { shell?: unknown } }> = [];
    const real = (await import('node:child_process')).spawn;
    await createCliRunner('claude', FAKE, 'opus', {
      spawn: (file, args, opts) => { calls.push({ file, args, opts }); return real(file, [...args], opts); },
    }).run(job, () => undefined, new AbortController().signal);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.opts.shell).toBeFalsy();
    expect(calls[0]?.args.join(' ')).not.toMatch(/dangerously|bypass/i);
  });
});

describe('createCliRunner hardening', () => {
  it('refuses a CLI path that is not the engine binary', async () => {
    const { job } = setup('ok');
    const res = await createCliRunner('claude', '/bin/sh', '').run(job, () => undefined, new AbortController().signal);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/claude/);
  });

  it('refuses an output folder inside the config folder, or empty', async () => {
    const { job } = setup('ok');
    const a = await createCliRunner('claude', FAKE, '').run({ ...job, outputFolder: '.obsidian/plugins/x', configDir: '.obsidian' }, () => undefined, new AbortController().signal);
    expect(a.ok).toBe(false);
    const b = await createCliRunner('claude', FAKE, '').run({ ...job, outputFolder: '' }, () => undefined, new AbortController().signal);
    expect(b.ok).toBe(false);
  });

  it('passes deny rules for the skill folder to Claude', async () => {
    const { job, out } = setup('ok');
    await createCliRunner('claude', FAKE, '').run({ ...job, configDir: '.obsidian' }, () => undefined, new AbortController().signal);
    const seen = JSON.parse(readFileSync(join(out, '.argv.json'), 'utf8')) as { argv: string[] };
    const rules = JSON.parse(seen.argv[seen.argv.indexOf('--settings') + 1] ?? '{}') as { permissions: { deny: string[] } };
    expect(rules.permissions.deny.some((r) => r.startsWith('Edit(') && r.includes('/skill'))).toBe(true);
    expect(seen.argv).toContain('--strict-mcp-config');
  });

  it('resolves when the process exits but close never arrives', async () => {
    const { job } = setup('ok');
    const { EventEmitter } = await import('node:events');
    const child = Object.assign(new EventEmitter(), {
      pid: 4242,
      stdin: { write: () => true, end: () => true, on: () => undefined },
      stdout: new EventEmitter(), stderr: new EventEmitter(),
      kill: () => true,
    });
    const p = createCliRunner('claude', FAKE, '', { spawn: () => child as never, exitGraceMs: 50, killGroup: () => undefined })
      .run(job, () => undefined, new AbortController().signal);
    setTimeout(() => child.emit('exit', 0, null), 20);
    const res = await Promise.race([p, new Promise<string>((r) => setTimeout(() => r('hung'), 2000))]);
    expect(res).not.toBe('hung');
  });

  it('resolves on error when there is no pid', async () => {
    const { job } = setup('ok');
    const { EventEmitter } = await import('node:events');
    const child = Object.assign(new EventEmitter(), {
      pid: undefined,
      stdin: { write: () => true, end: () => true, on: () => undefined },
      stdout: new EventEmitter(), stderr: new EventEmitter(),
      kill: () => true,
    });
    // Emit only after the runner has spawned and attached its listeners; a fixed delay raced with async setup.
    const spawn = (): never => {
      setTimeout(() => child.emit('error', Object.assign(new Error('spawn x ENOENT'), { code: 'ENOENT' })), 10);
      return child as never;
    };
    const p = createCliRunner('claude', FAKE, '', { spawn, killGroup: () => undefined })
      .run(job, () => undefined, new AbortController().signal);
    const res = await Promise.race([p, new Promise<string>((r) => setTimeout(() => r('hung'), 2000))]);
    expect(res).toMatchObject({ ok: false });
  });

  it('fails a clean exit that wrote no notes, with a readable reason', async () => {
    const { job } = setup('nothing');
    const res = await createCliRunner('claude', FAKE, '').run(job, () => undefined, new AbortController().signal);
    expect(res.ok).toBe(false);
    expect(res.filesWritten).toBe(0);
    expect(res.error).toMatch(/without writing any notes/i);
    expect(res.error).toContain('poppler');
  });

  it('gives the CLI a PATH with the usual tool folders', async () => {
    const { job, out } = setup('ok');
    await createCliRunner('claude', FAKE, '').run(job, () => undefined, new AbortController().signal);
    const { path } = JSON.parse(readFileSync(join(out, '.argv.json'), 'utf8')) as { path: string };
    expect(path.split(':')).toContain('/opt/homebrew/bin');
    expect(path.split(':')).toContain(join(__dirname, 'fixtures', 'bin'));
  });

  it('resolves even when the event callback throws', async () => {
    const { job } = setup('ok');
    const res = await createCliRunner('claude', FAKE, '').run(job, () => { throw new Error('ui exploded'); }, new AbortController().signal);
    expect(res).toMatchObject({ ok: true });
  });

  it('survives a huge stdout line without growing without bound', async () => {
    const { job } = setup('flood');
    const res = await createCliRunner('claude', FAKE, '').run(job, () => undefined, new AbortController().signal);
    expect(res.ok).toBe(true);
  });

  it('does not call a Codex error event fatal when the turn completed', async () => {
    const { job } = setup('codexsoft');
    const res = await createCliRunner('codex', FAKE_CODEX, '').run(job, () => undefined, new AbortController().signal);
    expect(res.ok).toBe(true);
  });

  it('does call it fatal when no turn completed', async () => {
    const { job } = setup('codexhard');
    const res = await createCliRunner('codex', FAKE_CODEX, '').run(job, () => undefined, new AbortController().signal);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/stream disconnected/);
  });

  it('does not treat the word credentials or sign in as an auth failure', async () => {
    const { job } = setup('fail2');
    const res = await createCliRunner('claude', FAKE, '').run(job, () => undefined, new AbortController().signal);
    expect(res.error).not.toMatch(/not signed in/);
    expect(res.error).toMatch(/exited with code 4/);
  });
});
