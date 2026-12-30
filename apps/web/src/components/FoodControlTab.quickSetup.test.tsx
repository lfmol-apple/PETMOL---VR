import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FoodControlTab } from './FoodControlTab';

// Pedido do dono (17/10/2026): a tela da 1ª ração ("Saiba quando a ração do Baby vai acabar") só perguntava a
// duração. Agora, no modo rápido, mostra a MESMA escolha da edição — Por peso / Por duração — com os campos de cada.

vi.mock('@/lib/auth-token', () => ({ getToken: () => 'tok' }));
vi.mock('@/lib/v1Metrics', () => ({ trackV1Metric: vi.fn() }));
vi.mock('@/features/notifications/pushService', () => ({
  scheduleFoodReminder: vi.fn(), buildRemindAt: vi.fn(() => null),
}));
vi.mock('@/features/interactions/userPromptChannel', () => ({ requestUserDecision: vi.fn(), showAppToast: vi.fn() }));
// o leitor de código de barras só nos interessa para "digitar manualmente" (revela o formulário)
vi.mock('@/components/ProductBarcodeScanner', () => ({
  ProductBarcodeScanner: (p: { onManualEntry?: () => void; onProductConfirmed?: (x: unknown) => void }) => (
    <div>
      <button type="button" onClick={() => p.onManualEntry?.()}>revelar-formulario</button>
      <button type="button" onClick={() => p.onProductConfirmed?.({ barcode: '789', name: 'Ração Golden Adultos', category: 'food', found: true })}>
        confirmar-produto
      </button>
    </div>
  ),
}));

const posted: unknown[] = [];

beforeEach(() => {
  posted.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      posted.push(JSON.parse(String(init.body)));
      return { ok: true, status: 200, json: async () => ({ plan: { enabled: true, items: [] }, estimate: {} }), text: async () => '' };
    }
    return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function open() {
  render(<FoodControlTab petId="p1" petName="Baby" species="dog" embedded hideInternalHeader formRequest={{ id: 1, mode: 'quick_setup' }} />);
  fireEvent.click(screen.getByText('revelar-formulario'));
}

describe('FoodControlTab — modo rápido (1ª ração)', () => {
  it('Por peso NÃO volta para 30 dias quando o pai re-renderiza com um formRequest novo', async () => {
    const props = { petId: 'p1', petName: 'Baby', species: 'dog' as const, embedded: true, hideInternalHeader: true };
    const { rerender } = render(<FoodControlTab {...props} formRequest={{ id: 1, mode: 'quick_setup' }} />);
    fireEvent.click(screen.getByText('revelar-formulario'));
    fireEvent.click(await screen.findByText('Sei quantos gramas meu pet come por dia'));
    expect(screen.getByText('Pacote (kg)')).toBeTruthy();
    // objeto NOVO (mesmo id/mode), como o pai faz a cada render
    rerender(<FoodControlTab {...props} formRequest={{ id: 1, mode: 'quick_setup' }} />);
    rerender(<FoodControlTab {...props} formRequest={{ id: 1, mode: 'quick_setup' }} />);
    expect(screen.getByText('Pacote (kg)')).toBeTruthy();
    expect(screen.queryByPlaceholderText('Ex: 30')).toBeNull();
  });

  it('pergunta em linguagem simples, sem "Por peso / Por duração", sem opções prontas e sem valor pré-preenchido', async () => {
    open();
    expect(await screen.findByText('Quanto tempo você acha que esse pacote dura?')).toBeTruthy();
    expect(screen.queryByText('Por peso')).toBeNull();
    expect(screen.queryByText('Por duração')).toBeNull();
    expect(screen.queryByText('Como controlar a reposição desta ração:')).toBeNull();
    expect((screen.getByLabelText('Quanto tempo dura') as HTMLInputElement).value).toBe('');
    expect(screen.getByLabelText('Unidade de tempo')).toBeTruthy();
    expect(screen.getByText('Sei quantos gramas meu pet come por dia')).toBeTruthy();
    // nada de prazos prontos do PETMOL
    expect(screen.queryByText('1 mês e meio')).toBeNull();
    expect(screen.queryByText('Ainda não sei')).toBeNull();
  });

  it('Por peso mostra Pacote (kg) e Consumo/dia (g) em vez da duração', async () => {
    open();
    fireEvent.click(await screen.findByText('Sei quantos gramas meu pet come por dia'));
    expect(screen.getByText('Pacote (kg)')).toBeTruthy();
    expect(screen.getByText('Consumo/dia (g)')).toBeTruthy();
    expect(screen.queryByPlaceholderText('Ex: 30')).toBeNull();
  });

  it('Por peso exige pacote e consumo antes de salvar', async () => {
    open();
    fireEvent.click(await screen.findByText('Sei quantos gramas meu pet come por dia'));
    fireEvent.change(screen.getByPlaceholderText('Ex: Royal Canin, Guabi Natural, petisco...'), { target: { value: 'Golden' } });
    fireEvent.click(screen.getByText('✅ Confirmar alimentação'));
    expect(await screen.findByText('Informe o tamanho do pacote em kg.')).toBeTruthy();
    expect(posted.length).toBe(0);
    fireEvent.change(screen.getByPlaceholderText('Ex: 15'), { target: { value: '10' } });
    fireEvent.click(screen.getByText('✅ Confirmar alimentação'));
    expect(await screen.findByText('Informe o consumo diário em gramas.')).toBeTruthy();
    expect(posted.length).toBe(0);
  });

  it('Por peso salva pacote e consumo (sem forçar a duração)', async () => {
    open();
    fireEvent.click(await screen.findByText('Sei quantos gramas meu pet come por dia'));
    fireEvent.change(screen.getByPlaceholderText('Ex: Royal Canin, Guabi Natural, petisco...'), { target: { value: 'Golden' } });
    fireEvent.change(screen.getByPlaceholderText('Ex: 15'), { target: { value: '10' } });
    fireEvent.change(screen.getByPlaceholderText('Ex: 300'), { target: { value: '250' } });
    fireEvent.click(screen.getByText('✅ Confirmar alimentação'));
    await waitFor(() => expect(posted.length).toBe(1));
    const body = posted[0] as { package_size_kg: number; daily_amount_g: number; no_consumption_control: boolean };
    expect(body.package_size_kg).toBe(10);
    expect(body.daily_amount_g).toBe(250);
    expect(body.no_consumption_control).toBe(false);
  });

  it('o tutor digita 10 e escolhe "dias": salva 10 dias e mostra a data prevista', async () => {
    open();
    fireEvent.change(await screen.findByPlaceholderText('Ex: Royal Canin, Guabi Natural, petisco...'), { target: { value: 'Golden' } });
    fireEvent.change(screen.getByLabelText('Quanto tempo dura'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Unidade de tempo'), { target: { value: 'dias' } });
    expect(screen.getByText(/Vai acabar por volta de/)).toBeTruthy();
    fireEvent.click(screen.getByText('✅ Confirmar alimentação'));
    await waitFor(() => expect(posted.length).toBe(1));
    const body = posted[0] as { duration_days: number; no_consumption_control: boolean; daily_amount_g: number | null };
    expect(body.duration_days).toBe(10);
    expect(body.no_consumption_control).toBe(true);
    expect(body.daily_amount_g).toBeNull();
  });

  it('semanas multiplicam por 7', async () => {
    open();
    fireEvent.change(await screen.findByPlaceholderText('Ex: Royal Canin, Guabi Natural, petisco...'), { target: { value: 'Golden' } });
    fireEvent.change(screen.getByLabelText('Unidade de tempo'), { target: { value: 'semanas' } });
    fireEvent.change(screen.getByLabelText('Quanto tempo dura'), { target: { value: '4' } });
    fireEvent.click(screen.getByText('✅ Confirmar alimentação'));
    await waitFor(() => expect(posted.length).toBe(1));
    expect((posted[0] as { duration_days: number }).duration_days).toBe(28);
  });

  it('"meses" respeita o calendário (1 mês = do mesmo dia ao mesmo dia do mês seguinte)', async () => {
    open();
    fireEvent.change(await screen.findByPlaceholderText('Ex: Royal Canin, Guabi Natural, petisco...'), { target: { value: 'Golden' } });
    fireEvent.change(screen.getByLabelText('Quanto tempo dura'), { target: { value: '1' } });
    fireEvent.click(screen.getByText('✅ Confirmar alimentação'));
    await waitFor(() => expect(posted.length).toBe(1));
    const days = (posted[0] as { duration_days: number }).duration_days;
    expect(days).toBeGreaterThanOrEqual(28);
    expect(days).toBeLessThanOrEqual(31);
  });

  it('"Prefiro escolher o dia em que acaba" troca para o campo de data', async () => {
    open();
    await screen.findByPlaceholderText('Ex: Royal Canin, Guabi Natural, petisco...');
    fireEvent.click(screen.getByText('Prefiro escolher o dia em que acaba'));
    expect(screen.getByPlaceholderText('Escolher o dia em que acaba')).toBeTruthy();
    expect(screen.getByText('Prefiro dizer quanto tempo dura')).toBeTruthy();
  });

  it('sem informar o prazo salva a ração SEM duração inventada e sem erro', async () => {
    open();
    fireEvent.change(await screen.findByPlaceholderText('Ex: Royal Canin, Guabi Natural, petisco...'), { target: { value: 'Golden' } });
    expect(screen.getByText(/Não sabe agora\? Pode deixar em branco/)).toBeTruthy();
    fireEvent.click(screen.getByText('✅ Confirmar alimentação'));
    await waitFor(() => expect(posted.length).toBe(1));
    const body = posted[0] as { duration_days: number | null; food_brand: string; last_refill_date: string | null };
    expect(body.duration_days).toBeNull();
    expect(body.food_brand).toBe('Golden');
    expect(body.last_refill_date).toBeTruthy();
    expect(screen.queryByText('Informe a duração em dias.')).toBeNull();
  });

  it('depois que a ração é confirmada, a busca (Buscar/Não encontrei/Escanear) some e fica só o controle, com "Trocar produto"', async () => {
    render(<FoodControlTab petId="p1" petName="Baby" species="dog" embedded hideInternalHeader formRequest={{ id: 1, mode: 'quick_setup' }} />);
    // produto escolhido pela busca/leitura
    fireEvent.click(screen.getByText('confirmar-produto'));
    expect(await screen.findByText('Quanto tempo você acha que esse pacote dura?')).toBeTruthy();
    expect(screen.queryByText('confirmar-produto')).toBeNull();          // a busca saiu
    expect(screen.queryByText('revelar-formulario')).toBeNull();
    expect(screen.getByText('Trocar produto')).toBeTruthy();
    // "Voltar" reabre a busca
    fireEvent.click(screen.getByText('Trocar produto'));
    expect(screen.getByText('confirmar-produto')).toBeTruthy();
    expect(screen.queryByText('Trocar produto')).toBeNull();
  });

  it('no caminho manual, a busca some quando o tutor termina de digitar o produto', async () => {
    open();
    const campo = await screen.findByPlaceholderText('Ex: Royal Canin, Guabi Natural, petisco...');
    expect(screen.getByText('confirmar-produto')).toBeTruthy();           // enquanto digita, a busca continua à mão
    fireEvent.change(campo, { target: { value: 'Golden Adultos' } });
    fireEvent.blur(campo);
    await waitFor(() => expect(screen.queryByText('confirmar-produto')).toBeNull());
    expect(screen.getByText('Trocar produto')).toBeTruthy();
  });

  it('com a ração confirmada, mostra um cartão compacto com o nome (sem o campo Marca/Produto)', async () => {
    render(<FoodControlTab petId="p1" petName="Baby" species="dog" embedded hideInternalHeader formRequest={{ id: 1, mode: 'quick_setup' }} />);
    fireEvent.click(screen.getByText('confirmar-produto'));
    expect(await screen.findByText('Ração Golden Adultos')).toBeTruthy();
    expect(screen.queryByPlaceholderText('Ex: Royal Canin, Guabi Natural, petisco...')).toBeNull();
  });

  it('a data de início vira uma linha "Contando a partir de hoje · alterar" e só abre o campo se o tutor quiser', async () => {
    render(<FoodControlTab petId="p1" petName="Baby" species="dog" embedded hideInternalHeader formRequest={{ id: 1, mode: 'quick_setup' }} />);
    fireEvent.click(screen.getByText('confirmar-produto'));
    expect(await screen.findByText(/Contando a partir de/)).toBeTruthy();
    expect(screen.queryByText('Data início')).toBeNull();
    fireEvent.click(screen.getByText('alterar'));
    expect(screen.getByText('Data início')).toBeTruthy();
  });

  it('avisa o pai quando a tela do controle fica à vista (para tirar "Fazer depois")', async () => {
    const onStage = vi.fn();
    render(<FoodControlTab petId="p1" petName="Baby" species="dog" embedded hideInternalHeader onQuickStageChange={onStage}
      formRequest={{ id: 1, mode: 'quick_setup' }} />);
    await waitFor(() => expect(onStage).toHaveBeenLastCalledWith(false));   // só a busca à vista
    fireEvent.click(screen.getByText('confirmar-produto'));
    await waitFor(() => expect(onStage).toHaveBeenLastCalledWith(true));
  });
});

describe('FoodControlTab — modo rápido: lembrete recolhido', () => {
  it('só mostra a linha "Avisamos 3 dias antes" depois que há prazo, e "alterar" abre a roda', async () => {
    open();
    fireEvent.change(await screen.findByPlaceholderText('Ex: Royal Canin, Guabi Natural, petisco...'), { target: { value: 'Golden' } });
    expect(screen.queryByText(/dias antes/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Quanto tempo dura'), { target: { value: '2' } });
    expect(screen.getByText(/dias antes/)).toBeTruthy();
    expect(screen.queryByText('Role para cima ou para baixo para escolher os dias')).toBeNull();
    fireEvent.click(screen.getAllByText('alterar', { selector: 'button' })[1]);
    expect(screen.getByText('Role para cima ou para baixo para escolher os dias')).toBeTruthy();
  });
});

describe('FoodControlTab — modo rápido: nunca salva plano vazio', () => {
  it('sem ração escolhida não existe o botão "Confirmar alimentação" (nada de "Ração salva" com plano vazio)', async () => {
    render(<FoodControlTab petId="p1" petName="Baby" species="dog" embedded hideInternalHeader formRequest={{ id: 1, mode: 'quick_setup' }} />);
    expect(screen.queryByText('✅ Confirmar alimentação')).toBeNull();
    // modo "digitar manualmente" aberto, mas ainda sem nome: continua sem botão
    fireEvent.click(screen.getByText('revelar-formulario'));
    await screen.findByPlaceholderText('Ex: Royal Canin, Guabi Natural, petisco...');
    expect(screen.queryByText('✅ Confirmar alimentação')).toBeNull();
    // digitou o nome: o botão aparece e salva
    fireEvent.change(screen.getByPlaceholderText('Ex: Royal Canin, Guabi Natural, petisco...'), { target: { value: 'Golden' } });
    fireEvent.click(screen.getByText('✅ Confirmar alimentação'));
    await waitFor(() => expect(posted.length).toBe(1));
    expect((posted[0] as { food_brand: string }).food_brand).toBe('Golden');
  });

  it('escolher o produto pela busca/leitura também libera o botão', async () => {
    render(<FoodControlTab petId="p1" petName="Baby" species="dog" embedded hideInternalHeader formRequest={{ id: 1, mode: 'quick_setup' }} />);
    expect(screen.queryByText('✅ Confirmar alimentação')).toBeNull();
    fireEvent.click(screen.getByText('confirmar-produto'));
    expect(await screen.findByText('✅ Confirmar alimentação')).toBeTruthy();
  });
});
