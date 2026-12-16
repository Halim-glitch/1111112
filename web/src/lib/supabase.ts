import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY environment variables.');
}

const SESSION_PREF_KEY = 'humera_pro_remember_session';

export function getRememberPreference(): boolean {
  try {
    return window.localStorage.getItem(SESSION_PREF_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function setRememberPreference(remember: boolean): void {
  try {
    window.localStorage.setItem(SESSION_PREF_KEY, remember ? 'true' : 'false');
    if (!remember) {
      // Clear localStorage auth keys when switching to session-only storage
      Object.keys(window.localStorage)
        .filter((k) => k.startsWith('sb-'))
        .forEach((k) => window.localStorage.removeItem(k));
    }
  } catch {
    // ignore storage errors
  }
}

const adaptiveStorage = {
  getItem: (key: string) => {
    try {
      return window.sessionStorage.getItem(key) ?? window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem: (key: string, value: string) => {
    try {
      if (getRememberPreference()) {
        window.localStorage.setItem(key, value);
        window.sessionStorage.removeItem(key);
      } else {
        window.sessionStorage.setItem(key, value);
        window.localStorage.removeItem(key);
      }
    } catch {
      // ignore storage errors
    }
  },
  removeItem: (key: string) => {
    try {
      window.localStorage.removeItem(key);
      window.sessionStorage.removeItem(key);
    } catch {
      // ignore
    }
  },
};

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    storage: adaptiveStorage,
  },
});
