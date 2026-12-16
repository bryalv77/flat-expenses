import { describe, expect, it, vi } from 'vitest';

import { runAssistant } from './assistant';

const text = (t: string) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] });
const toolUse = (name: string, input: object) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'tu1', name, input }] });
const client = (...replies: object[]) => {
  const create = vi.fn();
  for (const r of replies) create.mockResolvedValueOnce(r);
  return { create, c: { beta: { messages: { create } } } };
};
const base = { model: 'm', system: 's', messages: [{ role: 'user' as const, content: 'hola' }], defs: [] };

describe('runAssistant', () => {
  it('returns the text of a plain answer', async () => {
    const { c } = client(text('Hola'));
    expect(await runAssistant({ ...base, client: c, tools: {} })).toBe('Hola');
  });

  it('runs a requested tool, sends back its result and returns the final text', async () => {
    const { c, create } = client(toolUse('list_houses', {}), text('Tienes 1 piso'));
    const run = vi.fn(async () => ({ ok: true, data: [{ name: 'Piso' }] }));
    expect(await runAssistant({ ...base, client: c, tools: { list_houses: run } })).toBe('Tienes 1 piso');
    expect(run).toHaveBeenCalledWith({});
    const second = create.mock.calls[1]![0].messages;
    expect(second.at(-2)).toMatchObject({ role: 'assistant' }); // the tool_use turn is replayed unchanged
    expect(second.at(-1)).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: '[{"name":"Piso"}]', is_error: false }] });
  });

  it('reports a failed tool as an error result the model can read', async () => {
    const { c, create } = client(toolUse('add_bill', {}), text('Falta la categoría'));
    const run = vi.fn(async () => ({ ok: false, message: 'No category' }));
    await runAssistant({ ...base, client: c, tools: { add_bill: run } });
    expect(create.mock.calls[1]![0].messages.at(-1).content[0]).toMatchObject({ content: 'No category', is_error: true });
  });

  it('answers an unknown tool with an error instead of throwing', async () => {
    const { c, create } = client(toolUse('rm_rf', {}), text('ok'));
    await runAssistant({ ...base, client: c, tools: {} });
    expect(create.mock.calls[1]![0].messages.at(-1).content[0]).toMatchObject({ is_error: true });
  });

  it('gives up after maxTurns tool rounds', async () => {
    const { c, create } = client(...Array.from({ length: 5 }, () => toolUse('list_houses', {})));
    const out = await runAssistant({ ...base, client: c, tools: { list_houses: async () => ({ ok: true, data: [] }) }, maxTurns: 3 });
    expect(create).toHaveBeenCalledTimes(3);
    expect(out).toMatch(/./);
  });

  it('says so when the model refuses', async () => {
    const { c } = client({ stop_reason: 'refusal', content: [] });
    expect(await runAssistant({ ...base, client: c, tools: {} })).toMatch(/no puedo|can't/i);
  });
});
