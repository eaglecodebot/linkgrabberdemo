LINK GRABBER WEB v6.8.0 / COMBINED EXTENSION v1.13.0
8 December 2026 (IST)

PRIVATE WORKFLOW v1.9.0 MERGE
New buttons: Trial | Grab Links | Cancel (Career) | Cancel (Sales).
The previous Cancel & Refund workflow is now Cancel (Career). Sales uses the
supplied seven-action flow: open Sales Navigator Core, Cancel subscription,
two Continue screens, Confirm cancel, open refund URL 2, then Submit once.
Both cancel workflows share the existing admin step2StartUrl / step2SecondUrl
fields. No new URL setup is needed. Sales uses the same smooth-scroll readiness
behavior as Trial and stops after Submit; Career retains its support-link action.

PAYMENT PERMISSION FIX
The fixed https://payment.www.linkedin.com host is now declared in the extension
manifest and preserved in personal downloads. Each ZIP also declares the owner's
saved checkout origin, admin workflow/alternate URLs, capture page and panel.
When this declared access is granted, clicking Trial does not call the runtime
permission request API, including its first run after installation. Grab Links
and both cancel buttons likewise skip requests for already granted access.
Chrome controls installation/update approvals and any access the user withholds.
A new website not in an installed ZIP may need consent. The extension does not
silently grant missing access or disable browser safeguards. No broad required
all-websites permission was added.

SAVED DETAILS AND CAPTURE RETAINED
Each login's encrypted Trial profile, including private company sandbox test
cards and automatically reused demo security codes, continues working. Non-demo
codes remain per run. Saved profiles, links, exports, permanent capture scripts,
dynamic services, colors and user isolation remain. Console scripts do not need
regeneration unless the panel already reports a revoked/outdated connection.

APPLY THIS UPDATE
1. Replace all project files in GitHub and redeploy Railway. Hard refresh panel.
2. Save/check each user's trusted checkout website before downloading their ZIP.
3. Stop active workflows. Download each user's personal extension v1.13.0.
4. Replace files in the SAME installed folder, press Reload on chrome://extensions
   or edge://extensions, and refresh open workflow pages. Start a fresh run.
5. Existing update notices announce this release once per account. No env or
   database migration: keep MongoDB and SCRIPT_ENCRYPTION_KEY unchanged.

VERIFICATION
146 automated checks pass: 77 API/repository/panel/popup/controller tests and
69 upstream workflow/checkpoint/card-input tests. Browser end-to-end and native
installation/permission dialogs could not be exercised: the Chromium executable
is unavailable here. No production trial/payment/cancellation/refund was run.
See TEST_RESULTS.txt and MERGE_v1_9_0.txt for exact scope.

HISTORICAL RELEASE NOTES BELOW (older workflows/settings may differ)
=================================================================

LINK GRABBER WEB v6.7.1 / COMBINED EXTENSION v1.12.0
3 December 2026 (IST)

COMPANY SANDBOX CARDS
Demo mode now accepts private company sandbox card numbers without a fixed
public-provider allowlist. Save your sandbox card and test security code in
Your Trial billing details. The encrypted saved code fills automatically on
each fresh Trial run. No need to share your company card numbers with anyone.
Basic card-format, expiry and 3/4-digit test-code validation remain in place.
The app does not verify sandbox status; use demo mode for non-chargeable test
cards only. Non-demo profiles continue entering the code for each run.

APPLY THIS PATCH
Replace all project files and redeploy Railway. Hard refresh the web panel.
No new environment variables, database migration or script regeneration.
Keep MongoDB and SCRIPT_ENCRYPTION_KEY unchanged. Extension v1.12.0 runtime is
unchanged: users already on v1.12.0 need NO extension download for this patch.
Users on older extensions still download/reload their personalized v1.12.0 once.
Saved profiles are retained. Edit/save your company sandbox profile normally.

PER-USER TRIAL DETAILS
The supplied workflow v1.8.5 and Trial | Grab Links | Cancel & Refund remain
included. Each user saves their own first name, last name, country, postal code,
card and expiry. Their extension fetches the latest saved profile each fresh
Trial start. Changes do not require another script or extension download.
Admin history selection never selects another user's billing profile.
See BILLING_SETUP.txt for details and the private extension connection boundary.

VERIFICATION
139 automated checks pass: 72 API/repository/panel/popup/controller and 67
workflow/checkpoint/card-input tests. Browser end-to-end testing remains
unavailable because the installed Chromium binary is missing. No live checkout
or payment result is claimed. See TEST_RESULTS.txt.

HISTORICAL RELEASE NOTES BELOW (older workflows/settings may differ)
=================================================================

LINK GRABBER WEB v6.6.1 / COMBINED EXTENSION v1.11.1
11 November 2026 (IST)

PRIVATE WORKFLOW v1.7.7 MERGE
The Career Redeem button uses its stable data attribute inside the form, with
plan classes and the captured form/role/text selector as fallbacks. Minor offer
wording and generated Ember ID changes do not affect its primary match.
Redeem/Individual controls can be found on the main page while the older survey
iframe remains present. A scoped probe chooses the correct page/frame; disabled,
busy, covered or ambiguous controls still wait for one ready target.

Grab Links, private user connections, admin-managed workflow URLs/alternates,
dynamic service configuration and notification colors remain included.
Console capture scripts and service catalogs do not need regeneration for this
workflow-only update. The existing release notice announces the new extension.

APPLY THE UPDATE
1. Replace the GitHub project files and redeploy Railway. Hard refresh the panel.
2. Stop any active workflow. Download your own updated extension from the panel.
3. Replace the files in the SAME installed extension folder, then press Reload
   on chrome://extensions (or the browser's extensions page).
4. Refresh already-open website tabs. The extension should show v1.11.1.
5. Start a fresh workflow. Older workflow revision snapshots stop on upgrade.

No new env variables, database migration or active-script regeneration required.
Keep the current MongoDB database and SCRIPT_ENCRYPTION_KEY.

Earlier extension notes follow:

DYNAMIC CAPTURE SERVICES - v1.11.0
31 October 2026 (IST)
Grab Links fetches the current admin-managed service catalog on every capture.
The admin can add/remove/restore services without another extension download.
Dynamic rules check domain, exact path and required URL parameter names. The
server validates matches again before saving. Existing workflow actions, Trial
alternates, admin workflow URLs and capture notification colors are unchanged.

PRIVATE WORKFLOW RUNNER v1.11.1 - PERSONAL LINK GRABBER
30 October 2026 (IST)

Buttons: Trial | Grab Links | Cancel & Refund.
Workflow core merged from supplied v1.7.6. Checkout readiness/error handling and
all captured Trial and Cancel & Refund actions are preserved.

INSTALLATION / UPDATE
Download your own ZIP from the web panel. Keep it private: it contains your
capture connection. Extract to a permanent folder, enable Developer mode in
chrome://extensions and Load unpacked. To update, replace files in the same
installed folder and press Reload. Refresh old site tabs before the next run.
Local timing/pincode preferences remain available. See CAPTURE_SETUP.txt in
your personalized download. Console script capture remains a separate option.

ADMIN-MANAGED URLS
Only the web-panel admin configures Trial primary/alternate pages and the two
Cancel & Refund URLs. Installed personalized extensions refresh them on every
fresh workflow start. Local values cannot override current admin settings.
The alternate-list setup is hidden in personalized extension Settings. Other
preferences, such as timing/pincode, remain local. Reset Settings does not reset
the web admin configuration. Active runs keep their initial settings snapshot.

TRIAL
An open primary/explicit alternate starting page in the current window is
reused without a reload, preferring the selected matching tab. Otherwise only
the primary opens in the current tab. HTTP and in-page redirects can reach a
listed alternate. The first captured control must be uniquely ready before an
action. Origin/path/query match exactly, allowing a single trailing slash; a
configured fragment must also match. Child paths and changed queries are not
accepted automatically. Alternate URLs are not visited sequentially.

CANCEL & REFUND
Starts at its own URL 1; opens URL 2 after Confirm cancel. Trial alternates never
apply to this workflow. Both workflows can start fresh directly after Stop.
A run retains checkpoints across page navigation, pause and worker recreation.
Only a recognized ready control is acted on. A submitted final payment click is
not repeated automatically. Persistent checkout errors stop the workflow.

GRAB LINKS
Uses the current admin capture page/services, independently of workflow URLs.
It reuses a matching page or opens the capture page, decodes selected reward
links and saves them to the connected account. Success is shown only after the
database confirms the save. Green = success, amber = warning, red = error,
blue = information. Page toasts dismiss automatically; popup keeps latest status.
Revoked/reset/disabled account connections fail; explicitly regenerate your
script in the panel then download the new personal extension to reconnect.
