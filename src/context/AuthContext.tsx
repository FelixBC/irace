import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { User } from '../types';
import { API_BASE_URL, SESSION, AUTH_EXCHANGE, AUTH_REFRESH, AUTH_LOGOUT } from '../config/api';
import { assertOk, authFetch, parseJsonResponse } from '../lib/apiClient';
import {
  sessionResponseSchema,
  authExchangeResponseSchema,
  authRefreshResponseSchema,
} from '../schemas/apiResponses';
import { createLogger } from '../lib/logger';
import {
  clearAuthTokens,
  getAccessToken,
  getAccessExpiresAtMs,
  getRefreshToken,
  setAuthTokens,
} from '../lib/sessionStore';
import { useToast } from './ToastContext';

const log = createLogger('auth');

interface AuthContextType {
  user: User | null;
  isConnectedToStrava: boolean;
  disconnectStrava: () => Promise<void>;
  logout: () => Promise<void>;
  deleteAccount: () => Promise<void>;
  isLoading: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function readExchangeTokenFromUrl(): string | null {
  if (typeof window === 'undefined') return null;

  const hash = window.location.hash;
  if (hash && hash.length > 1) {
    const fragmentParams = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
    const fromHash = fragmentParams.get('exchange');
    if (fromHash) return fromHash;
  }
  /* Legacy fallback for older OAuth callbacks (pre-fragment migration). */
  const queryParams = new URLSearchParams(window.location.search);
  return queryParams.get('exchange');
}

function clearAuthArtifactsFromUrl(): void {
  if (typeof window === 'undefined') return;
  const { pathname, search } = window.location;
  const queryParams = new URLSearchParams(search);
  queryParams.delete('exchange');
  const cleanedSearch = queryParams.toString();
  const newUrl = pathname + (cleanedSearch ? `?${cleanedSearch}` : '');
  window.history.replaceState({}, document.title, newUrl);
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    /* Surface OAuth failures pushed back from the callback as ?oauth_error=… */
    if (typeof window !== 'undefined') {
      const errParam = new URLSearchParams(window.location.search).get('oauth_error');
      if (errParam) {
        showToast('error', t('auth.title'), t('auth.noOauthData'));
        const { pathname, search } = window.location;
        const cleaned = new URLSearchParams(search);
        cleaned.delete('oauth_error');
        const q = cleaned.toString();
        window.history.replaceState({}, document.title, pathname + (q ? `?${q}` : ''));
      }
    }

    const exchangeCode = readExchangeTokenFromUrl();

    if (exchangeCode) {
      const runExchange = async () => {
        try {
          const response = await fetch(AUTH_EXCHANGE, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ exchangeCode }),
          });

          if (!response.ok) {
            clearAuthTokens();
            setUser(null);
            log.error('exchange failed', response.status);
            return;
          }

          const data = await parseJsonResponse(response, authExchangeResponseSchema);
          setAuthTokens(data.accessToken, data.refreshToken, data.expiresIn);
          setUser(data.user);
          clearAuthArtifactsFromUrl();
        } catch (error) {
          log.error('exchange error', error);
          clearAuthTokens();
          setUser(null);
        } finally {
          setIsLoading(false);
        }
      };

      void runExchange();
      return;
    }

    const checkExistingSession = async (signal?: AbortSignal) => {
      const storedRefreshToken = getRefreshToken();
      if (!storedRefreshToken) {
        setUser(null);
        setIsLoading(false);
        return;
      }

      try {
        if (!getAccessToken() || Date.now() >= getAccessExpiresAtMs() - 5_000) {
          const refreshRes = await fetch(AUTH_REFRESH, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ refreshToken: storedRefreshToken }),
            signal,
          });

          if (!refreshRes.ok) {
            clearAuthTokens();
            setUser(null);
            showToast('error', t('auth.sessionExpired'), t('auth.sessionExpiredMessage'));
            return;
          }

          const refreshData = await parseJsonResponse(refreshRes, authRefreshResponseSchema);
          setAuthTokens(refreshData.accessToken, refreshData.refreshToken, refreshData.expiresIn);
        }

        const response = await authFetch(SESSION, {
          headers: { 'Content-Type': 'application/json' },
          signal,
        });

        if (!response.ok) {
          clearAuthTokens();
          setUser(null);
          showToast('error', t('auth.sessionExpired'), t('auth.sessionExpiredMessage'));
          return;
        }

        const userData = await parseJsonResponse(response, sessionResponseSchema);
        setUser(userData.user);
      } catch (error) {
        if ((error as { name?: string } | null)?.name !== 'AbortError') {
          log.error('existing session check failed', error);
          clearAuthTokens();
          setUser(null);
        }
      } finally {
        setIsLoading(false);
      }
    };

    const controller = new AbortController();
    void checkExistingSession(controller.signal);
    return () => {
      controller.abort();
    };
  }, [showToast, t]);

  const disconnectStrava = useCallback(async () => {
    if (!getAccessToken()) {
      setUser(null);
      return;
    }
    try {
      const res = await authFetch(`${API_BASE_URL}/strava/disconnect`, {
        method: 'POST',
      });
      await assertOk(res, 'Failed to disconnect Strava');
      const sessionRes = await authFetch(SESSION);
      if (sessionRes.ok) {
        const data = await parseJsonResponse(sessionRes, sessionResponseSchema);
        setUser(data.user);
      } else {
        setUser((prev) => (prev ? { ...prev, hasStravaLink: false } : null));
      }
    } catch (e) {
      log.error('disconnectStrava failed', e);
      throw e;
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      if (getAccessToken()) {
        await authFetch(AUTH_LOGOUT, { method: 'POST' }).catch(() => {});
      }
    } finally {
      clearAuthTokens();
      setUser(null);
      window.location.href = '/';
    }
  }, []);

  const deleteAccount = useCallback(async () => {
    if (!getAccessToken()) {
      throw new Error('Not signed in');
    }
    const res = await authFetch(`${API_BASE_URL}/user`, { method: 'DELETE' });
    await assertOk(res, 'Failed to delete account');
    clearAuthTokens();
    setUser(null);
    window.location.href = '/';
  }, []);

  const isConnectedToStrava = !!user?.hasStravaLink;

  const contextValue = useMemo(
    () => ({ user, isConnectedToStrava, disconnectStrava, logout, deleteAccount, isLoading }),
    [user, isConnectedToStrava, disconnectStrava, logout, deleteAccount, isLoading]
  );

  return <AuthContext.Provider value={contextValue}>{children}</AuthContext.Provider>;
};

const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export { useAuth };
