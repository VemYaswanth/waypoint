# Waypoint

A private job portal for one person: find jobs, compare them with your own work history, prepare applications, follow hiring mail and keep visa notes. You approve everything that leaves it.

Open <http://127.0.0.1:3190>. The first password is in `secrets/owner-password`; change it under Connections.

## Run it

```sh
scripts/setup.sh               # once: makes the keys and .env, never overwrites them
docker compose up -d --build   # start, or apply a change
docker compose logs -f web worker delivery
docker compose down            # stop; the data stays in the waypoint_db volume
```

| Service | Does | Cannot |
|---|---|---|
| `web` | Pages and API, on 127.0.0.1:3190 only | reach the mail sign-in |
| `worker` | Searches, reads listings, asks Codex | read mail or approvals |
| `codex` | Official Codex CLI, signed in to your ChatGPT plan | reach the database |
| `delivery` | Gmail: reads labelled mail, sends approved emails | create or change an approval |
| `backup` | One copy a day in `backups/`, kept 21 days | write to the database |

## Connect the services

Waypoint works without any of these. Employer job boards are free and need no key.

**Gemini** finds jobs with Google Search. Grounded search needs a paid Google AI key.
Put the key in `secrets/gemini-key`, then run `docker compose restart worker`.

**Codex** writes the comparisons. Choose *Sign in to Codex* under Connections and enter the code it shows.

**Gmail**

1. In Google Cloud, enable the Gmail API and create an OAuth client of type *Web application*.
2. Add the redirect address `<PUBLIC_URL>/connections/gmail/callback`.
3. Put the client ID in `.env` as `GOOGLE_CLIENT_ID` and the secret in `secrets/google-client-secret`.
4. Run `docker compose up -d --force-recreate web delivery`, then connect under Connections.
5. Make a Gmail label named `Jobs` and put hiring mail in it. Only that label and conversations you link are read.

While the Google project is in *Testing*, Google ends the sign-in after 7 days. Waypoint then asks you to reconnect.

**vyaswanth.me ID** (optional; the password keeps working)

1. Add an app with client ID `waypoint` and redirect address `<PUBLIC_URL>/auth/callback`.
2. Put its secret in `secrets/oidc-client-secret` and your account ID in `.env` as `OIDC_SUBJECTS`.
3. Run `docker compose up -d --force-recreate web`.

**A private web address.** Point an https hostname at `http://127.0.0.1:3190`, set `PUBLIC_URL` in `.env` to that address and run `docker compose up -d`. Update the redirect addresses above to match.

## Rules the code keeps

- **Score:** skills 50, career path 25, work experience 25. Strong is 95 or more, Good is 80 or more. A part the listing does not state is left out and the rest is scaled to 100. Internships do not count as work. Sponsorship is never part of the score.
- **Facts:** drafts use only roles you selected and confirmed. A Codex statement without a matching role is removed.
- **Approvals:** an approval covers one version and one destination and is used once. Editing cancels it. If Gmail does not confirm an email, it is never sent again on its own.
- **Applications:** you submit them yourself. A job becomes Applied when you record that it went through. Legal questions stay empty for you.
- **Work status:** only what you set. It is not worked out from a name, a place or a résumé.

## Backups

```sh
docker compose exec backup sh /backup.sh once   # make one now
scripts/restore-test.sh                         # load the newest into a throwaway database and count records
```

Copies stay on this machine. `backups/` holds personal data and a sealed Gmail sign-in; its key is `secrets/mail-key`.

## Import from job-ops

`scripts/import-job-ops.sh <job-ops username> [--dry-run]` only reads job-ops. Running it again adds only new jobs. Roles arrive unconfirmed.

## Develop

```sh
npm ci
npm test            # rules and import
npm run test:db     # the whole portal against a throwaway Postgres, with a stand-in for Google
```

Plain Node 22 and browser modules, no build step. The only dependency is `pg`. After a change to the listing reader, `docker compose exec web node server/reread.mjs` applies it to stored jobs and keeps your edits.
