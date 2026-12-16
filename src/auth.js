import crypto from 'node:crypto';
import express from 'express';
import { OAuth2Client } from 'google-auth-library';
import {
  decryptJson,
  encryptJson,
  generateSessionToken,
  hashSessionToken,
} from './crypto.js';

const SESSION_COOKIE = 'tracker_session';
const OAUTH_STATE_COOKIE = 'tracker_oauth_state';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function isSecureApp() {
  return (process.env.APP_URL || '').startsWith('https://');
}

function getOAuthConfig() {
  const clientId = process.env.GOOGLE_CLIENT_ID || '';
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET || '';
  const appUrl = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const redirectUri = `${appUrl}/auth/google/callback`;
  return { clientId, clientSecret, redirectUri };
}

function createOAuthClient() {
  const { clientId, clientSecret, redirectUri } = getOAuthConfig();
  if (!clientId || !clientSecret || clientId.startsWith('your-')) {
    return null;
  }
  return {
    client: new OAuth2Client(clientId, clientSecret, redirectUri),
    clientId,
  };
}

export function createAuthRouter({ pool, masterKey }) {
  const router = express.Router();

  router.get('/google', (req, res) => {
    const oauth = createOAuthClient();
    if (!oauth) {
      return res
        .status(503)
        .send('Google OAuth is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env.');
    }

    const state = crypto.randomBytes(24).toString('base64url');
    res.cookie(OAUTH_STATE_COOKIE, state, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isSecureApp(),
      maxAge: 10 * 60 * 1000,
      path: '/',
    });

    const url = oauth.client.generateAuthUrl({
      access_type: 'online',
      scope: ['openid', 'email'],
      state,
      prompt: 'select_account',
    });

    return res.redirect(url);
  });

  router.get('/google/callback', async (req, res, next) => {
    try {
      const oauth = createOAuthClient();
      if (!oauth) {
        return res.status(503).send('Google OAuth is not configured.');
      }

      const { code, state } = req.query;
      const expectedState = req.cookies?.[OAUTH_STATE_COOKIE];
      res.clearCookie(OAUTH_STATE_COOKIE, { path: '/' });

      if (!code || !state || !expectedState || state !== expectedState) {
        return res.status(400).redirect('/?auth_error=invalid_state');
      }

      const { tokens } = await oauth.client.getToken(String(code));
      if (!tokens.id_token) {
        return res.status(400).redirect('/?auth_error=missing_id_token');
      }

      const ticket = await oauth.client.verifyIdToken({
        idToken: tokens.id_token,
        audience: oauth.clientId,
      });
      const payload = ticket.getPayload();
      if (!payload?.sub) {
        return res.status(400).redirect('/?auth_error=invalid_token');
      }

      const googleSub = payload.sub;
      const email = payload.email || '';

      let userId;
      const existing = await pool.query('SELECT id FROM users WHERE google_sub = $1', [googleSub]);
      if (existing.rowCount > 0) {
        userId = existing.rows[0].id;
        if (email) {
          const emailCipher = encryptJson(masterKey, userId, { email });
          await pool.query(
            'UPDATE users SET email_enc = $1, email_iv = $2, email_tag = $3 WHERE id = $4',
            [emailCipher.enc, emailCipher.iv, emailCipher.tag, userId]
          );
        }
      } else {
        userId = crypto.randomUUID();
        const emailCipher = email ? encryptJson(masterKey, userId, { email }) : null;
        await pool.query(
          `INSERT INTO users (id, google_sub, email_enc, email_iv, email_tag)
           VALUES ($1, $2, $3, $4, $5)`,
          [
            userId,
            googleSub,
            emailCipher?.enc || null,
            emailCipher?.iv || null,
            emailCipher?.tag || null,
          ]
        );
      }

      await pool.query(
        'DELETE FROM sessions WHERE user_id = $1 AND expires_at <= now()',
        [userId]
      );

      const sessionToken = generateSessionToken();
      const tokenHash = hashSessionToken(sessionToken);
      const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

      await pool.query(
        'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)',
        [tokenHash, userId, expiresAt]
      );

      res.cookie(SESSION_COOKIE, sessionToken, {
        httpOnly: true,
        sameSite: 'lax',
        secure: isSecureApp(),
        maxAge: SESSION_TTL_MS,
        path: '/',
      });

      return res.redirect('/');
    } catch (err) {
      return next(err);
    }
  });

  router.post('/logout', async (req, res, next) => {
    try {
      const token = req.cookies?.[SESSION_COOKIE];
      if (token) {
        await pool.query('DELETE FROM sessions WHERE token_hash = $1', [hashSessionToken(token)]);
      }
      res.clearCookie(SESSION_COOKIE, { path: '/' });
      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

export function createSessionMiddleware({ pool, masterKey }) {
  async function loadUser(req) {
    const token = req.cookies?.[SESSION_COOKIE];
    if (!token) return null;

    const result = await pool.query(
      `SELECT u.id, u.email_enc, u.email_iv, u.email_tag
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > now()`,
      [hashSessionToken(token)]
    );

    if (result.rowCount === 0) return null;
    const row = result.rows[0];
    let email = '';
    if (row.email_enc && row.email_iv && row.email_tag) {
      const parsed = decryptJson(masterKey, row.id, row.email_enc, row.email_iv, row.email_tag);
      email = parsed.email || '';
    }
    return { id: row.id, email };
  }

  return {
    async attachUser(req, _res, next) {
      try {
        req.user = await loadUser(req);
        return next();
      } catch (err) {
        return next(err);
      }
    },

    requireAuth(req, res, next) {
      if (!req.user) {
        return res.status(401).json({ error: 'Authentication required.' });
      }
      return next();
    },
  };
}
