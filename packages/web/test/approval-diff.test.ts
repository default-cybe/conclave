import { describe, expect, test } from 'bun:test';
import type { ApprovalRequest } from '@conclave/core/types';
import { editDiff } from '../src/components/inbox/ApprovalCard';

const ask = (tool: string, input: Record<string, unknown>) => ({ id: 'a1', sessionId: 's1', toolUseId: 't1', tool, input, summary: '', createdAt: 0 }) as unknown as ApprovalRequest;

describe('an approval shows the changes it would make', () => {
  test('a Write with only its file and content shows the whole file as added', () => {
    expect(editDiff(ask('Write', { file_path: 'notes.md', content: '# Notes\nhi' }))).toBe('--- /dev/null\n+++ b/notes.md\n@@ -0,0 +1,2 @@\n+# Notes\n+hi');
  });

  test('the call’s own diff wins, then old and new text', () => {
    expect(editDiff(ask('Write', { diff: '@@ x @@', content: 'a' }))).toBe('@@ x @@');
    expect(editDiff(ask('Edit', { file_path: 'a.ts', old_string: 'x', new_string: 'y' }))).toBe('--- a/a.ts\n+++ b/a.ts\n@@ -1,1 +1,1 @@\n-x\n+y');
    expect(editDiff(ask('Bash', { command: 'ls' }))).toBeUndefined();
  });
});
