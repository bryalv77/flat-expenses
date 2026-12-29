# App Store submission

Pre-submission state for Cuota on the Apple App Store, audited against the
[app-store-compliance](https://github.com/mjmirza/app-store-compliance) rule pack v2.5.6 on 2026-12-01.

This file is the checklist and the copy for App Store Connect. The machine-readable manual checks live in
[`.app-review-readiness.json`](../.app-review-readiness.json).

## What changed in this pass

| Finding | Fix |
| --- | --- |
| `APPLE-5.1.1-MISSING-PRIVACY-POLICY` | Added a **Legal** section in Settings with the privacy policy and support contact (`app/(app)/settings/index.tsx`, `src/lib/legal.ts`). |
| Privacy policy did not match runtime | Disclosed Sentry error monitoring in `landing/privacy.html` (ES/EN) and removed the "no third-party tracking" overclaim. |
| Sentry sent PII and session replays | `sendDefaultPii: false`, no user email/name/house id, and session replay disabled (`src/lib/sentry.ts`). Diagnostics are now **not linked to you**. The API Worker had `sendDefaultPii: true`, which also sent IP addresses and headers; it is now `false` and deployed (`worker/src/index.ts`). |
| `RN-PRIVACY-MANIFEST-MISSING` | Declared `ios.privacyManifests` in `app.json`. Expo's prebuild writes `PrivacyInfo.xcprivacy` into the EAS build, so it no longer depends on the gitignored `ios/` folder. |
| `APPLE-2.1-STAGING-BACKEND` | The local migration script in `worker/package.json` hardcoded a `127.0.0.1` Postgres URL; it now reads `.dev.vars.local`. No staging URL exists in the app source. |
| `WEB-GDPR-COMPLIANCE` | False positive from a stale, gitignored `.e2e-dist/` web bundle. Removed. |
| `RN-OTA-UNDECLARED` | Expo Updates is disclosed in the review notes below (Apple 3.3.2, 2.5.2). |
| `APPLE-ACCOUNT-DELETION-WEAK` | False positive: `landing/privacy.html` explains account deletion and shows the contact email, which the heuristic reads as a mailto-only flow. Deletion is real and in-app (Profile → Settings → Delete account), backed by `worker/src/account.ts`. |
| `BOTH-PLACEHOLDER` | False positive: `example.com` is a fixture in `worker/src/routes.test.ts`, not shipped content. |
| `WEB-LOCAL-STORAGE` | False positive: `landing/index.html` stores only the landing language preference. |
| `BOTH-UNSAFE-DEEPLINK` | Accepted risk: the `costospiso://` scheme is needed for dev and invite links. Add Universal Links (`ios.associatedDomains` + `apple-app-site-association` on `cuota.devalv.com`) if invite-link hijacking matters. |

## Listing values

| Field | Value |
| --- | --- |
| Name | Cuota |
| Subtitle (≤30) | Gastos del piso, sin dramas |
| Primary language | Spanish (Spain) |
| Category | Finance (secondary: Utilities) |
| Bundle ID | `com.devalv.costospiso` |
| SKU | `cuota-ios` (or any stable internal id) |
| Privacy policy URL | `https://cuota.devalv.com/privacy` |
| Support URL | `https://cuota.devalv.com` |
| Marketing URL | `https://cuota.devalv.com` |
| Copyright | 2026 Devalv |
| Price | Free, no in-app purchases |

The privacy URL is live: `https://cuota.devalv.com/privacy.html` redirects to `/privacy` and returns 200.

## Copy-paste review notes

Paste this into **App Review Information → Notes**. Replace the demo credentials once the account exists.

```
Cuota splits household costs between roommates. It works in two modes:

1. Local mode (default, no account): a fresh install opens straight into a usable app. A reviewer can
   create a flat, add bills and record payments without signing in. Everything stays on the device.

2. Cloud mode (accounts): Profile → "Log in / Create account". Demo account:
   email: <DEMO_EMAIL>
   password: <DEMO_PASSWORD>
   It is an admin of a flat with bills, categories and a recorded payment. The invite flow is at
   Piso → Invitar.

Account deletion: Profile → Settings → Eliminar cuenta. Deletion is real and immediate: the account,
avatar and identity documents are deleted; house history is anonymised to "Cuenta eliminada". The last
admin of a flat must delete or hand over the flat first, and the app says so.

Identity documents (optional): Profile → Documentos de identidad. Only the owner and the flat's admins
can see them. They are stored in a private EU bucket behind short-lived signed URLs.

Updates: the app ships JavaScript fixes through Expo Updates (EAS Update). Updates never change the
app's purpose or add features that were not reviewed; native changes require a new store build.

No in-app purchases and no subscriptions. The app is free.

Error diagnostics: Sentry (EU servers) receives crash/performance data with no account email, name or
IP address, and no session recording.
```

## App Privacy (nutrition labels)

Use this mapping in App Store Connect → App Privacy. It matches the manifest in `app.json` and the
runtime configuration after this pass.

**Data used to track you:** none.

**Data linked to you** (all purpose: App Functionality):

| Category | Type | Why |
| --- | --- | --- |
| Contact Info | Name, Email Address | Account and profile |
| Financial Info | Other Financial Info | Bill and payment amounts you enter |
| Sensitive Info | Identity documents (optional) | DNI/passport upload, visible only to you and flat admins |
| User Content | Photos or Videos, Other User Content | Bill photos/PDFs, notes, flat and member data |
| Identifiers | User ID | Account and authorisation |

**Data not linked to you** (purpose: App Functionality):

| Category | Type | Why |
| --- | --- | --- |
| Usage Data | Product Interaction | Sentry breadcrumbs used to reproduce errors |
| Diagnostics | Crash Data, Performance Data, Other Diagnostic Data | Sentry error monitoring |

Do not mark anything as used for tracking or advertising. `NSPrivacyTracking` is `false` and
`sendDefaultPii` is `false`.

## Age rating

Answer the 2026 questionnaire honestly. Cuota has no objectionable content, no public feed, no chat and
no ads, so **4+** is the expected result (comparable to Splitwise). The only user content is private
household data shared through an invite code. If the questionnaire treats that as unmoderated
user-generated content, choose **13+** rather than leaving it unrated. Never leave the rating as
"Unrated".

## Screenshots

`supportsTablet` is `true`, so both device families are required:

- iPhone 6.9" (or the current large size), at least one with the Dynamic Island.
- iPad 13".
- Show the app in use: home summary, expenses, reports, house. Not the splash, not the login screen.
- Capture from the build you submit, in every language you ship (at minimum Spanish and English).

The marketing screenshots in `landing/img/` can be a starting point, but App Store Connect needs the
exact sizes and no device frames.

## Export compliance

`ITSAppUsesNonExemptEncryption` is `false` in `app.json`. The app uses only standard HTTPS/TLS and the
OS keychain, which are exempt. Answer "No" to the export-compliance question.

## EU and UK legal layer

- **DSA trader status**: declare Devalv as a trader in App Store Connect → Business → Trader status. An
  undeclared app is removed from the EU storefront.
- **European Accessibility Act**: the app already has accessibility labels and Dynamic Type. Test
  VoiceOver, Reduce Motion and large text before shipping to the EU; publish the accessibility
  information in the terms or an equivalent document.
- **EU AI Act**: no AI features, so the Article 50 transparency duties do not apply.
- **Age assurance**: Cuota is not directed at children and has no public social feed, so the US state
  App Store Accountability Acts and the UK/Australia age-assurance regimes do not add a gate. Keep the
  4+/13+ rating accurate.

## Build and submit

Version 1.3.11, build 2612291647, was archived locally, uploaded to TestFlight and submitted to App Review on 2026-12-29. Previous uploads: 1.3.10 (2612160223) and 1.3.6 (2612011855).

EAS (the `ios/` folder is generated by prebuild, so the privacy manifest comes from `app.json`):

```bash
pnpm install
pnpm dlx eas-cli build -p ios --profile production
pnpm dlx eas-cli submit -p ios --profile production
```

Local build + TestFlight upload:

```bash
ASC_KEY_ID=... ASC_ISSUER_ID=... APPLE_TEAM_ID=... pnpm release:ios
```

Before the first upload after this change, run `pnpm exec expo prebuild --clean -p ios` locally and confirm
`ios/Cuota/PrivacyInfo.xcprivacy` contains the collected data types. EAS does this automatically.

## Store listing automation (2026-12-01)

Everything the listing needs lives in `fastlane/` and is pushed with:

```bash
fastlane deliver --api_key_path fastlane/api_key.json   # api_key.json and the demo password are gitignored
```

- `fastlane/metadata/`: name, subtitle, description, keywords, promo text, URLs, release notes (es-ES, en-US), categories,
  copyright and App Review information (contact, demo account, notes).
- `fastlane/screenshots/`: iPhone 6.9" and iPad 13" screenshots in both languages.
- Set through the App Store Connect API: version 1.3.11 with build 2612291647, age rating (all "none", 4+), content rights
  (no third-party content), price Free, availability in all 175 territories.
- App Privacy: published in the web UI with the mapping above.
- Demo account: `appreview@devalv.com` on production, seeded with a flat, 3 roommates, 13 months of bills and payments.

## Still open (only a person can verify)

1. Delete a throwaway account on a real device and confirm it is gone.

## Scan notes

Run the guard again with:

```bash
bash ~/.config/opencode/hooks/app-store-compliance-guard.sh "/Users/bryanalvarado/Documents/Devalv/costos-piso"
```

The `.claude/worktrees/` folders are scanned as separate apps and add noise; they are not part of this
submission. The remaining HIGH items are the reviewed false positives listed above.
