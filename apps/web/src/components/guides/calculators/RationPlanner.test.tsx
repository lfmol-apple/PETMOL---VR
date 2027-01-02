import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { RationPlanner } from './RationPlanner';

vi.mock('@/components/guides/DesktopInstallQr', () => ({ DesktopInstallQr: () => <aside data-testid="qr" /> }));
vi.mock('@/components/guides/WebInstallStrip', () => ({ WebInstallStrip: ({ title }: { title: string }) => <aside data-testid="invite">{title}</aside> }));

function fill(label: RegExp | string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe('RationPlanner', () => {
  it('calcula duração, data e custo e mostra o convite só depois do resultado', () => {
    render(<RationPlanner />);
    expect(screen.queryByTestId('invite')).toBeNull();
    fill('Tamanho do saco', '15');
    fill('Consumo por dia', '200');
    fill(/Quanto custou o saco/, '180');
    fill(/Abri \(ou vou abrir\)/, '02/01/2027');
    fireEvent.click(screen.getByRole('button', { name: 'Calcular' }));
    expect(screen.getByTestId('days').textContent).toMatch(/75 dias/);
    expect(screen.getByTestId('end-date').textContent).toBe('18/03/2027');
    expect(screen.getByTestId('cost').textContent).toMatch(/12,00/);
    expect(screen.getByTestId('cost').textContent).toMatch(/2,40/);
    expect(screen.getByTestId('invite')).toBeTruthy();
    expect(screen.getByText(/não o consumo real medido/i)).toBeTruthy();
    expect(screen.getByText(/não é preço de loja nem preço pago comprovado/i)).toBeTruthy();
  });

  it('sem preço não mostra custo', () => {
    render(<RationPlanner />);
    fill('Tamanho do saco', '10'); fill('Consumo por dia', '250');
    fill(/Abri \(ou vou abrir\)/, '02/01/2027');
    fireEvent.click(screen.getByRole('button', { name: 'Calcular' }));
    expect(screen.getByTestId('days').textContent).toMatch(/40 dias/);
    expect(screen.queryByTestId('cost')).toBeNull();
  });

  it('entrada inválida mostra o erro no campo e nenhum resultado', () => {
    render(<RationPlanner />);
    fill('Tamanho do saco', 'abc'); fill('Consumo por dia', '');
    fireEvent.click(screen.getByRole('button', { name: 'Calcular' }));
    expect(screen.getAllByRole('alert').length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByTestId('days')).toBeNull();
    expect(screen.getByLabelText('Tamanho do saco').getAttribute('aria-invalid')).toBe('true');
  });

  it('vários animais: soma o consumo', () => {
    render(<RationPlanner />);
    fill('Tamanho do saco', '15');
    fill('Consumo por dia', '200');
    fireEvent.click(screen.getByRole('button', { name: /Outro animal come deste saco/ }));
    fill('Consumo por dia do animal 2', '100');
    fill(/Abri \(ou vou abrir\)/, '02/01/2027');
    fireEvent.click(screen.getByRole('button', { name: 'Calcular' }));
    expect(screen.getByTestId('days').textContent).toMatch(/50 dias/);
  });

  it('atalho de tamanho preenche o saco em kg', () => {
    render(<RationPlanner />);
    fireEvent.click(screen.getByRole('button', { name: '10 kg' }));
    expect((screen.getByLabelText('Tamanho do saco') as HTMLInputElement).value).toBe('10');
  });

  it('link do WhatsApp não leva nome de pet nem preço', () => {
    render(<RationPlanner />);
    fill('Tamanho do saco', '15'); fill('Consumo por dia', '200'); fill(/Quanto custou o saco/, '180');
    fill(/Abri \(ou vou abrir\)/, '02/01/2027');
    fireEvent.click(screen.getByRole('button', { name: 'Calcular' }));
    const href = decodeURIComponent((screen.getByRole('link', { name: /WhatsApp/ }) as HTMLAnchorElement).href);
    expect(href).toContain('75 dias');
    expect(href).not.toMatch(/180|R\$/);
  });

  it('"Não sei quanto ele come": pelo último saco preenche o consumo e calcula', () => {
    render(<RationPlanner />);
    fill('Tamanho do saco', '15');
    fireEvent.click(screen.getByRole('button', { name: /Não sei quanto ele come/ }));
    fireEvent.click(screen.getByRole('button', { name: /Sei quanto durou o último saco/ }));
    fill(/Tamanho do último saco/, '10');
    fill(/Quantos dias ele durou/, '40');
    fireEvent.click(screen.getByRole('button', { name: 'Calcular consumo' }));
    expect(screen.getByTestId('helper-value').textContent).toMatch(/250 g por dia/);
    fireEvent.click(screen.getByRole('button', { name: /Usar 250 g por dia/ }));
    expect((screen.getByLabelText('Consumo por dia') as HTMLInputElement).value).toBe('250');
    fill(/Abri \(ou vou abrir\)/, '02/01/2027');
    fireEvent.click(screen.getByRole('button', { name: 'Calcular' }));
    expect(screen.getByTestId('days').textContent).toMatch(/60 dias/);
  });

  it('"Não sei": pelo copo/medidor', () => {
    render(<RationPlanner />);
    fireEvent.click(screen.getByRole('button', { name: /Não sei quanto ele come/ }));
    fill(/Medidas por dia/, '2'); fill(/Peso de 1 medida/, '90');
    fireEvent.click(screen.getByRole('button', { name: 'Calcular consumo' }));
    expect(screen.getByTestId('helper-value').textContent).toMatch(/180 g por dia/);
  });

  it('erro na ajuda aparece sem fechar o painel', () => {
    render(<RationPlanner />);
    fireEvent.click(screen.getByRole('button', { name: /Não sei quanto ele come/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Calcular consumo' }));
    expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
  });

  it('mostra o convite de computador (QR) junto com o do celular, só depois do resultado', () => {
    render(<RationPlanner />);
    expect(screen.queryByTestId('qr')).toBeNull();
    fill('Tamanho do saco', '15'); fill('Consumo por dia', '200'); fill(/Abri \(ou vou abrir\)/, '02/01/2027');
    fireEvent.click(screen.getByRole('button', { name: 'Calcular' }));
    expect(screen.getByTestId('qr')).toBeTruthy();
  });
});
