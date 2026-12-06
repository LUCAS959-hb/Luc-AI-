import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getStorage } from 'firebase-admin/storage';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };

if (!getApps().length) {
  initializeApp({
    projectId: firebaseConfig.projectId,
    storageBucket: firebaseConfig.storageBucket,
  });
}

export const adminApp = getApps()[0];
export const adminAuth = getAuth(adminApp);
export const adminStorage = getStorage(adminApp);
export const configuredStorageBucket = firebaseConfig.storageBucket;
export const configuredProjectId = firebaseConfig.projectId;
