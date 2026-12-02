# Poopy

A small, private-by-default poop tracker built with Node.js, Express and PostgreSQL. Includes username/password accounts with confirmation and visibility toggles, optional log details, editable/deletable entries, date-range stats, leaderboards, accepted-friend tracker sharing and TXT/XLSX exports.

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

## What is included

- Username and password registration/login. Registration requires retyping the password; password fields have icon-only show/hide controls. Usernames: 3–20 letters, numbers or underscores. Passwords: 10–72 characters.
- Password hashing with bcrypt (12 rounds).
- Secure, HTTP-only, SameSite=Strict session cookies; `Secure` cookies in production.
- Session-backed CSRF token for state-changing requests.
- Helmet security headers, request size limits and rate limiting.
- Each poop is one log. Optional difficulty, duration, consistency and notes.
- Users can edit or delete only their own entries.
- Private date-range statistics and public leaderboard counts only.
- Friend requests by username. A request must be accepted before either person can view the other's recent tracker entries. Either person can remove the friendship to revoke access.
- TXT and real XLSX exports for the currently selected date range.
- Rolling 7-day, 1-month and 1-year leaderboards.

## Product notes / before public launch

- Leaderboards intentionally use rolling periods (last 7 days, 1 month, 1 year), not calendar week/month/year.
- Counts are based on submitted entries. There is no server-side daily cap because users may have multiple bowel movements in a day.
- The app stores timestamps as UTC and displays them in the browser's local timezone.
- Add email verification, password reset, account deletion/export, privacy policy and abuse monitoring before opening registration widely.
- Consider adding a configurable display name and leaderboard opt-out. Current leaderboard exposes usernames and counts only.
- Friend sharing reveals a friend's log timestamps, optional details and notes to accepted friends. Users should keep notes appropriate for sharing; add per-field sharing controls or a privacy toggle before a wider public launch.
- For medical privacy, avoid collecting identifying health details in notes. Keep notes short and optional.
- Set a strong unique `SESSION_SECRET`; never commit `.env`.


### Monthly summary exports
TXT and XLSX exports group poop counts by calendar year and month (for example, Year: 2026, January: X, February: Y), including zero-count months within the selected date range. The XLSX file has a Monthly summary sheet and a separate Detailed logs sheet. Month grouping and timestamps use UTC.
