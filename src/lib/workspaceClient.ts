import {
  GoogleAuthProvider,
  reauthenticateWithPopup,
  signInWithPopup,
} from 'firebase/auth';
import { auth } from './firebase';

// Strictly curated user-level scopes approved in OAuth consent client (never chat.app.* or chat.import)
export const GOOGLE_WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/chat.spaces.readonly',
  'https://www.googleapis.com/auth/chat.messages.readonly',
  'https://www.googleapis.com/auth/chat.messages.create',
] as const;

// Strictly in-memory token storage (never persisted to localStorage or sessionStorage)
let workspaceAccessToken: string | null = null;
let workspaceAuthorizedAt: number | null = null;

export function hasWorkspaceAccessToken(): boolean {
  return Boolean(workspaceAccessToken);
}

export function getWorkspaceAuthorizedAt(): number | null {
  return workspaceAuthorizedAt;
}

export function clearWorkspaceAccessToken(): void {
  workspaceAccessToken = null;
  workspaceAuthorizedAt = null;
}

export async function connectGoogleWorkspace(): Promise<string> {
  const provider = new GoogleAuthProvider();
  for (const scope of GOOGLE_WORKSPACE_SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({
    prompt: 'consent',
    include_granted_scopes: 'true',
  });

  const currentUser = auth.currentUser;
  const result = currentUser
    ? await reauthenticateWithPopup(currentUser, provider)
    : await signInWithPopup(auth, provider);

  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken;
  if (!accessToken) {
    throw new Error(
      'Não foi possível obter o token de acesso do Google Workspace. Tenta novamente e aceita as permissões solicitadas.'
    );
  }
  workspaceAccessToken = accessToken;
  workspaceAuthorizedAt = Date.now();
  return accessToken;
}

async function callWorkspaceApi<T>(
  path: string,
  options: { method?: 'GET' | 'POST'; body?: Record<string, unknown> } = {}
): Promise<T> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sessão expirada. Inicia sessão novamente.');
  }
  if (!workspaceAccessToken) {
    throw new Error('Autorização Google Workspace necessária. Clica em "Autorizar Google Workspace".');
  }

  const firebaseToken = await user.getIdToken();
  const res = await fetch(path, {
    method: options.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${firebaseToken}`,
      'X-Workspace-Token': workspaceAccessToken,
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });

  const data = (await res.json().catch(() => ({}))) as T & {
    error?: string;
    code?: string;
    setupUrl?: string;
  };

  if (!res.ok) {
    if (res.status === 401) {
      clearWorkspaceAccessToken();
    }
    const err = new Error(data.error || `Erro na API Google Workspace (HTTP ${res.status}).`) as Error & {
      status?: number;
      code?: string;
      setupUrl?: string;
    };
    err.status = res.status;
    err.code = data.code;
    err.setupUrl = data.setupUrl;
    throw err;
  }

  return data;
}

export interface GmailSummaryItem {
  id: string;
  threadId: string;
  from: string;
  to: string;
  subject: string;
  date: string;
  snippet: string;
}

export interface ChatSpaceItem {
  name: string;
  displayName: string;
  spaceType: string;
}

export interface ChatSpaceMessageItem {
  name: string;
  senderName: string;
  text: string;
  createTime: string;
}

export async function fetchGmailMessages(query?: string): Promise<GmailSummaryItem[]> {
  const qs = query ? `?q=${encodeURIComponent(query)}` : '';
  const data = await callWorkspaceApi<{ messages: GmailSummaryItem[] }>(
    `/api/workspace/gmail/messages${qs}`
  );
  return data.messages ?? [];
}

export async function sendGmailMessage(payload: {
  to: string;
  subject: string;
  body: string;
}): Promise<{ id: string }> {
  return callWorkspaceApi<{ id: string }>('/api/workspace/gmail/send', {
    method: 'POST',
    body: payload,
  });
}

export async function fetchChatSpaces(): Promise<ChatSpaceItem[]> {
  const data = await callWorkspaceApi<{ spaces: ChatSpaceItem[] }>(
    '/api/workspace/chat/spaces'
  );
  return data.spaces ?? [];
}

export async function fetchChatMessages(spaceName: string): Promise<ChatSpaceMessageItem[]> {
  const data = await callWorkspaceApi<{ messages: ChatSpaceMessageItem[] }>(
    `/api/workspace/chat/messages?space=${encodeURIComponent(spaceName)}`
  );
  return data.messages ?? [];
}

export async function sendChatMessage(payload: {
  spaceName: string;
  text: string;
}): Promise<{ name: string }> {
  return callWorkspaceApi<{ name: string }>('/api/workspace/chat/send', {
    method: 'POST',
    body: payload,
  });
}
