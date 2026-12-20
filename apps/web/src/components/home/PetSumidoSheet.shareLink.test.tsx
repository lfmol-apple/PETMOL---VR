/** O link compartilhado do Pet Sumido leva à página DAQUELE pet (onde há o convite do app). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('@/lib/auth-token', () => ({ getToken: () => 'tok' }));
vi.mock('@/lib/pwaPlatform', () => ({ isNativeApp: () => false }));
vi.mock('@/lib/osm', () => ({ reverseGeocode: vi.fn(), formatReverseGeocodeResult: vi.fn() }));

import { PetSumidoSheet } from './PetSumidoSheet';

let fetchMock: ReturnType<typeof vi.fn>;

function fakeCanvasContext() {
  const store: Record<string, unknown> = {};
  return new Proxy(store, {
    get(target, prop: string) {
      if (prop === 'measureText') return () => ({ width: 10 });
      if (prop === 'createLinearGradient') return () => ({ addColorStop: () => {} });
      if (prop in target) return target[prop];
      return () => {};
    },
    set(target, prop: string, value) {
      target[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  crossOrigin = '';
  naturalWidth = 100;
  naturalHeight = 100;
  set src(_v: string) {
    // jsdom não carrega imagem real — simula falha, que o componente já
    // trata (desenha um placeholder) sem travar o fluxo.
    queueMicrotask(() => this.onerror?.());
  }
}

beforeEach(() => {
  fetchMock = vi.fn(async () => ({ ok: true, status: 201, json: async () => ({ id: 'mp1', status: 'created' }) }) as Response);
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('Image', FakeImage as unknown as typeof Image);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fakeCanvasContext());
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,aa==');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function openCreateSheet() {
  render(
    <PetSumidoSheet
      pet={{ pet_id: 'p1', pet_name: 'Baby', species: 'dog' } as never}
      petPhotoUrl="https://cdn.exemplo/baby.jpg"
      initialContact="(31) 97152-7644"
      initialLocation="Rua das Flores, 10"
      onClose={vi.fn()}
    />,
  );
  return document.body; // a folha renderiza num portal
}

describe('Pet Sumido — link do compartilhamento', () => {
  it.each([
    [{ id: 'mp1', public_url: '/pet-perdido/baby-centro' }, 'https://www.petmol.com.br/pet-perdido/baby-centro'],
    [{ id: 'mp1' }, 'petmol.com.br/achei-um-pet'],
  ])('com resposta %o o WhatsApp leva a %s', async (resposta, link) => {
    fetchMock.mockImplementation(async () => ({ ok: true, status: 201, json: async () => resposta }) as Response);
    vi.stubGlobal('navigator', { ...navigator, userAgent: 'x', geolocation: { getCurrentPosition: (ok: PositionCallback) => ok({ coords: { latitude: -23, longitude: -46 } } as GeolocationPosition) } });
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    openCreateSheet();
    fireEvent.click(screen.getByText(/Gerar alerta e card/));
    const botao = await screen.findByRole('button', { name: /WhatsApp/ });
    await waitFor(() => {
      fireEvent.click(botao);
      expect(decodeURIComponent(String(open.mock.calls.at(-1)?.[0]))).toContain(`🔗 ${link}`);
    });
  });
});
