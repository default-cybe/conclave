import { expect, test } from 'bun:test';
import { startTestEngine } from './harness';

test('a task update clears the project with "" and the due date with 0; a missing field keeps them', async () => {
  const t = await startTestEngine({ script: [] });
  try {
    const task = t.engine.createTask({ title: 'clear me', project: 'uni', due: 1_800_000_000_000 }, 'owner');
    expect(t.engine.updateTask(task.id, { title: 'kept' })).toMatchObject({ project: 'uni', due: 1_800_000_000_000 });
    t.engine.updateTask(task.id, { project: '', due: 0 });
    const back = t.engine.repos.tasks.get(task.id)!;
    expect([back.project, back.due]).toEqual([undefined, undefined]);
  } finally {
    await t.close();
  }
});
