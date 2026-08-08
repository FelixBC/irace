import { getApiBaseUrl } from './urls';

export const API_CONFIG = {
  get BASE_URL() {
    return getApiBaseUrl();
  },

  get ENDPOINTS() {
    return {
      USER: `${this.BASE_URL}/user`,
      SESSION: `${this.BASE_URL}/auth/session`,
      AUTH_EXCHANGE: `${this.BASE_URL}/auth/exchange`,
      AUTH_REFRESH: `${this.BASE_URL}/auth/refresh`,
      AUTH_LOGOUT: `${this.BASE_URL}/auth/logout`,
      CHALLENGES: `${this.BASE_URL}/challenges`,
      USER_CHALLENGES: (userId: string) => `${this.BASE_URL}/challenges/user/${userId}`,
      USER_STATS: (userId: string) => `${this.BASE_URL}/users/${userId}/stats`,
    };
  },
};

export const {
  USER,
  SESSION,
  AUTH_EXCHANGE,
  AUTH_REFRESH,
  AUTH_LOGOUT,
  CHALLENGES,
  USER_CHALLENGES,
  USER_STATS,
} = API_CONFIG.ENDPOINTS;

export const API_BASE_URL = API_CONFIG.BASE_URL;
