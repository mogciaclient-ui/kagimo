milqa. dedicated OIDC integration (2026-12-08)

Default: MILQA_OIDC_ENABLED is unset/0. Signal client, redirect, signing keys,
roles, allowlist, contracts and operator path retain their existing behavior.
Invalid optional milqa configuration disables that client, not Signal.

Configuration (server only):
MILQA_OIDC_ENABLED=0
MILQA_CLIENT_ID=milqa
MILQA_REDIRECT_URI=<exact HTTPS milqa origin>/api/auth/callback
Production URL is not yet selected. Do not register a placeholder/wildcard.
Development accepts http://localhost:3000/api/auth/callback with NODE_ENV=development.

Preparation:
1. Review schema 008-milqa-identity.sql against a staging copy. It adds only
   three dedicated proof tables; no Signal rows are migrated or backfilled.
2. node --env-file-if-exists=.env.local --import tsx scripts/migrate-milqa-identity.ts
   is dry run. Add --apply only for the intended database after staging validation.
   This does NOT invoke migrate-production.ts or rotate runtime credentials.
   Use the existing private owner connection for DDL; grant runtime DML only on
   the three new tables if existing default privileges do not already cover them.
   Do not grant browser/anon roles access to these authentication tables.
3. Set the exact callback for the selected environment and run
   node --env-file-if-exists=.env.local --import tsx scripts/register-milqa-oidc.ts
   (dry run). --apply adds the milqa product/catalog definition transactionally.
   It refuses to overwrite an existing different registration. It creates no
   company, membership, staff, invitation, API credentials or implicit roles.
4. Use verified administrator operations to grant the intended users explicit
   product_roles(product='milqa') and an active milqa subscription per company.
   Registration alone grants nobody access. Do not copy Signal roles or owner.
5. Deploy the reviewed code with milqa disabled; regression-check Signal, then
   enable MILQA_OIDC_ENABLED=1 on staging with its exact registered callback.
   Use a separate milqa-staging client/configuration on a separate staging issuer.
6. Configure the matching milqa app client, cookie encryption key and origin.
   Only after a real-device PC and QR passkey flow and negative tests succeed,
   enable the selected production callback and application login. Current work
   has NOT run these steps against a production DB or provider configuration.

Identity contract:
- authorization_code with S256; scopes openid profile email milqa. No refresh
  tokens for milqa. Signal refresh-token behavior is preserved.
- Dedicated milqa claim is requested in ID token and userinfo. It contains
  version=1, client_id, organizations[{id,name,role}], and assurance.
- assurance.acr = urn:kagimo:acr:webauthn-uv
  assurance.amr = [webauthn,user_verification]
  assurance.auth_time is the actual verified ceremony time (epoch seconds).
- This records cryptographic key possession + required WebAuthn user
  verification. It does not assert hardware-only keys, a specific PIN/biometric,
  a NIST assurance level, or a Supabase aal2 session.
- Registration, session-cookie reuse, and Signal owner never create proof.
  Direct authentication is bound to the provider-owned interaction UID. QR
  approval preserves the phone ceremony time on PC redemption, not a new time.
- Company access requires active user, membership, company and milqa subscription
  within Tokyo calendar dates. Global operator access does not apply. Direct PC
  proofs exclude mobile-only companies; verified QR proofs may include them.
- Each userinfo read rechecks proof (<10 minutes), session and credential
  revocation, current subscriptions/memberships/roles. No stale role snapshot.
- oidc_store, these proof tables and the existing identity DB are authentication
  metadata only. milqa business files/tables remain in its own project.

Validation:
- Existing tests plus new embedded-Postgres tests cover additive registration,
  default-off/invalid configuration, two companies, roles, membership/company/
  contract suspension, key/session revocation, proof expiry and interaction binding.
- Local HTTP test uses the real oidc-provider, code exchange, RSA signature,
  userinfo and replay protection. Signal keeps its owner company claim and refresh
  token while milqa gets its independent viewer/approver role. Revoking the
  milqa session leaves the Signal test token usable.
- The HTTP fixture inserts test-only ceremony proof in a memory DB; it is NOT
  evidence of a real-device WebAuthn passkey ceremony or a production login.
- npm test: the pre-existing production-DB integration test remains skipped
  without its external environment; all other tests must pass. Run typecheck/build.

Rollout/rollback:
Disable only MILQA_OIDC_ENABLED and the app MILQA_KAGIMO_ENABLED to stop milqa
login. Do not change SIGNAL_*, OIDC_JWKS, OIDC_COOKIE_KEYS, or Signal records.
For a rollback keep the additive proof tables; dropping them is unnecessary.
Use staging acceptance for Signal login/refresh, milqa-only employee, direct PC,
QR, mobile-only company, wrong callback/client, revoked key, suspended user/
company/contract, membership removed and role downgraded before production.

Remaining outside this provider change:
The milqa app validates the signed contract and displays current company roles.
Business-data authorization/RLS is still separate: its current auth.users FK and
Supabase auth.uid()/aal2 policies require a dedicated verified identity mapping.
Do not use the kagimo claim to bypass RLS, create Supabase aal2 tokens, or merge
browser demo data into a real company automatically.
