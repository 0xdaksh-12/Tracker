# Daily Tasks

Minimal, distraction-free daily deadline tracker with pure JavaScript (Node 22 + Vanilla JS), PostgreSQL, Google Login, and server-side AES-256-GCM encryption.

## Local Setup (Docker Compose)

1. Create `.env` from `.env.example`:
   ```bash
   cp .env.example .env
   ```

2. Generate a 32-byte `ENCRYPTION_KEY`:
   ```bash
   openssl rand -hex 32
   ```
   Paste the output into `ENCRYPTION_KEY=` in `.env`.

3. Configure Google OAuth 2.0 in Google Cloud Console:
   - Create an OAuth 2.0 Web Client ID
   - Authorised JavaScript origin: `http://localhost:3000`
   - Authorised redirect URI: `http://localhost:3000/auth/google/callback`
   - Put `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env`

4. Start PostgreSQL + Node 22 app:
   ```bash
   docker compose up --build -d
   ```
   Open [http://localhost:3000](http://localhost:3000).

## Running Unit Tests

```bash
docker compose exec app npm test
```
