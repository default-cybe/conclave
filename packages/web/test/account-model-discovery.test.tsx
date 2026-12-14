import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AccountDto } from '@conclave/core/client';
import { AccountRow } from '../src/features/settings/accounts';

test('account card shows model discovery failure and clears it after recovery', () => {
  const a: AccountDto = { id: 'codex-test', credential: 'codex-test.json', label: 'Test plan', vendor: 'openai', vendorName: 'ChatGPT', kind: 'subscription', enabled: true, state: 'unknown', windows: [], models: [{ id: 'gpt-6-astra', name: 'Plan name' }], saved: false };
  const noop = () => {};
  const render = (account: AccountDto) => renderToStaticMarkup(<AccountRow a={account} rank={1} first last now={0} busy={null} management={false} onMove={noop} onPause={noop} onTry={noop} onRefresh={noop} onRemove={noop} onBudget={noop} onRename={noop} noted all={[account]} onSaved={noop} />);
  const failed = render({ ...a, modelError: 'codex-models answered 401.' });
  expect(failed).toContain('role="status"');
  expect(failed).toContain('Model discovery: codex-models answered 401.');
  expect(failed).toContain('1 model');
  expect(failed).toContain('Ready');
  expect(render({ ...a, models: [], modelError: 'codex-models answered 401.' })).toContain('Model discovery: codex-models answered 401.');
  const recovered = render(a);
  expect(recovered).not.toContain('Model discovery:');
  expect(recovered).not.toContain('codex-models');
  expect(recovered).toContain('1 model');
});

test('the account name opens its drawer only when the list passes onOpen', () => {
  const a: AccountDto = { id: 'codex-test', credential: 'codex-test.json', label: 'Test plan', vendor: 'openai', vendorName: 'ChatGPT', kind: 'subscription', enabled: true, state: 'ready', windows: [], models: [], saved: false };
  const noop = () => {};
  const html = (onOpen?: () => void) => renderToStaticMarkup(<AccountRow a={a} rank={1} first last now={0} busy={null} management={false} onMove={noop} onPause={noop} onTry={noop} onRefresh={noop} onRemove={noop} onBudget={noop} onRename={noop} onOpen={onOpen} noted all={[a]} onSaved={noop} />);
  expect(html(noop)).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*>Test plan<\/button>/);
  expect(html()).not.toContain('aria-haspopup="dialog"');
});
