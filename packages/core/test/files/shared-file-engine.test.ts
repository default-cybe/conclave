/**
 * GET /api/sessions/:id/files/:toolUseId reads engine.sharedFile. A step's
 * tool results are stored only when every call in it is done, so a
 * ShareFile card the apps already show (tool.completed) must download while
 * a slower call in the same step (here AskUserQuestion) still waits.
 *
 *   bun test packages/core/test/files/shared-file-engine.test.ts
 */
import { expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Device, QuestionRequest } from '../../src/types';
import { checkShareable } from '../../src/files/share';
import { startTestEngine, until } from '../engine/harness';
import { FakeMachine } from '../machine/fake-machine';

test('a shared file downloads while another call in its step waits for the owner', async () => {
  const ask = { questions: [{ question: 'Ship it?', header: 'Ship', multiSelect: false, options: [{ label: 'Yes', description: 'ship' }, { label: 'No', description: 'wait' }] }] };
  const t = await startTestEngine({ script: [[{ tool: 'ShareFile', input: { path: 'pets.png' } }, { tool: 'AskUserQuestion', input: ask }], [{ text: 'done' }]] });
  const asked: QuestionRequest[] = [];
  let shareId = '';
  const off = t.engine.bus.on((e) => {
    if (e.type === 'question.asked') asked.push(e.question);
    if (e.type === 'tool.completed' && e.result.meta?.file) shareId = e.toolUseId;
  });
  try {
    writeFileSync(join(t.cwd, 'pets.png'), 'png!');
    const s = await t.engine.createSession({ title: 'Share', cwd: t.cwd });
    const turn = t.run(s.id, 'go');
    expect(await until(() => asked.length === 1 && !!shareId)).toBe(true);
    // the card is on screen; its result row is not stored yet
    const f = await t.engine.sharedFile(s.id, shareId);
    expect(new TextDecoder().decode(f.bytes)).toBe('png!');
    expect(f).toMatchObject({ name: 'pets.png', mediaType: 'image/png' });
    // a call id that is not a ShareFile call is still unknown
    await expect(t.engine.sharedFile(s.id, 'toolu_nope')).rejects.toThrow('unknown session');
    expect(t.engine.answerQuestion(asked[0]!.id, { 'Ship it?': 'Yes' })).toBe(true);
    await turn;
    expect((await t.engine.sharedFile(s.id, shareId)).size).toBe(4);
  } finally {
    off();
    await t.close();
  }
}, 30_000);

test('a session on a device in "~" shares from its home there', async () => {
  const t = await startTestEngine({ script: [[{ text: 'ok' }]] });
  try {
    const box = new FakeMachine('dev_box', 'Madx');
    t.engine.repos.devices.insert({ id: box.id, name: box.name, tokenHash: 'test' });
    t.engine.devices.attach({ ...t.engine.repos.devices.get(box.id)!, online: true, info: await box.info() } as Device, box);
    box.files.set('/home/me/site.tar.gz', new TextEncoder().encode('tgz'));
    const s = await t.engine.createSession({ title: 'Study', device: box.id, cwd: '~' });
    const roots = t.engine.shareRoots(s);
    expect(roots.find((r) => r.device === box.id)?.dir).toBe('/home/me');
    expect(await checkShareable('/home/me/site.tar.gz', roots, t.engine.config.paths.home)).toMatchObject({ ok: true, file: { device: box.id, name: 'site.tar.gz' } });
    const out = await checkShareable('/srv/x.zip', roots, t.engine.config.paths.home);
    expect(out.ok ? '' : out.message).toContain('/home/me on Madx');
  } finally {
    await t.close();
  }
}, 30_000);

test("a chat's job delegated to a Windows device: its Windows folder is a share root, read from that device", async () => {
  const t = await startTestEngine({ script: [[{ text: 'ok' }]] });
  try {
    const pc = new FakeMachine('dev_pc', 'BINARY-101');
    t.engine.repos.devices.insert({ id: pc.id, name: pc.name, tokenHash: 'test' });
    t.engine.devices.attach({ ...t.engine.repos.devices.get(pc.id)!, online: true, info: await pc.info() } as Device, pc);
    const job = 'C:\\Users\\nihir\\kites_work';
    pc.dirs.add(job);
    pc.files.set(`${job}\\kites.png`, new TextEncoder().encode('png!'));
    const chat = await t.engine.createSession({ title: 'Chat', kind: 'chat' });
    await t.engine.createSession({ title: 'job', parentId: chat.id, device: pc.id, cwd: job });
    const roots = t.engine.shareRoots(chat);
    expect(roots.find((r) => r.device === pc.id)?.dir).toBe(job);
    const r = await checkShareable('C:/Users/nihir/kites_work/kites.png', roots, t.engine.config.paths.home);
    expect(r).toMatchObject({ ok: true, file: { device: pc.id, name: 'kites.png', size: 4 } });
  } finally {
    await t.close();
  }
}, 30_000);
