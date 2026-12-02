# Poopy

A small, private-by-default poop tracker built with Node.js, Express and PostgreSQL. Includes username/password accounts, optional log details, editable/deletable entries, date-range stats and weekly/monthly/yearly leaderboards.

## Run locally

1. Install Node.js 20+ and PostgreSQL.
2. Create a database named `poopy`.
3. Copy `.env.example` to `.env` and update `DATABASE_URL` and `SESSION_SECRET`.
4. Run:

   ```bash
   npm install
   npm start
   ```

5. Visit `http://localhost:3000`.

Tables are created automatically at startup.

## Deploy to Render

1. Push this folder to a GitHub repository.
2. In Render, choose **New → Blueprint** and connect the repository.
3. Render reads `render.yaml`, provisions the web service and PostgreSQL database, and generates `SESSION_SECRET`.
4. Wait for the deploy to finish, then open the generated `onrender.com` URL.

The included Blueprint uses paid Render plans. Change the plan fields in `render.yaml` to a currently available plan if needed. A persistent PostgreSQL database is required; do not use SQLite or the web service filesystem for user records.

## What is included

- Username and password registration/login. Usernames: 3–20 letters, numbers or underscores. Passwords: 10–72 characters.
- Password hashing with bcrypt (12 rounds).
- Secure, HTTP-only, SameSite=Strict session cookies; `Secure` cookies in production.
- Session-backed CSRF token for state-changing requests.
- Helmet security headers, request size limits and rate limiting.
- Each poop is one log. Optional difficulty, duration, consistency and notes.
- Users can edit or delete only their own entries.
- Private date-range statistics and public leaderboard counts only.
- Rolling 7-day, 1-month and 1-year leaderboards.

## Product notes / before public launch

- Leaderboards intentionally use rolling periods (last 7 days, 1 month, 1 year), not calendar week/month/year.
- Counts are based on submitted entries. There is no server-side daily cap because users may have multiple bowel movements in a day.
- The app stores timestamps as UTC and displays them in the browser's local timezone.
- Add email verification, password reset, account deletion/export, privacy policy and abuse monitoring before opening registration widely.
- Consider adding a configurable display name and leaderboard opt-out. Current leaderboard exposes usernames and counts only.
- For medical privacy, avoid collecting identifying health details in notes. Keep notes short and optional.
- Set a strong unique `SESSION_SECRET`; never commit `.env`.
