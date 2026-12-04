# The Vatican Table — Ministry of Finance

Stage 1: responsive public pages, registration/login, pending citizen profiles and a role-verified dashboard. No real money. No account approvals UI, ledger, balances, transfers or treasury yet.

## Preview
Use GitHub Settings → Pages → Deploy from a branch → main → / (root). The public website can be previewed without a backend; account actions are disabled by the application until configuration is supplied.

## Connect authentication (test accounts only)
1. Use a dedicated Supabase project with the school/parent's approval and an eligible account owner. Do not enter real student names, email addresses, school details or payment information.
2. In SQL Editor run `supabase-stage1.sql` once, on an empty project before registration.
3. In Authentication settings enable email/password sign-up and disable Confirm email; email addresses here are synthetic identifiers on a reserved .example domain, not actual mailboxes. Disable other providers and anonymous sign-ins. Set minimum password length to at least 12 and review rate limits and bot protection before any public rollout.
4. Set project URL and the public publishable key (or legacy anon key) in `config.js`. Never commit a service-role key, secret key, database password or access token.
5. Register a test nickname and unique password. Verify it is pending. To bootstrap the first Head of Finance, run the commented SQL in the migration with the registered nickname. Do not share account passwords.
6. Verify a second test citizen cannot read another profile, change their role/status, or see government controls. Test sign out and sign in. No live testing has been done yet.

The synthetic email approach requires confirmation off and has no email-based password recovery. Do not invite classmates until secure recovery, anti-abuse protections and the remaining authorization/ledger features have been implemented and tested. Avoid real-world payments entirely. The frontend is public, while profiles are private via RLS; the browser is never a trusted authority.

## Roadmap
1. Foundation and auth
2. Approvals and one-time 100 Tables grant
3. Transfers and transaction history
4. Permissions and administration
5. Treasury and budgets
6. Statistics, audit logs and security testing
