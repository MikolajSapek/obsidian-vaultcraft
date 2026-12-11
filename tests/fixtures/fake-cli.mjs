#!/usr/bin/env node
// Fake claude/codex for tests. Behaviour is chosen by the first line of stdin: "MODE: <name>".
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { input += c; });
process.stdin.on('end', () => { void main(); });

const emit = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const write = (name, text) => {
  const p = join(process.cwd(), name);
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, text);
  emit({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: p } }] } });
};

async function main() {
  const mode = /^MODE: (\w+)/m.exec(input)?.[1] ?? 'ok';
  writeFileSync(join(process.cwd(), '.argv.json'), JSON.stringify({ argv: process.argv.slice(2), input, path: process.env.PATH }));
  emit({ type: 'system', subtype: 'init' });
  if (mode === 'ok') {
    process.stdout.write('garbage line\n');
    write('Concepts/One.md', '# one');
    write('Two.md', '# two');
    emit({ type: 'assistant', message: { content: [{ type: 'text', text: '─── vaultcraft · model: x · phase 2/9 · 2 notes ───' }] } });
    emit({ type: 'result', is_error: false, result: 'done' });
    return;
  }
  if (mode === 'fail') { process.stderr.write('something broke\n'); process.exit(3); }
  if (mode === 'fail2') { process.stderr.write('could not read credentials file, sign in later\n'); process.exit(4); }
  if (mode === 'flood') {
    process.stdout.write('x'.repeat(3 * 1024 * 1024));
    process.stdout.write('\n');
    write('A.md', '# a');
    emit({ type: 'result', is_error: false, result: 'done' });
    return;
  }
  if (mode === 'nothing') {
    emit({ type: 'assistant', message: { content: [{ type: 'text', text: 'The Read tool needs poppler to render PDFs.' }] } });
    emit({ type: 'result', is_error: false, result: 'The Read tool needs poppler to render PDFs.' });
    return;
  }
  if (mode === 'codexsoft') {
    write('Soft.md', '# soft');
    emit({ type: 'error', message: 'Reconnecting... 1/5' });
    emit({ type: 'turn.completed', usage: {} });
    return;
  }
  if (mode === 'codexhard') {
    emit({ type: 'error', message: 'stream disconnected before completion' });
    return;
  }
  if (mode === 'auth') { emit({ type: 'result', is_error: true, result: 'Invalid API key. Please run /login' }); process.exit(1); }
  if (mode === 'hang' || mode === 'stubborn') {
    if (mode === 'stubborn') process.on('SIGTERM', () => undefined);
    const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' });
    writeFileSync(join(process.cwd(), '.grandchild.pid'), String(child.pid));
    write('Partial.md', '# partial');
    setInterval(() => undefined, 1000);
  }
}
