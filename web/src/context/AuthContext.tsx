import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { fetchMyAccountStatus, fetchMyProfile } from '../lib/api';
import type { Profile } from '../lib/types';

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  loading: boolean;
  authError: string | null;
  clearAuthError: () => void;
  refreshProfile: (overrideSession?: Session | null) => Promise<Profile | null>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const inflightRef = useRef<{ userId: string; promise: Promise<Profile | null> } | null>(null);
  const profileRef = useRef<Profile | null>(null);
  const updateProfileState = useCallback((next: Profile | null) => {
    profileRef.current = next;
    setProfile(next);
  }, []);

  const loadProfileForSession = useCallback(async (activeSession: Session | null): Promise<Profile | null> => {
    if (!activeSession?.user) {
      inflightRef.current = null;
      updateProfileState(null);
      return null;
    }

    const uid = activeSession.user.id;
    if (inflightRef.current && inflightRef.current.userId === uid) {
      return inflightRef.current.promise;
    }

    const work = (async (): Promise<Profile | null> => {
      try {
        const accountStatus = await fetchMyAccountStatus().catch(() => null);
        if (accountStatus && accountStatus.found && (!accountStatus.is_active || accountStatus.blocked)) {
          const reason = accountStatus.blocked_reason?.trim();
          setAuthError(
            reason
              ? `Account blocked: ${reason}`
              : 'Your account has been blocked. Contact your administrator.',
          );
          await supabase.auth.signOut({ scope: 'local' });
          setSession(null);
          updateProfileState(null);
          return null;
        }

        const prof = await fetchMyProfile(uid);
        if (!prof) {
          const reason = accountStatus?.blocked_reason?.trim();
          setAuthError(
            reason
              ? `Account blocked: ${reason}`
              : 'Account profile was not found or access was disabled. Contact your administrator.',
          );
          await supabase.auth.signOut({ scope: 'local' });
          setSession(null);
          updateProfileState(null);
          return null;
        }
        if (!prof.is_active) {
          const reason = (prof.blocked_reason || accountStatus?.blocked_reason || '').trim();
          setAuthError(
            reason
              ? `Account blocked: ${reason}`
              : 'Your account has been disabled. Contact your administrator.',
          );
          await supabase.auth.signOut({ scope: 'local' });
          setSession(null);
          updateProfileState(null);
          return null;
        }
        setAuthError(null);
        setSession(activeSession);
        updateProfileState(prof);
        return prof;
      } catch (err) {
        setAuthError((err as Error).message || 'Failed to validate account profile.');
        updateProfileState(null);
        return null;
      } finally {
        if (inflightRef.current?.userId === uid) {
          inflightRef.current = null;
        }
      }
    })();

    inflightRef.current = { userId: uid, promise: work };
    return work;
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

    const { data: sub } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!mounted) return;
      if (event === 'SIGNED_OUT' || !nextSession?.user) {
        setSession(null);
        updateProfileState(null);
        setLoading(false);
        return;
      }
      setSession(nextSession);
      if (event === 'TOKEN_REFRESHED') {
        void loadProfileForSession(nextSession);
        return;
      }
      setLoading((prevLoading) => prevLoading || !profileRef.current || profileRef.current.id !== nextSession.user.id);
      void loadProfileForSession(nextSession).finally(() => {
        if (mounted) setLoading(false);
      });
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, [loadProfileForSession, updateProfileState]);

  const refreshProfile = useCallback(
    async (overrideSession?: Session | null) => {
      let activeSession = overrideSession;
      if (activeSession === undefined) {
        const { data } = await supabase.auth.getSession();
        activeSession = data.session ?? null;
      }
      setSession(activeSession ?? null);
      return loadProfileForSession(activeSession ?? null);
    },
    [loadProfileForSession],
  );

  const signOut = useCallback(async () => {
    inflightRef.current = null;
    await supabase.auth.signOut({ scope: 'local' });
    setSession(null);
    updateProfileState(null);
  }, [updateProfileState]);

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
