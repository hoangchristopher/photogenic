# PhotoGENic — pre-planning app

CS160 Fall 2026 final project, Group 16. The sit-down half of PhotoGENic: pick inspiration photos, let the AI find the style they share, inspect it on each photo, confirm the themes you want, then shoot with a coach that suggests one camera move after every photo.

Live: https://photogenic.hoang.gg

## Run locally

```bash
npm install
cp .env.example .env.development.local   # then paste your OpenRouter key into it
npm run dev
```

`.env.development.local` is gitignored and only loaded by the dev server, so the key never reaches a production build. On the live site, each user pastes their own key under ⚙ Settings (stored only in their browser).

## Test and build

```bash
npm test
npm run build
```

## How it works

Every decision made while building the app is logged in `DECISIONS.md`.

| Step | Screen | AI call |
|---|---|---|
| 1 | About you (optional): gear + concept familiarity | — |
| 2 | Select inspo: photos are downscaled in the browser; EXIF settings read when present | — |
| 3 | Style summary | `analyze` per photo (image understanding), then `synthesize` (language + thumbnails) |
| 4 | Inspect | `annotate` per photo (image understanding), lazily |
| 5 | Confirm themes | — |
| 6 | Saved: your style, then Start shooting | — |
| 7 | Shoot (landscape): take or add a photo, get one move toward your style | `coach` per photo (image understanding) |

- Prompts: `src/ai/prompts.ts` (planning) and `src/shoot/prompt.ts` (coach)
- All OpenRouter traffic and cost logging: `src/lib/openrouter.ts`
- Shoot coach: `src/shoot/` and `src/screens/Shoot.tsx`, ported from the teammate's PhotoGENicImport web v2 (coach logic, Map/Easy diagrams, EXIF reader).
  It also checks that the frame is level ("Level the camera." with which way to turn), and measures each shot on the phone before coaching (`src/shoot/measure.ts`): highlights, shadows and brightness, focus at full size (`sharpness.ts`), whether the camera was level, from the straight upright edges in the shot (`tilt.ts`), and whether a frame edge cuts the person at a joint (`pose.ts`, MediaPipe Pose). A missed focus, a tilted frame or a crop at a joint is said first and marked on the photo; a good shot is shown with what passed marked instead. The measurements also go to the coach as evidence.
- Model failures and how the UI handles them: `FAILURE_LOG.md`

## Deploy

Pushing to `main` runs `.github/workflows/deploy.yml` (test → build → GitHub Pages). One-time setup:

1. DNS: CNAME record `photogenic` → `hoangchristopher.github.io`.
2. Repo Settings → Pages → Source: **GitHub Actions**; Custom domain: `photogenic.hoang.gg`.
3. After the certificate is issued: tick **Enforce HTTPS**.
