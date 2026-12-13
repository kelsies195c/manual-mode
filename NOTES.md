# Notes: judge fixes (live link + live building on the hosted app)

Decisions made without asking, with the reason for each.

## Limits

- **Defaults:**
  - 3 new apps per visitor (IP) in any hour, a sliding hour;
  - 60 new apps per UTC day for the whole server;
  - 10 other model calls (Change it, the chatbot) per visitor per hour;
  - 200 other model calls per UTC day;
  - PDFs up to 15 MB and 60 pages.

  Every number can be set by env (`MM_*`, see README → Host a demo).
- **Edits and chatbot answers are counted apart from builds.** They are model calls too, so they can't be unlimited.
  Counting them as builds would make "Change it" use up the three builds a judge has.
- **One retry is free.** The browser retries once when a reply can't be used. That retry doesn't count if it comes
  within 5 minutes of a counted build or call; a second retry does count.
- **On in production, off in development** (`MM_LIMITS` overrides). `scripts/eval.mts` and `scripts/prebuild.mts` call
  the route handler directly, many times; a limit would break them.
- **Counts are in memory.** It is the zero-cost option: no database, and no AWS. A restart or cold start resets
  them, and a host running several instances keeps one count per instance. The daily cap is therefore "per instance".
  With a demo's traffic that is one instance most of the time. README says so.
- **The visitor's address:**
  - CloudFront's `CloudFront-Viewer-Address` if the host forwards it;
  - else the first `X-Forwarded-For` hop;
  - else `X-Real-IP`.

  The first XFF hop can be faked by a client. The global daily cap still bounds the total either way.
- **The page limit is checked twice:**
  - in the browser, before anything is sent (it opens the PDF and counts pages);
  - on the server (`pages.length`).

  The MB limit can only be checked in the browser, because the server never sees the PDF, only its text. The server
  also refuses any request body over 8 MB, always.
- **The ready-made apps never count.** They make no model call. Every limit message offers them.

## Parent session: Amplify (needs AWS, not done here)

Set these environment variables on the Amplify app `d3cz7mk5luw3ev`, branch `main`. Names only; take the values from
the local `application/.env`:

- `OPENUI_LLM_API_KEY`
- `OPENUI_LLM_API_BASE`
- `OPENUI_LLM_MODEL`

Optional (the defaults above apply without them): `MM_BUILDS_PER_IP_HOUR`, `MM_BUILDS_PER_DAY`,
`MM_CALLS_PER_IP_HOUR`, `MM_CALLS_PER_DAY`, `MM_MAX_PDF_MB`, `MM_MAX_PAGES`.

On Amplify's Next.js SSR hosting, console env vars are there at build time but don't reach the server at run time on
their own. Write them for the runtime. The repo has no `amplify.yml`, so edit the build settings in the console. In
the build phase, add `env | grep -e '^OPENUI_LLM_' -e '^MM_' >> .env.production` before `npm run build`. `.env.production` is git-ignored and
stays on the build machine. Then redeploy `main` (it auto-builds on push).

Check after deploy: `GET /api/status` answers `{"live":true,"limits":{…},"left":{…}}`, and the home screen shows
"Live building is on: 60 of 60 builds left today, 3 of 3 for you this hour".
