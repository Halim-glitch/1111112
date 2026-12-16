import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { fetchMyProfile } from '../lib/api';
import type { Profile } from '../lib/types';

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  loading: boolean;
  authError: string | null;
  clearAuthError: () => void;
  refreshProfile: () => Promise<Profile | null>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const loadProfileForSession = useCallback(async (activeSession: Session | null): Promise<Profile | null> => {
    if (!activeSession?.user) {
      setProfile(null);
      return null;
    }
    try {
      const prof = await fetchMyProfile(activeSession.user.id);
      if (!prof) {
        setAuthError('Account profile was not found. Contact your administrator.');
        await supabase.auth.signOut();
        setSession(null);
        setProfile(null);
        return null;
      }
      if (!prof.is_active) {
        setAuthError('Your account has been disabled. Contact your administrator.');
        await supabase.auth.signOut();
        setSession(null);
        setProfile(null);
        return null;
      }
      setAuthError(null);
      setProfile(prof);
      return prof;
    } catch (err) {
      setAuthError((err as Error).message || 'Failed to validate account profile.');
      setProfile(null);
      return null;
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        if (!mounted) return;
        setSession(data.session ?? null);
        await loadProfileForSession(data.session ?? null);
      } finally {
        if (mounted) setLoading(false);
      }
    })();

    const { data: sub } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession ?? null);
      if (nextSession?.user) {
        void loadProfileForSession(nextSession);
      } else {
        setProfile(null);
      }
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, [loadProfileForSession]);

  const refreshProfile = useCallback(async () => {
    return loadProfileForSession(session);
  }, [loadProfileForSession, session]);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    setSession(null);
    setProfile(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        session,
        user: session?.user ?? null,
        profile,
        loading,
        authError,
        clearAuthError: () => setAuthError(null),
        refreshProfile,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
