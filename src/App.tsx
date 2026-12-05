import React, { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { Loader2 } from 'lucide-react';
import { AuthPage, EmailVerificationGate } from './components/AuthPage';
import { ChatWorkspace } from './components/ChatWorkspace';
import { LucLogo } from './components/LucLogo';
import { OfflineIndicator } from './components/OfflineIndicator';
import {
  auth,
  pauseFirestoreNetwork,
  resumeFirestoreNetwork,
  testFirestoreConnection,
  warmAuthToken,
} from './lib/firebase';
import {
  cleanupAllFirestoreListeners,
  ensureUserProfile,
  isFirestoreQuotaError,
  markFirestoreQuotaExceeded,
  subscribeUserProfile,
} from './lib/firestoreService';
import type { UserProfile } from './types/luc';

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [emailVerified, setEmailVerified] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const previousUidRef = useRef<string | null>(null);

  useEffect(() => {
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      void testFirestoreConnection();
    }

    const unsub = onAuthStateChanged(auth, (currentUser) => {
      const nextUid = currentUser?.uid ?? null;
      if (previousUidRef.current && previousUidRef.current !== nextUid) {
        cleanupAllFirestoreListeners(true);
      }
      previousUidRef.current = nextUid;
      setUser(currentUser);
      setEmailVerified(Boolean(currentUser?.emailVerified));
      setAuthReady(true);
      if (!currentUser) {
        setProfile(null);
      }
    });

    return () => unsub();
  }, []);

  useEffect(() => {
    if (!user || !emailVerified) return;

    let active = true;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      void pauseFirestoreNetwork('offline');
    } else {
      void warmAuthToken(user).then((tokenOk) => {
        if (!active) return;
        if (tokenOk) {
          void resumeFirestoreNetwork(false, 'offline');
          void ensureUserProfile(user).catch((err) => {
            if (!active) return;
            if (isFirestoreQuotaError(err)) {
              markFirestoreQuotaExceeded(err);
            }
          });
        }
      });
    }

    const unsubProfile = subscribeUserProfile(
      user.uid,
      (data) => {
        if (active) setProfile(data);
      },
      (err) => {
        if (!active) return;
        if (isFirestoreQuotaError(err)) {
          markFirestoreQuotaExceeded(err);
        }
      }
    );

    return () => {
      active = false;
      unsubProfile();
    };
  }, [user, emailVerified]);

  const handleRecheckVerification = async () => {
    if (!auth.currentUser) return;
    await auth.currentUser.reload();
    if (auth.currentUser.emailVerified) {
      await auth.currentUser.getIdToken(true);
    }
    setEmailVerified(Boolean(auth.currentUser.emailVerified));
  };

  if (!authReady) {
    return (
      <div className="min-h-dvh w-full bg-white dark:bg-[#060914] text-slate-900 dark:text-slate-100 flex flex-col items-center justify-center gap-4 px-4">
        <LucLogo size={52} />
        <div className="flex items-center gap-2.5 text-sm text-slate-600 dark:text-slate-300">
          <Loader2 className="w-4 h-4 animate-spin text-indigo-600 dark:text-teal-400" />
          <span>A iniciar LUC AI...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <AuthPage />
        <OfflineIndicator />
      </>
    );
  }

  if (!emailVerified) {
    return (
      <>
        <EmailVerificationGate user={user} onVerified={handleRecheckVerification} />
        <OfflineIndicator />
      </>
    );
  }

  return (
    <>
      <ChatWorkspace key={user.uid} user={user} profile={profile} />
      <OfflineIndicator />
    </>
  );
}
