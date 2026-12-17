/**
 * A picture the API could not decode (session/bad-image.ts): the provider
 * answers 400 "Could not process image"; the runner takes the picture the
 * error names out of the stored history, or else retries this turn without
 * pictures and keeps them stored, says so in the turn and retries once.
 *
 *   bun test packages/core/test/engine/bad-image.test.ts
 */
import { afterEach, describe, expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG, b64, makePdf } from '../attachments/zipkit';
import { startTestEngine, type RequestBody, type TestEngine } from './harness';
import { dropImage, IMAGE_UNREADABLE } from '../../src/session/bad-image';
import type { AttachmentReceipt, ContentBlock, Message } from '../../src/types';

let t: TestEngine | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

/** Answers "Could not process image" while a request carries an image, at most `times` times. */
function refuseImages(times: number) {
  let left = times;
  return (_b: unknown, text: string) => (text.includes('"type":"image"') && left-- > 0 ? { status: 400, error: 'Could not process image' } : undefined);
}

/** Answers "Could not process image" naming the place (messages.N.content.M) of the image whose data is `bad`, the way Anthropic does. */
function refuseImageNamed(bad: string) {
  return (body: RequestBody) => {
    for (const [i, m] of ((body.messages ?? []) as Array<{ content: unknown }>).entries()) {
      if (!Array.isArray(m.content)) continue;
      const j = m.content.findIndex((b: { type?: string; source?: { data?: string } }) => b.type === 'image' && b.source?.data === bad);
      if (j >= 0) return { status: 400, error: `messages.${i}.content.${j}.image.source.base64.data: Could not process image` };
    }
    return undefined;
  };
}

const LEFT_OUT = '[image left out of this request: the model could not read one of the pictures]';
const storedImages = (t: TestEngine, id: string) => t.engine.repos.messages.list(id).flatMap((m) => m.content).filter((b) => b.type === 'image').map((b) => (b as { data?: string }).data);

async function send(t: TestEngine, id: string, text: string, attachments?: Array<{ mediaType: string; data: string; name: string }>) {
  const runner = t.engine.runnerFor(id);
  await t.engine.send(id, { text, ...(attachments ? { attachments } : {}) });
  await Promise.race([runner.waitIdle(), Bun.sleep(30_000)]);
}

const receipts = (t: TestEngine, id: string) =>
  ((t.engine.repos.messages.list(id).find((m) => Array.isArray(m.meta?.attachments))?.meta?.attachments ?? []) as AttachmentReceipt[]).map((r) => [r.name, r.included, r.reason]);

const notices = (t: TestEngine, id: string) =>
  t.engine.repos.messages
    .list(id)
    .flatMap((m) => m.content)
    .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
    .map((b) => b.text)
    .filter((s) => s.startsWith('An image could not be read'));

describe('a picture the model could not read', () => {
  test('the picture the error names is replaced in the history; a good one stays', async () => {
    const BAD = b64(PNG);
    const GOOD = b64(new Uint8Array([...PNG, 0]));
    t = await startTestEngine({ models: ['claude-sonnet-5-5'], script: [[{ text: 'Done without it.' }], [{ text: 'Next answer.' }]], route: refuseImageNamed(BAD) });
    const s = await t.engine.createSession({ title: 'pic', agent: 'coder', cwd: t.cwd, model: 'mock/claude-sonnet-5-5' });
    await send(t, s.id, 'What is this?', [
      { mediaType: 'image/png', data: BAD, name: 'broken.png' },
      { mediaType: 'image/png', data: GOOD, name: 'fine.png' },
    ]);

    expect(t.requests.length).toBe(2);
    expect(t.requests[1]).not.toContain(BAD);
    expect(t.requests[1]).toContain(GOOD);
    expect(t.requests[1]).toContain('[image broken.png left out: not a format the model can read]');
    expect(storedImages(t, s.id)).toEqual([GOOD]);
    expect(notices(t, s.id)).toEqual(['An image could not be read by the model and was left out: broken.png.']);
    expect(t.engine.repos.messages.list(s.id).filter((m) => m.role === 'assistant').at(-1)?.stopReason).not.toBe('error');

    // the next send carries only the good picture, so it goes through
    await send(t, s.id, 'And now?');
    expect(t.requests.length).toBe(3);
    expect(t.requests[2]).toContain(GOOD);
  });

  test('an error that names no picture: the retry goes without pictures and the history keeps every one', async () => {
    const A = b64(PNG);
    const B = b64(new Uint8Array([...PNG, 0]));
    t = await startTestEngine({ models: ['claude-sonnet-5-5'], script: [[{ text: 'Done without them.' }], [{ text: 'Next answer.' }]], route: refuseImages(1) });
    const s = await t.engine.createSession({ title: 'pic', agent: 'coder', cwd: t.cwd, model: 'mock/claude-sonnet-5-5' });
    await send(t, s.id, 'What is this?', [
      { mediaType: 'image/png', data: A, name: 'a.png' },
      { mediaType: 'image/png', data: B, name: 'b.png' },
    ]);

    expect(t.requests.length).toBe(2);
    expect(t.requests[0]).toContain('"type":"image"');
    expect(t.requests[1]).not.toContain('"type":"image"');
    expect(t.requests[1]).toContain(LEFT_OUT);
    // a guess by position used to replace b.png, the good one, for good
    expect(storedImages(t, s.id)).toEqual([A, B]);
    expect(notices(t, s.id)).toEqual(['An image could not be read by the model, so this reply was made without the pictures. They are still in the chat.']);

    // the refusal was a one-off, so the next turn sends both again
    await send(t, s.id, 'And now?');
    expect(t.requests.length).toBe(3);
    expect(t.requests[2]).toContain(A);
    expect(t.requests[2]).toContain(B);
  });

  test("a Read tool result's image goes as a note in the retry and stays stored", async () => {
    t = await startTestEngine({ models: ['claude-sonnet-5-5'], script: [[{ tool: 'Read', input: { file_path: 'shot.png' } }], [{ text: 'Read it.' }]], route: refuseImages(1) });
    writeFileSync(join(t.cwd, 'shot.png'), PNG);
    const s = await t.engine.createSession({ title: 'pic', agent: 'coder', cwd: t.cwd, model: 'mock/claude-sonnet-5-5' });
    await send(t, s.id, 'Look at shot.png');
    expect(t.requests.at(-1)).toContain(LEFT_OUT);
    expect(t.requests.at(-1)).not.toContain('"type":"image"');
    const results = t.engine.repos.messages.list(s.id).flatMap((m) => m.content).filter((b) => b.type === 'tool_result');
    expect(JSON.stringify(results)).toContain('"type":"image"');
  });

  test('two attachments with the same bytes: the named one and its copy both leave, so the retry goes through', async () => {
    const BAD = b64(PNG);
    const GOOD = b64(new Uint8Array([...PNG, 0]));
    t = await startTestEngine({ models: ['claude-sonnet-5-5'], script: [[{ text: 'Done without them.' }]], route: refuseImageNamed(BAD) });
    const s = await t.engine.createSession({ title: 'pic', agent: 'coder', cwd: t.cwd, model: 'mock/claude-sonnet-5-5' });
    await send(t, s.id, 'What is this?', [
      { mediaType: 'image/png', data: BAD, name: 'p0.png' },
      { mediaType: 'image/png', data: BAD, name: 'p1.png' },
      { mediaType: 'image/png', data: GOOD, name: 'fine.png' },
    ]);
    expect(t.requests.length).toBe(2);
    expect(t.requests[1]).not.toContain(BAD);
    expect(t.requests[1]).toContain('[image p0.png left out: not a format the model can read]');
    expect(t.requests[1]).toContain('[image p1.png left out: not a format the model can read]');
    expect(storedImages(t, s.id)).toEqual([GOOD]);
    expect(t.engine.repos.messages.list(s.id).filter((m) => m.role === 'assistant').at(-1)?.stopReason).not.toBe('error');
  });

  test('dropImage replaces every copy, attached or in a tool result, and names each by its own receipt', () => {
    const BAD = b64(PNG);
    const GOOD = b64(new Uint8Array([...PNG, 0]));
    const img = (data: string) => ({ type: 'image' as const, mediaType: 'image/png', data });
    const msgs = [
      { id: 'u1', role: 'user', content: [img(GOOD), img(BAD)], meta: { attachments: [{ name: 'good.png', state: 'prepared', parts: ['image'] }, { name: 'bad.png', state: 'prepared', parts: ['image'], included: true }] } },
      { id: 'a1', role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/w/shot.png' } }] },
      { id: 'u2', role: 'user', content: [{ type: 'tool_result', toolUseId: 't1', content: [img(BAD)] }] },
    ] as unknown as Message[];
    const updates: Array<{ id: string; content: ContentBlock[]; meta?: Message['meta'] }> = [];
    const name = dropImage(msgs, (id, content, meta) => updates.push({ id, content, meta }), BAD);
    expect(name).toBe('bad.png, shot.png');
    expect(updates.map((u) => u.id)).toEqual(['u1', 'u2']);
    expect(JSON.stringify(updates)).not.toContain(BAD);
    expect(updates[0].content[0]).toEqual(img(GOOD));
    const rows = updates[0].meta?.attachments as AttachmentReceipt[];
    expect(rows.map((r) => [r.name, r.included, r.reason])).toEqual([['good.png', undefined, undefined], ['bad.png', false, IMAGE_UNREADABLE]]);
  });

  test('receipts: the picture left out says not included, the good one stays included', async () => {
    const BAD = b64(PNG);
    const GOOD = b64(new Uint8Array([...PNG, 0]));
    t = await startTestEngine({ models: ['claude-sonnet-5-5'], script: [[{ text: 'Done.' }], [{ text: 'Next.' }]], route: refuseImageNamed(BAD) });
    const s = await t.engine.createSession({ title: 'pic', agent: 'coder', cwd: t.cwd, model: 'mock/claude-sonnet-5-5' });
    await send(t, s.id, 'What is this?', [
      { mediaType: 'image/png', data: BAD, name: 'broken.png' },
      { mediaType: 'image/png', data: GOOD, name: 'fine.png' },
    ]);
    await send(t, s.id, 'And now?');
    expect(receipts(t, s.id)).toEqual([['broken.png', false, IMAGE_UNREADABLE], ['fine.png', true, undefined]]);
  });

  test('receipts: a turn without pictures says so, and the next turn that carries them clears it', async () => {
    t = await startTestEngine({ models: ['claude-sonnet-5-5'], script: [[{ text: 'Done.' }], [{ text: 'Next.' }]], route: refuseImages(1) });
    const s = await t.engine.createSession({ title: 'pic', agent: 'coder', cwd: t.cwd, model: 'mock/claude-sonnet-5-5' });
    await send(t, s.id, 'What is this?', [{ mediaType: 'image/png', data: b64(PNG), name: 'a.png' }]);
    expect(receipts(t, s.id)).toEqual([['a.png', false, 'the model could not read a picture in this turn']]);
    await send(t, s.id, 'And now?');
    expect(receipts(t, s.id)).toEqual([['a.png', true, undefined]]);
  });

  test('the step-limit report of a turn sent without pictures goes without them too', async () => {
    t = await startTestEngine({
      models: ['claude-sonnet-5-5'],
      script: [[{ tool: 'Read', input: { file_path: 'a.txt' } }]],
      route: (body, text) => (body.tool_choice ? [{ text: 'Report.' }] : refuseImages(1)(body, text)),
      overrides: { limits: { maxSteps: 2 } } as never,
    });
    writeFileSync(join(t.cwd, 'a.txt'), 'hello');
    const s = await t.engine.createSession({ title: 'pic', agent: 'coder', cwd: t.cwd, model: 'mock/claude-sonnet-5-5' });
    await send(t, s.id, 'Read a.txt', [{ mediaType: 'image/png', data: b64(PNG), name: 'a.png' }]);
    const wrap = t.requests.at(-1)!;
    expect(JSON.parse(wrap).tool_choice).toEqual({ type: 'none' });
    expect(wrap).not.toContain('"type":"image"');
    expect(wrap).toContain(LEFT_OUT);
  });

  test('retried once per turn: a second refusal ends the turn with the error', async () => {
    t = await startTestEngine({ models: ['claude-sonnet-5-5'], script: [[{ text: 'never' }]], route: () => ({ status: 400, error: 'Could not process image' }) });
    const s = await t.engine.createSession({ title: 'pic', agent: 'coder', cwd: t.cwd, model: 'mock/claude-sonnet-5-5' });
    await send(t, s.id, 'Two pictures', [
      { mediaType: 'image/png', data: b64(PNG), name: 'a.png' },
      { mediaType: 'image/png', data: b64(PNG), name: 'b.png' },
    ]);
    expect(t.requests.length).toBe(2);
    expect(notices(t, s.id)).toHaveLength(1);
  });
});

/**
 * Answers Anthropic's "The PDF specified was not valid" for the first of `bad` a request carries, naming its
 * place (messages.N.content.M) the way the API does, while `on()` says so.
 */
function refusePdfs(bad: string[], on = () => true) {
  return (body: RequestBody) => {
    if (!on()) return undefined;
    for (const [i, m] of ((body.messages ?? []) as Array<{ content: unknown }>).entries()) {
      if (!Array.isArray(m.content)) continue;
      const j = m.content.findIndex((b: { source?: { data?: string } }) => b.source?.data !== undefined && bad.includes(b.source.data));
      if (j >= 0) return { status: 400, error: `messages.${i}.content.${j}.pdf.source.base64.data: The PDF specified was not valid.` };
    }
    return undefined;
  };
}

const pdfNotices = (t: TestEngine, id: string) => t.engine.repos.messages.list(id).flatMap((m) => m.content).flatMap((b) => (b.type === 'text' && b.text.startsWith('A PDF could not be opened') ? [b.text] : []));
const modelOf = (req: string) => (JSON.parse(req) as { model: string }).model;

describe('a PDF the model could not open', () => {
  const BAD1 = b64(makePdf('first broken'));
  const BAD2 = b64(makePdf('second broken'));
  const GOOD = b64(makePdf('fine'));
  const pdfs = (...names: Array<[string, string]>) => names.map(([name, data]) => ({ mediaType: 'application/pdf', data, name }));

  test('the PDF the error names is replaced in the history, a good newer one stays, and the same model answers', async () => {
    t = await startTestEngine({ models: ['claude-sonnet-5-5'], script: [[{ text: 'Read the rest.' }]], route: refusePdfs([BAD1]) });
    const s = await t.engine.createSession({ title: 'pdf', agent: 'coder', cwd: t.cwd, model: 'mock/claude-sonnet-5-5' });
    await send(t, s.id, 'Summarise these', pdfs(['803-2 INQUIRY.pdf', BAD1], ['Terms.pdf', GOOD]));

    expect(t.requests.length).toBe(2);
    expect(t.requests[0]).toContain(BAD1);
    expect(t.requests[1]).not.toContain(BAD1);
    expect(t.requests[1]).toContain(GOOD);
    expect(t.requests[1]).toContain('[803-2 INQUIRY.pdf could not be sent as a PDF (the model could not open it)');
    expect(t.requests.map(modelOf)).toEqual(['claude-sonnet-5-5', 'claude-sonnet-5-5']);
    expect(pdfNotices(t, s.id)).toEqual(['A PDF could not be opened by the model and was sent as text: 803-2 INQUIRY.pdf.']);
    expect(t.engine.repos.messages.list(s.id).filter((m) => m.role === 'assistant').at(-1)?.stopReason).not.toBe('error');
  });

  test('two bad PDFs: each failed send fixes one, so the turn converges on the same model', async () => {
    t = await startTestEngine({ models: ['claude-sonnet-5-5'], script: [[{ text: 'Done.' }], [{ text: 'Next.' }]], route: refusePdfs([BAD1, BAD2]) });
    const s = await t.engine.createSession({ title: 'pdf', agent: 'coder', cwd: t.cwd, model: 'mock/claude-sonnet-5-5' });
    await send(t, s.id, 'Summarise these', pdfs(['a.pdf', BAD1], ['b.pdf', BAD2], ['ok.pdf', GOOD]));

    expect(t.requests.length).toBe(3);
    expect(t.requests[2]).not.toContain(BAD1);
    expect(t.requests[2]).not.toContain(BAD2);
    expect(t.requests[2]).toContain(GOOD);
    expect(new Set(t.requests.map(modelOf))).toEqual(new Set(['claude-sonnet-5-5']));
    expect(pdfNotices(t, s.id)).toHaveLength(2);
    await send(t, s.id, 'And now?');
    expect(t.requests.length).toBe(4);
    expect(t.requests[3]).toContain(GOOD);
  });

  test('a chat already stuck on a stored PDF recovers on its next plain send', async () => {
    let refusing = false;
    t = await startTestEngine({ models: ['claude-sonnet-5-5'], script: [[{ text: 'Got it.' }], [{ text: 'Unstuck.' }]], route: refusePdfs([BAD1], () => refusing) });
    const s = await t.engine.createSession({ title: 'pdf', agent: 'coder', cwd: t.cwd, model: 'mock/claude-sonnet-5-5' });
    await send(t, s.id, 'Here', pdfs(['old.pdf', BAD1]));
    refusing = true;
    await send(t, s.id, 'What does it say?');
    expect(t.requests.length).toBe(3);
    expect(t.requests[2]).not.toContain(BAD1);
    expect(pdfNotices(t, s.id)).toEqual(['A PDF could not be opened by the model and was sent as text: old.pdf.']);
  });
});
