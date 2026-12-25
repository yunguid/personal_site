# Repository Instructions

- The best code is the code you don't write. The second best is the code that's obviously correct.
- The best change is the change you didn't make.
- Do not add low impact tests.

## Verification

- Run `./scripts/check.sh` before committing. It runs fully offline even without `node_modules/` installed, covering `check-sdlc.sh --strict .`, syntax checks, JSON/CSS/shader/asset reference checks, and `./scripts/verify.sh` (API contracts and styled headless Chrome smoke checks).
- Note: `node_modules/` is still tracked in git `HEAD` (`6,562` files) even though `.gitignore` ignores it; never commit accidental `node_modules/` deletions unless explicitly requested.

## Deployment Safety

- Do not deploy this repository to Vercel unless the target account, team, and project are explicitly confirmed.
- Allowed personal Vercel scope for this repo: the `yunguid` account shown in Vercel as `Ekul's projects` / `ekuls-projects`.
- Vercel API team id observed for that personal scope: `team_I1JJp4YfhZ3GwPk3JBcT7S4q`.
- Linked personal project: `personal-site` / `prj_IJns9I4dMOJAnNrmK002tshYypRO`.
- `.vercel/project.json` currently references an undocumented team and project ID (`team_T0jbOZn2SkfEsSDj44ILJ57y` / `prj_xXAi2HHlnspps5WNwgnXw2stakw8`). Reconcile that file with Luke before deploying.
- Never deploy this repository under the Quikirr Vercel team (`team_Ig3rMXpDnRKV6j04dmwSVyPH`) or any work/company account.
- If Vercel project/account identity is uncertain, stop and ask before pushing deployment commands or API deploy actions.
