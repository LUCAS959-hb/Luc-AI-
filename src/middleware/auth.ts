import type { NextFunction, Request, Response } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Sessão não autenticada. Inicia sessão novamente.' });
    return;
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    res.status(401).json({ error: 'Token de autenticação em falta.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    if (decoded.email_verified !== true) {
      res.status(403).json({
        error: 'Verifica o teu endereço de email antes de acederes aos dados da conta.',
      });
      return;
    }
    req.user = decoded;
    next();
  } catch (err) {
    console.error('[Auth Middleware] Failed to verify Firebase ID token:', err);
    res.status(401).json({ error: 'Sessão expirada ou inválida. Inicia sessão novamente.' });
  }
};
