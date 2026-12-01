# Portfolio site

The source of <https://aakashs-dev.github.io>: a single-page Angular site with an about section, a resume, the project roadmap and a contact form.

## Stack

- Angular 21 and TypeScript, with standalone components, signals and zoneless change detection.
- SCSS, with the design tokens in `src/styles/_tokens.scss`.
- Vitest with jsdom for the component tests, run through `ng test`.
- GitHub Actions builds and deploys every push to `main` to GitHub Pages (`.github/workflows/deploy.yml`). The tests run first, and a failing test stops the deploy.

## Layout

| Path | What it holds |
|---|---|
| `src/app/profile.ts` | Facts shown in more than one section (email, LinkedIn, CFA date) |
| `src/app/components/` | One folder per section; `projects/projects.data.ts` holds the roadmap cards and diagrams |
| `src/app/services/telemetry.service.ts` | The cookieless visit counter that sends events to the telemetry worker |
| `telemetry-worker/` | The Cloudflare Worker that receives those events; see its [README](telemetry-worker/README.md) |

## Commands

```bash
npm ci                         # install the locked dependencies
npm start                      # serve on http://localhost:4200
npm test -- --watch=false      # component tests, once
npm run test:worker            # telemetry worker tests
npm run build                  # production build into dist/portfolio/browser
```

Telemetry is off on `localhost`, so local runs send nothing.

## Contact form

The form posts to Formspree, which forwards each message by email. The form ID in `src/app/components/contact/contact.ts` is not a secret.
