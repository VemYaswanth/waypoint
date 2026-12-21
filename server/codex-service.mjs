// Runs the official Codex CLI in its own container. It has no database access, no mail access and no other secrets:
// only the CLI's own sign-in. One fixed task, one run at a time, in an empty folder that is thrown away.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { readSecret } from './lib/secret.mjs';
import { SCHEMA, comparisonPrompt } from './lib/codex-task.mjs';

const token = readSecret(process.env.CODEX_TOKEN_FILE || '/run/waypoint/codex-token');
const bin = process.env.CODEX_BIN || 'codex';
const OFF = ['apps', 'browser_use', 'browser_use_external', 'computer_use', 'hooks', 'image_generation', 'in_app_browser', 'multi_agent', 'plugins', 'remote_plugin', 'shell_tool', 'skill_search', 'tool_suggest', 'unified_exec', 'view_image'];
const env = { PATH: process.env.PATH, HOME: process.env.HOME, CODEX_HOME: process.env.CODEX_HOME, LANG: 'C.UTF-8' };
const plain = (s) => String(s).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
let login = null, busy = false;

function run(args, { input = '', timeout = 30000, cwd } = {}) {
  return new Promise((resolve) => {
    const p = spawn(bin, args, { env, cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    const add = (c) => { if (out.length < 200_000) out += c; };
    p.stdout.on('data', add); p.stderr.on('data', add);
    const timer = setTimeout(() => p.kill('SIGKILL'), timeout);
    p.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out: e.message }); });
    p.on('close', (code, signal) => { clearTimeout(timer); resolve({ code: signal ? -1 : code, out: plain(out), timedOut: signal === 'SIGKILL' }); });
    p.stdin.on('error', () => {});
    p.stdin.end(input);
  });
}

async function status() {
  if (login?.process.exitCode === null) return { signed_in: false, login: { url: login.url, code: login.code } };
  const r = await run(['login', 'status']);
  return { signed_in: r.code === 0, login: null };
}

async function startLogin() {
  if (login?.process.exitCode === null) return status();
  const p = spawn(bin, ['login', '--device-auth'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  login = { process: p, url: '', code: '' };
  const mine = login;
  let out = '';
  const read = (c) => {
    out += plain(c);
    mine.url ||= out.match(/https:\/\/[\w.-]*(?:openai|chatgpt)\.com\/\S*/)?.[0] || '';
    mine.code ||= out.match(/\b[A-Z0-9]{4,5}-[A-Z0-9]{4,6}\b/)?.[0] || '';
  };
  p.stdout.on('data', read); p.stderr.on('data', read);
  p.on('error', () => {});
  setTimeout(() => p.kill(), 15 * 60000).unref();
  for (let i = 0; i < 60 && !(mine.url && mine.code) && p.exitCode === null; i++) await new Promise((r) => setTimeout(r, 250));
  if (!mine.code) { p.kill(); throw new Error('Codex did not give a sign-in code. Device sign-in may be turned off for your ChatGPT account.'); }
  return status();
}

async function compare(input) {
  if (busy) throw Object.assign(new Error('Codex is busy with another comparison.'), { status: 409 });
  busy = true;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'compare-'));
  try {
    await fs.mkdir(path.join(dir, 'empty'));
    await fs.writeFile(path.join(dir, 'schema.json'), JSON.stringify(SCHEMA));
    const r = await run(['exec', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--sandbox', 'read-only', '--color', 'never',
      '-c', 'web_search="disabled"', ...OFF.flatMap((f) => ['--disable', f]), '--output-schema', path.join(dir, 'schema.json'), '-o', path.join(dir, 'answer.json'), '-C', path.join(dir, 'empty'), '-'],
    { input: comparisonPrompt(input), timeout: 240000 });
    const answer = await fs.readFile(path.join(dir, 'answer.json'), 'utf8').catch(() => '');
    if (!answer.trim()) {
      if (/not logged in|401|unauthori[sz]ed|please (log|sign) ?in|token.*expired/i.test(r.out)) throw Object.assign(new Error('Codex is signed out.'), { status: 401 });
      if (/usage limit|rate limit|429/i.test(r.out)) throw Object.assign(new Error('Your ChatGPT plan’s Codex limit is used up for now.'), { status: 429 });
      throw Object.assign(new Error(r.timedOut ? 'Codex took too long.' : 'Codex returned no answer.'), { status: 502, log: r.out.slice(-800) });
    }
    return JSON.parse(answer);
  } finally {
    busy = false;
    await fs.rm(dir, { recursive: true, force: true });
  }
}

const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
http.createServer(async (req, res) => {
  const send = (code, v) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
  try {
    if (req.url === '/healthz') return send(200, { ok: true });
    if (!token || !same(String(req.headers.authorization || ''), `Bearer ${token}`)) return send(401, { error: 'no' });
    let raw = '';
    for await (const c of req) { raw += c; if (raw.length > 400_000) return send(413, { error: 'too large' }); }
    if (req.method === 'GET' && req.url === '/status') return send(200, await status());
    if (req.method === 'POST' && req.url === '/login') return send(200, await startLogin());
    if (req.method === 'POST' && req.url === '/logout') { login?.process.kill(); await run(['logout']); return send(200, await status()); }
    if (req.method === 'POST' && req.url === '/compare') return send(200, await compare(JSON.parse(raw)));
    return send(404, { error: 'not found' });
  } catch (e) {
    if (e.log) console.error('codex:', e.log);
    return send(e.status || 500, { error: e.message });
  }
}).listen(Number(process.env.PORT || 7000), () => console.log('codex service ready'));
