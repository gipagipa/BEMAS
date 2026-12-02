import { NextFunction, Request, Response } from 'express';
import jwt, { SignOptions } from 'jsonwebtoken';
import { config } from '../config/env';
import type { BemasDataStore } from '../db/store';
import { User, UserRole } from '../types';

export interface AuthTokenPayload {
  sub: string;
  email: string;
  role: UserRole;
  name: string;
  tv?: number;
}

export interface AuthenticatedRequest extends Request {
  authUser?: User;
}

export type AuthMiddleware = (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) => Promise<void> | void;

export interface AuthMiddlewares {
  authenticateJWT: AuthMiddleware;
  optionalAuthJWT: AuthMiddleware;
}

export function signAuthToken(user: User): string {
  const payload: AuthTokenPayload = {
    sub: user.id,
    email: user.email,
    role: user.role,
    name: user.name,
    tv: user.tokenVersion ?? 0
  };
  const options: SignOptions = {
    algorithm: 'HS256',
    expiresIn: config.jwtExpiresIn as SignOptions['expiresIn']
  };
  return jwt.sign(payload, config.jwtSecret, options);
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  return token.length > 0 ? token : null;
}

function decodeUserFromRequest(req: Request): User | null {
  const token = extractBearerToken(req);
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, config.jwtSecret, {
      algorithms: ['HS256']
    }) as AuthTokenPayload;
    if (!decoded || !decoded.sub || !decoded.email || !decoded.role) {
      return null;
    }
    return {
      id: decoded.sub,
      email: decoded.email,
      role: decoded.role,
      name: decoded.name || decoded.email.split('@')[0],
      tokenVersion: typeof decoded.tv === 'number' ? decoded.tv : 0,
      createdAt: ''
    };
  } catch {
    return null;
  }
}

export function createAuthMiddlewares(store?: BemasDataStore): AuthMiddlewares {
  const resolveVerifiedUser = async (req: Request): Promise<User | null> => {
    const decodedUser = decodeUserFromRequest(req);
    if (!decodedUser) return null;
    if (!store) return decodedUser;

    const storedUser = await store.findUserById(decodedUser.id);
    if (!storedUser) return null;
    const tokenTv = decodedUser.tokenVersion ?? 0;
    const currentTv = storedUser.tokenVersion ?? 0;
    if (tokenTv !== currentTv) {
      return null;
    }
    return storedUser;
  };

  const authenticateJWT: AuthMiddleware = async (req, res, next) => {
    try {
      const user = await resolveVerifiedUser(req);
      if (!user) {
        res.status(401).json({
          success: false,
          error: 'Sesi login tidak valid atau telah berakhir. Silakan masuk kembali.'
        });
        return;
      }
      req.authUser = user;
      next();
    } catch (err) {
      next(err);
    }
  };

  const optionalAuthJWT: AuthMiddleware = async (req, _res, next) => {
    try {
      const user = await resolveVerifiedUser(req);
      if (user) {
        req.authUser = user;
      }
      next();
    } catch (err) {
      next(err);
    }
  };

  return { authenticateJWT, optionalAuthJWT };
}

const defaultAuthMiddlewares = createAuthMiddlewares();
export const authenticateJWT = defaultAuthMiddlewares.authenticateJWT;
export const optionalAuthJWT = defaultAuthMiddlewares.optionalAuthJWT;

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({
        success: false,
        error: 'Silakan login terlebih dahulu.'
      });
      return;
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      res.status(403).json({
        success: false,
        error: 'Akses ditolak: Anda tidak memiliki izin untuk fitur ini.'
      });
      return;
    }
    next();
  };
}
