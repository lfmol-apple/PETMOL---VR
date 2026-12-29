'use client';

import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { getToken, setToken, clearToken } from '@/lib/auth-token';
import { API_BASE_URL } from '@/lib/api';
import { fetchMe, invalidateMe } from '@/lib/fetchMe';

interface Tutor {
  id: number;
  email: string;
  name: string;
  phone?: string;
  email_verified?: boolean;
  location_source?: 'gps' | 'city' | 'ip' | null;
  created_at: string;
}

interface AuthContextType {
  tutor: Tutor | null;
  token: string | null; // Mantido para compatibilidade, mas não usado
  login: (email: string, password: string) => Promise<void>;
  register: (name: string, email: string, password: string, phone?: string, termsAccepted?: boolean, address?: { postal_code?: string; street?: string; number?: string; complement?: string; neighborhood?: string; city?: string; state?: string; country?: string }, prefs?: { whatsapp?: boolean; monthly_checkin_day?: number; monthly_checkin_hour?: number; monthly_checkin_minute?: number }) => Promise<void>;
  /** Login/cadastro num só passo via Google/Apple — o backend acha ou cria
   *  a conta pelo `sub` do provedor (ver POST /auth/google|apple). */
  loginWithSocial: (provider: 'google' | 'apple', idToken: string, name?: string) => Promise<void>;
  logout: () => void;
  isLoading: boolean;
  isOfflineMode: boolean;
  currentUser: string | null;
  isAuthenticated: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const API_URL = API_BASE_URL;

function clearSensitiveBrowserCaches() {
  if (typeof window === 'undefined') return;
  const keys = [
    'pet_health_profiles',
    'petmol_pending_changes',
    'petmol_sync_metadata',
    'petmol_pets',
    'petmol_cached_pets',
    'petmol_favorites',
  ];

  for (const key of keys) {
    try { localStorage.removeItem(key); } catch {}
    try { sessionStorage.removeItem(key); } catch {}
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [tutor, setTutor] = useState<Tutor | null>(null);
  const [token, _setTokenState] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isOfflineMode, setIsOfflineMode] = useState(false);

  // Decisão de 23/09/2026 (pedido do dono): eliminar de vez a etapa de
  // confirmar e-mail para acesso. Havia um gate aqui que, na 2ª sessão em
  // diante, redirecionava pra /auth/check-email se o e-mail seguisse sem
  // confirmar (histórico: 18/09 sem gate nenhum -> 19/09 gate com 1ª sessão
  // de cortesia -> 23/09 sem gate nenhum de novo). `email_verified` e o
  // fluxo de confirmação em si (`/auth/verify-email`, reenvio) continuam
  // existindo no backend/perfil pra quem quiser confirmar por conta
  // própria — só não bloqueia mais o uso do app.

  // Helper: sets both React state and module-level token store
  const setAuthToken = (t: string | null) => {
    _setTokenState(t);
  };

  useEffect(() => {
    const savedToken = getToken();
    if (savedToken) {
      setAuthToken(savedToken);
      // Garante que o cookie petmol_auth está setado para o middleware Next.js
      setToken(savedToken);
    }
    fetchTutorData();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchTutorData = async () => {
    const savedToken = getToken();
    // Sem token, não faz request desnecessário (evita 401)
    if (!savedToken) {
      setTutor(null);
      setAuthToken(null);
      setIsLoading(false);
      return;
    }

    try {
      const response = await fetchMe(API_URL, savedToken, 15000);

      if (response.ok) {
        const data = await response.json();
        setTutor(data);
        setAuthToken(savedToken);
        setIsOfflineMode(false);
      } else if (response.status === 401 || response.status === 403) {
        setTutor(null);
        setAuthToken(null);
        clearToken();
      } else {
        // 5xx/502 during deploy must not log the user out. Keep the token so
        // /home can retry loading pets and push deep links can still resolve.
        setAuthToken(savedToken);
        setToken(savedToken);
        setIsOfflineMode(true);
      }
    } catch (error) {
      console.error('Erro ao buscar dados do tutor:', error);
      setAuthToken(savedToken);
      setToken(savedToken);
      setIsOfflineMode(true);
    } finally {
      setIsLoading(false);
    }
  };

  const login = async (email: string, password: string): Promise<void> => {
    let response: Response;
    try {
      response = await fetch(`${API_URL}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (!msg || msg === 'Load failed' || msg === 'Failed to fetch' || msg.toLowerCase().includes('network')) {
        throw new Error('Sem conexão. Verifique sua internet e tente novamente.');
      }
      throw new Error(msg || 'Erro ao fazer login');
    }

    if (!response.ok) {
      const error = await response.json().catch(() => ({})) as { detail?: string };
      throw new Error(error.detail || 'Credenciais inválidas. Verifique e-mail e senha.');
    }

    const data = await response.json();

    if (data.access_token) {
      setAuthToken(data.access_token);
      setToken(data.access_token);
    }
    await fetchTutorData();
  };

  const loginWithSocial = async (provider: 'google' | 'apple', idToken: string, name?: string): Promise<void> => {
    let response: Response;
    try {
      response = await fetch(`${API_URL}/auth/${provider}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id_token: idToken, name }),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (!msg || msg === 'Load failed' || msg === 'Failed to fetch' || msg.toLowerCase().includes('network')) {
        throw new Error('Sem conexão. Verifique sua internet e tente novamente.');
      }
      throw new Error(msg || 'Erro ao entrar.');
    }

    if (!response.ok) {
      const error = await response.json().catch(() => ({})) as { detail?: string };
      throw new Error(error.detail || 'Não foi possível entrar com essa conta.');
    }

    const data = await response.json();
    if (data.access_token) {
      setAuthToken(data.access_token);
      setToken(data.access_token);
    }
    await fetchTutorData();
  };

  const register = async (
    name: string,
    email: string,
    password: string,
    phone?: string,
    termsAccepted: boolean = false,
    address?: {
      postal_code?: string; street?: string; number?: string;
      complement?: string; neighborhood?: string; city?: string;
      state?: string; country?: string;
    },
    prefs?: {
      whatsapp?: boolean;
      monthly_checkin_day?: number;
      monthly_checkin_hour?: number;
      monthly_checkin_minute?: number;
    }
  ) => {
    const response = await fetch(`${API_URL}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, password, phone, terms_accepted: termsAccepted, ...address, ...prefs })
    });

    if (!response.ok) {
      const error = await response.json();
      let msg = 'Erro ao registrar';
      if (typeof error.detail === 'string') {
        msg = error.detail;
      } else if (Array.isArray(error.detail) && error.detail.length > 0) {
        msg = error.detail.map((e: { msg?: string }) => e.msg || JSON.stringify(e)).join('\n');
      }
      throw new Error(msg);
    }

    // Fazer login automaticamente após registro
    invalidateMe();
    await login(email, password);

    // Persistir preferências (monthly_checkin_*, whatsapp) via PATCH /me
    // O endpoint de registro ignora esses campos pois não estão no UserCreate schema
    if (prefs && Object.keys(prefs).length > 0) {
      try {
        const { getToken } = await import('@/lib/auth-token');
        const token = getToken();
        if (token) {
          await fetch(`${API_URL}/auth/me`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify(prefs),
          });
          invalidateMe();
        }
      } catch { /* não bloqueia o registro */ }
    }
  };

  const logout = async () => {
    // Limpa tudo que é local PRIMEIRO — isto é o logout de verdade, e é
    // instantâneo. O POST /auth/logout só apaga o cookie de sessão no
    // servidor (não tem nada pra desfazer que dependa dele); por isso
    // dispara em segundo plano, nunca espera. Achado real (02/10/2026): o
    // "Sair" ficava preso esperando essa resposta — sem timeout, uma rede
    // lenta ou o backend fora do ar travava o botão sem motivo nenhum.
    invalidateMe();
    clearToken();
    clearSensitiveBrowserCaches();
    setAuthToken(null);
    setTutor(null);
    setIsOfflineMode(false);

    fetch(`${API_URL}/auth/logout`, {
      method: 'POST',
      signal: AbortSignal.timeout(5000),
    }).catch((error) => {
      console.error('Erro ao limpar sessão no servidor (best-effort, não bloqueia o logout):', error);
    });
  };

  const currentUser = tutor?.email || null;
  const isAuthenticated = !!tutor || !!token;

  // Tela de escolha da entrada ("Criar minha conta" / "Já tenho conta"): só deixa de aparecer num aparelho
  // quando alguém de fato entrou ou criou conta nele. Quem tocou em "Criar" e desistiu volta a vê-la.
  useEffect(() => {
    if (!isAuthenticated) return;
    try { window.localStorage.setItem('petmol_login_seen', '1'); } catch { /* noop */ }
  }, [isAuthenticated]);

  return (
    <AuthContext.Provider
      value={{
        tutor,
        token,
        login,
        register,
        loginWithSocial,
        logout,
        isLoading,
        isOfflineMode,
        currentUser,
        isAuthenticated,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
