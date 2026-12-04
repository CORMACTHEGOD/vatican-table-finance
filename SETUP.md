# The Vatican Table — Ministry of Finance

Stages 1–4: public pages, nickname/password authentication, pending citizen profiles, account approvals and one-time starting balances of 100 fictional Tables. No real money. Citizen transfers and recent transaction history are implemented in Stage 3. Stage 4 adds senior-official currency issuance/removal, freezing, role assignment and government action logs. Treasury, delegated permissions and reports are not implemented yet.

## Preview
Use GitHub Settings → Pages → Deploy from a branch → main → / (root). The public site works without a backend; registration and login require configuration.

## Connect the database
1. With school/parent approval, have an eligible account owner create a new dedicated project at https://supabase.com/dashboard. Use test accounts only. Do not use real student names, email addresses, school details or payment information.
2. In the SQL Editor, run the complete `supabase-stage1.sql` file once, then the complete `supabase-stage2.sql` file once. Do not rerun migrations that have already succeeded.
3. In Authentication settings enable email/password signup and disable Confirm email; the app uses synthetic identifiers under a reserved .example domain, not actual mailboxes. Disable other providers and anonymous sign-ins. Set minimum password length to at least 12. Review signup restrictions, rate limits and bot protection.
4. Set the project URL and **public publishable key** (or legacy anon key) in `config.js`. Never commit secret keys, service-role keys, database passwords or access tokens.
5. Register a test nickname and unique password on the site. Check that the profile says Pending. In the trusted SQL Editor, bootstrap the first Head of Finance by replacing YOUR_NICKNAME in this statement:

   ```sql
   update public.profiles
   set role='head_of_finance', status='approved'
   where username='YOUR_NICKNAME' and role='citizen' and status='pending';
   ```

   Verify exactly one intended row changed. The database trigger issues 100 Tables on first approval, including this bootstrap. Refresh the dashboard. Never expose bootstrap SQL as an admin button.
6. Register a separate test citizen in a different browser profile. Sign in as the official, approve the citizen, then refresh the citizen dashboard and verify T 100. Repeating an approval must not issue any more Tables. Check rejected accounts and confirm ordinary citizens cannot access pending applications, approve anyone, read other profiles or change balances or roles. The approvals screen is limited to approved Heads of Finance and Presidents until delegated permissions are implemented.

## Stage 3 upgrade and testing
Run the complete `supabase-stage3.sql` file once in SQL Editor after stages 1 and 2. Existing accounts and balances are retained. Refresh the website after the new GitHub Pages deployment.
- Use two approved fictional test accounts, each initially holding 100 Tables. Send 25 from one to the other. Expected balances: 75 and 125. Both histories should show the transfer.
- Verify that transfers above the sender's balance, zero/negative amounts, self-transfers, and transfers to unapproved accounts are rejected.
- Verify concurrent transfers cannot overspend and replaying a request ID does not debit twice.
- Verify ordinary users can only retrieve their own history; pending accounts cannot transfer. Frozen accounts can read history but cannot transfer.
- Transfers use whole Tables, with a maximum of 1 billion Tables per transfer. History displays the newest 100 records. Retry an unconfirmed transfer using the same nickname and amount in the same browser tab; the request ID is retained in session storage. Do not close the tab until the outcome is confirmed.
- The new SQL and browser flows require live testing; JavaScript syntax was checked.

## Stage 4 upgrade and testing
Run the complete `supabase-stage4.sql` once after Stage 3. Existing accounts, balances and transfers are retained. Refresh the website after GitHub Pages deploys.
- As an approved Head of Finance or President, use Finance administration → Citizen management. Search for a fictional test nickname and click Manage account.
- Issue 20 Tables and remove 5, checking balances and the citizen's history. Every change requires a reason and appears in the private government action log. Senior officials can adjust their own balances too, with the same audit trail.
- Freeze a test citizen and verify neither outgoing nor incoming transfers work. Unfreeze them and verify their starting 100 Tables is not granted again.
- The Head of Finance can assign President, Finance Official or Citizen to other approved accounts except another Head of Finance. Presidents may assign Finance Official or Citizen to non-senior accounts. Neither can alter their own role, nor freeze themselves or senior officials. Finance Officials do not yet have delegated administrative permissions.
- Ordinary citizens must be denied access to all administration RPCs, not merely hidden UI. Test rejection of insufficient balances and repeated request IDs. Action records cannot be modified through browser roles.
- Government account search shows at most 200 accounts; action log shows the most recent 100 actions. It records stage 4 management actions, not all system events yet. Reasons must not include personal details.
- On uncertain network responses, verify the audit log before retrying. Same-tab retries with the same request ID are deduplicated; if the resulting account status prevents the same action in the UI, the operator must reconcile the stored request rather than repeat it blindly.
- JavaScript syntax was checked; SQL and browser behavior need live tests.

## Security and limitations
Database row-level security restricts profiles and finance events to their owners. All profile mutations are blocked for ordinary authenticated clients. Approval RPCs validate the caller and target server-side. Initial grants and decisions are atomic, and a unique event index prevents duplicate starter grants. Ordinary users cannot edit balances; senior officials can issue or remove Tables only through the protected Stage 4 function. An official can view pending nicknames and application dates via a restricted RPC (first 200 applications).

The synthetic email approach requires email confirmation off, has no email-based password recovery, and has not yet been verified against a live Supabase project. Use test accounts only until secure recovery, access controls, anti-abuse protections, data retention/deletion policies and all remaining features are implemented and tested. The database owner is trusted; website users cannot edit the finance event records. The event table is an initial foundation, not a complete accounting ledger.

## Roadmap
1. Foundation and authentication code
2. Approvals and one-time 100 Tables grant
3. Transfers and transaction history
4. Permissions and administration
5. Treasury and budgets
6. Statistics, audit logs and security testing

New migrations must be applied manually and each new browser flow tested before inviting classmates.
