import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { PermissionsNudgeCard } from './PermissionsNudgeCard';
import { usePushOneTimeAsk } from '@/features/interactions/usePushOneTimeAsk';

const requestPermission = vi.fn(async () => true);
const subscribeToPush = vi.fn(async () => {});
let permission: 'default' | 'granted' | 'denied' = 'default';

vi.mock('@/features/interactions/useNotificationPermissionController', () => ({
  useNotificationPermissionController: () => ({ permission, requestPermission, subscribeToPush }),
}));
vi.mock('@/features/interactions/requestCorePermissions', () => ({ requestLocationAndPersist: vi.fn(async () => {}) }));

beforeEach(() => { window.localStorage.clear(); permission = 'default'; requestPermission.mockClear(); });
afterEach(cleanup);

describe('PermissionsNudgeCard — um pedido só', () => {
  it('aparece para quem tem pet e ainda não decidiu, com texto em largura total e os dois botões', () => {
    render(<PermissionsNudgeCard hasPet />);
    expect(screen.getByText('Ativar avisos do Petmol')).toBeTruthy();
    expect(screen.getByText('Agora não')).toBeTruthy();
    expect(screen.getByText('Ativar avisos')).toBeTruthy();
  });

  it('não aparece sem pet, nem se a permissão já foi decidida', () => {
    const { unmount } = render(<PermissionsNudgeCard hasPet={false} />);
    expect(screen.queryByTestId('permissions-nudge')).toBeNull();
    unmount();
    permission = 'granted';
    render(<PermissionsNudgeCard hasPet />);
    expect(screen.queryByTestId('permissions-nudge')).toBeNull();
  });

  it('não aparece se a pessoa já respondeu a um pedido de notificação em outra tela', () => {
    window.localStorage.setItem('petmol_push_ask_any_seen_v1', '1');
    render(<PermissionsNudgeCard hasPet />);
    expect(screen.queryByTestId('permissions-nudge')).toBeNull();
  });

  it('"Agora não" some o cartão e silencia os pedidos das telas (vacina, ração…)', async () => {
    render(<PermissionsNudgeCard hasPet />);
    fireEvent.click(screen.getByText('Agora não'));
    expect(screen.queryByTestId('permissions-nudge')).toBeNull();
    expect(window.localStorage.getItem('petmol_push_ask_any_seen_v1')).toBe('1');
    const { result } = renderHook(() => usePushOneTimeAsk('petmol_vaccine_push_ask_v1', true));
    expect(result.current.open).toBe(false);
  });

  it('"Ativar avisos" pede a permissão e também silencia os pedidos das telas', async () => {
    render(<PermissionsNudgeCard hasPet />);
    fireEvent.click(screen.getByText('Ativar avisos'));
    await waitFor(() => expect(requestPermission).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(window.localStorage.getItem('petmol_push_ask_any_seen_v1')).toBe('1'));
  });
});
