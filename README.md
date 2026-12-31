# VITALIS — Secure foundation (M1 draft)
Private health intelligence web application. This public-safe source contains no personal measurements, OAuth credentials or account identifiers.
## Run
Node 24: `npm ci`, `npm test`, `npm run dev`, `npm run build`.
Without configuration, the live interface is locked. An explicitly labelled synthetic preview is available. The preview is not physiological validation.
## Security gate
- Create a dedicated Supabase Free project only in an approved organisation and region. Never reuse another product's backend.
- Disable public signup; manually provision sole owner and MFA. Add the owner UUID to `app_owner` server-side after schema review. The foundation schema is deployed on the dedicated project. Sole-owner provisioning and disabled signup were verified. Live signed-token MFA and logout/recovery remain acceptance gates.
- Configure only the project URL and **publishable** key in the frontend. Never use a secret or service-role key. Session tokens are held in memory; no localStorage health cache; re-login upon refresh/close.
- MFA and RLS must deny anonymous users, other accounts and AAL1. Test those with actual database roles and signed sessions; static tests are not proof.
- No Google sync, health ingestion, cloud AI, or retention deletion is implemented/enabled at this stage.
- PWA shell caches only built static assets, not API responses. Test installability on target devices; iOS/Android not verified.
- GitHub Pages serves a compiled shell from the dedicated deployment branch. The real-data system stays locked until the remaining security gates pass.
## Scope
Original dark/light layout, responsive navigation, explicit demo, modifiable insight widgets, date controls and settings. Future modules have empty states rather than simulated functionality. The login flow requires a signed MFA session, a verified TOTP factor and a matching server-managed owner row; an actual owner must complete the live MFA and logout tests.

## GitHub Pages preview
The separate `gh-pages` branch contains the compiled public-safe static preview. Configure Settings → Pages → Deploy from a branch → `gh-pages` → /(root). The connected build uses only the public project URL and publishable key. The user may sign in and complete TOTP enrollment, but all real health ingestion remains disabled. For repeat deployment, set the two VITE_ variables from Supabase project settings when building; do not expose service-role keys. Do not put secrets or health records in Git, regardless of branch.

## Google Health probe (M1, v0.1.2)
In Settings, an authenticated owner can run authorization and token renewal verification. See `docs/security-gate.md`. Server-side code in `supabase/functions/vitalis-google-health` uses the official OAuth client library; only a verified owner session may initiate it. It stores encrypted refresh credentials server-side, **not measurements**. Do not commit any OAuth client secrets, refresh tokens, encryption keys or health records. Google consent and long-term renewal are still outstanding; do not enable ingestion.

## Integration verification (M1, v0.1.3)
Settings → Google Health → Integration verification offers bounded storage sizing and synthetic encrypted archive upload/restore. The new webhook receiver is pending a private secret and real Google subscriber registration. Nothing stores health measurements. See `docs/security-gate.md`.

## Scheduled diagnostics (M1, v0.1.5)
Sleep and steps reconciliation has passed a live autonomous diagnostic. The temporary paced capacity verification is independent of production ingestion, and its private progress is visible in Settings. It stores only counts, byte sizes and completion flags. The sizing queue stops automatically after completion or repeated failures. No production health records are stored.
