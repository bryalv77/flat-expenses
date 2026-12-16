import { describe, expect, it, vi } from 'vitest';

import { runAssistant, toolDefs, validated } from './assistant';

// Workers AI speaks the OpenAI chat-completions shape.
const answer = (content: string) => ({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }] });
const call = (name: string, args: unknown, id = 'c1') => ({ choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) } }] } }] });
const client = (...replies: object[]) => {
  const chat = vi.fn();
  for (const r of replies) chat.mockResolvedValueOnce(r);
  return { chat, c: { chat } };
};
const base = { system: 's', messages: [{ role: 'user' as const, content: 'hola' }], defs: [] };

describe('runAssistant', () => {
  it('returns the text of a plain answer', async () => {
    const { c, chat } = client(answer('Hola'));
    expect(await runAssistant({ ...base, client: c, tools: {} })).toBe('Hola');
    expect(chat.mock.calls[0]![0].messages[0]).toEqual({ role: 'system', content: 's' });
  });

  it('runs a requested tool, sends back its result and returns the final text', async () => {
    const { c, chat } = client(call('list_houses', {}), answer('Tienes 1 piso'));
    const run = vi.fn(async () => ({ ok: true, data: [{ name: 'Piso' }] }));
    expect(await runAssistant({ ...base, client: c, tools: { list_houses: run } })).toBe('Tienes 1 piso');
    expect(run).toHaveBeenCalledWith({});
    const second = chat.mock.calls[1]![0].messages;
    expect(second.at(-2)).toMatchObject({ role: 'assistant', tool_calls: [{ id: 'c1' }] });
    expect(second.at(-1)).toEqual({ role: 'tool', tool_call_id: 'c1', content: '[{"name":"Piso"}]' });
  });

  it('accepts arguments given as an object or as a JSON string', async () => {
    const run = vi.fn(async () => ({ ok: true }));
    await runAssistant({ ...base, client: client(call('t', { a: 1 }), answer('x')).c, tools: { t: run } });
    await runAssistant({ ...base, client: client(call('t', '{"a":2}'), answer('x')).c, tools: { t: run } });
    expect(run.mock.calls).toEqual([[{ a: 1 }], [{ a: 2 }]]);
  });

  it('tells the model when its arguments are not valid JSON', async () => {
    const { c, chat } = client(call('t', '{oops'), answer('ok'));
    const run = vi.fn();
    await runAssistant({ ...base, client: c, tools: { t: run } });
    expect(run).not.toHaveBeenCalled();
    expect(chat.mock.calls[1]![0].messages.at(-1).content).toMatch(/JSON/);
  });

  it('reports a failed tool as text the model can read', async () => {
    const { c, chat } = client(call('add_bill', {}), answer('Falta la categoría'));
    await runAssistant({ ...base, client: c, tools: { add_bill: async () => ({ ok: false, message: 'No category' }) } });
    expect(chat.mock.calls[1]![0].messages.at(-1).content).toBe('Error: No category');
  });

  it('answers an unknown tool with an error instead of throwing', async () => {
    const { c, chat } = client(call('rm_rf', {}), answer('ok'));
    await runAssistant({ ...base, client: c, tools: {} });
    expect(chat.mock.calls[1]![0].messages.at(-1).content).toMatch(/Unknown tool/);
  });

  it('answers every call of a parallel tool turn', async () => {
    const two = { choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [
      { id: 'a', type: 'function', function: { name: 't', arguments: '{}' } }, { id: 'b', type: 'function', function: { name: 't', arguments: '{}' } }] } }] };
    const { c, chat } = client(two, answer('ok'));
    await runAssistant({ ...base, client: c, tools: { t: async () => ({ ok: true, data: 1 }) } });
    expect(chat.mock.calls[1]![0].messages.slice(-2).map((m: { tool_call_id: string }) => m.tool_call_id)).toEqual(['a', 'b']);
  });

  it('gives up after maxTurns tool rounds', async () => {
    const { c, chat } = client(...Array.from({ length: 5 }, () => call('t', {})));
    const out = await runAssistant({ ...base, client: c, tools: { t: async () => ({ ok: true }) }, maxTurns: 3 });
    expect(chat).toHaveBeenCalledTimes(3);
    expect(out).toMatch(/./);
  });

  it('never returns an empty message', async () => {
    expect((await runAssistant({ ...base, client: client(answer('')).c, tools: {} })).length).toBeGreaterThan(0);
  });
});

describe('tools for the model', () => {
  it('defines every tool in the OpenAI function format', () => {
    const defs = toolDefs() as unknown as { type: string; function: { name: string; parameters: { type: string } } }[];
    expect(defs.map((d) => d.function.name)).toEqual(['list_houses', 'list_categories', 'list_members', 'list_bills', 'spending_summary', 'add_bill']);
    expect(defs.every((d) => d.type === 'function' && d.function.parameters.type === 'object')).toBe(true);
  });

  it('rejects wrong arguments with a message and coerces numbers sent as text', async () => {
    const add = vi.fn(async () => ({ ok: true }));
    const v = validated('add_bill', add);
    expect((await v({ amount: 'abc' })).ok).toBe(false);
    expect((await v({ category: 'x' })).message).toMatch(/amount/);
    await v({ category: 'Luz', amount: '45,50', charge_date: '2026-10-05' });
    expect(add).toHaveBeenCalledWith(expect.objectContaining({ amount: 45.5 }));
  });
});
