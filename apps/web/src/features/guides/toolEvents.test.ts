import { afterEach, describe, expect, it, vi } from 'vitest';
import { TOOL_EVENT_NAMES, buildToolEvent, emitToolEvent, sanitizeToolProps } from './toolEvents';

describe('toolEvents', () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  it('descarta qualquer propriedade fora da lista (nunca entra nome, telefone, preço, local)', () => {
    const p = sanitizeToolProps('missing_poster', { species: 'cat', name: 'Mimi', phone: '31988887777', price: 180, lastSeen: 'Savassi', with_photo: true, days: 75 });
    expect(p).toEqual({ tool: 'missing_poster', species: 'cat', with_photo: true, days_bucket: '60-119' });
    expect(JSON.stringify(p)).not.toMatch(/Mimi|3198|Savassi|180/);
  });
  it('strings longas são descartadas', () => {
    expect(sanitizeToolProps('x', { channel: 'a'.repeat(40) })).toEqual({ tool: 'x' });
  });
  it('por padrão (flag desligada) não envia nada ao servidor, mas emite o CustomEvent local', () => {
    const f = vi.fn(); vi.stubGlobal('fetch', f);
    const got: unknown[] = []; window.addEventListener('petmol:tool', (e) => got.push((e as CustomEvent).detail), { once: true });
    emitToolEvent('ration_planner', 'started');
    expect(f).not.toHaveBeenCalled();
    expect(got).toHaveLength(1);
  });
  it('evento montado usa só nomes do vocabulário e leva UTM/anonymous_id sem conteúdo digitado', () => {
    const ev = buildToolEvent('tool_result', 'ration_planner', { days: 40, animals: 2, with_price: true, price: 199 });
    expect(TOOL_EVENT_NAMES).toContain(ev.event_name);
    expect(ev.properties).toEqual({ tool: 'ration_planner', days_bucket: '30-59', animals: 2, with_price: true });
    expect(ev.anonymous_id).toBeTruthy();
  });
  it('vocabulário não termina em _view (o backend renomearia para screen_view)', () => {
    for (const n of TOOL_EVENT_NAMES) expect(n.endsWith('_view')).toBe(false);
  });
});
