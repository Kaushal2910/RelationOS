# Store submission pack

Everything the two consoles demand that lives outside the code: Data Safety,
privacy labels, age rating, reviewer access and screenshots. Keep this file in
sync with the app — a stale answer here is a rejection or, worse, a rollout
block later.

Legal sources of truth: [`docs/legal/privacy-policy.html`](legal/privacy-policy.html),
[`terms-of-service.html`](legal/terms-of-service.html),
[`community-guidelines.html`](legal/community-guidelines.html),
[`delete-account.html`](legal/delete-account.html). The app opens them from
Profile → Legal (URLs in `lib/legal.ts`).

## 0. Before either form: publish the legal pages

Both stores fetch the URLs in the listing. They must resolve publicly, without a
login, over HTTPS:

| Document             | URL that must work                                  |
| -------------------- | --------------------------------------------------- |
| Privacy Policy       | `https://relationos.app/legal/privacy-policy`       |
| Terms of Service     | `https://relationos.app/legal/terms-of-service`     |
| Community Guidelines | `https://relationos.app/legal/community-guidelines` |
| Delete account       | `https://relationos.app/legal/delete-account`       |

`docs/legal/*.html` are static and self-contained (no build step, no external
assets), so any static host can serve the directory as-is. Check each URL in a
private window before filing; play the same four taps in the app and confirm the
in-app browser opens the matching page.

---

## 1. Google Play — Data Safety

Console path: _App content → Data safety_. Answer from the table, nothing else.
"Collected" means it reaches a server; "shared" means a third party sees it.

| Data type                                                      | Collected | Shared        | Purpose                             | Optional?     | Ephemeral?               | Deletion          |
| -------------------------------------------------------------- | --------- | ------------- | ----------------------------------- | ------------- | ------------------------ | ----------------- |
| Email address                                                  | Yes       | No            | Account management, sign-in         | No (required) | No                       | In-app + web page |
| Name (display name)                                            | Yes       | Yes — partner | App functionality                   | No            | No                       | In-app + web page |
| Other info (city, birth date)                                  | Yes       | Yes — partner | App functionality, age gate         | No            | No                       | In-app + web page |
| Photos and videos                                              | Yes       | Yes — partner | App functionality                   | Yes           | No                       | In-app + web page |
| Other user-generated content (notes, plans, memories, ratings) | Yes       | Yes — partner | App functionality                   | Yes           | No                       | In-app + web page |
| App interactions (reports, blocks)                             | Yes       | No            | Moderation, fraud prevention        | Yes           | No                       | Up to 12 months   |
| Device or other IDs (push token)                               | Yes       | No            | Notifications                       | Yes           | No                       | In-app + web page |
| Approximate location                                           | Yes       | No            | App functionality (distances)       | Yes           | Yes — resolved in memory | n/a               |
| Precise location                                               | **No**    | —             | Only a foreground fix, never stored | Yes           | Yes                      | n/a               |

Then, at the bottom of the form:

- **Encrypted in transit** — Yes (TLS everywhere).
- **Deletion request** — Yes: `https://relationos.app/legal/delete-account`.
- **Data Safety → "Data collected is required vs optional"** — only account,
  name, city, birth date are required.
- **No advertising or analytics SDK** is declared, because none ships. If one is
  added later, this table changes the same day.

### Content rating (Play)

_App content → Content rating._ Category: **Reference, News or Education** →
sub-category that fits a places/planning app. Then:

| Question                      | Answer                                                 |
| ----------------------------- | ------------------------------------------------------ |
| Violence, scary content       | No                                                     |
| Sexuality / nudity            | No (user photos only)                                  |
| Profanity                     | No                                                     |
| Controlled substances         | No                                                     |
| Gambling / simulated gambling | No                                                     |
| User-generated content        | **Yes**                                                |
| Users can interact online     | **Yes**                                                |
| Shares location               | No (no background, no map hand-off of _your_ position) |
| Digital purchases             | No (currently free)                                    |
| Ads                           | No                                                     |

Because UGC is declared, Play requires exactly what PR 3.2 ships: a way to report
content, a way to block a user, and published guidelines. Answer the follow-ups
with: "Reporting from every place and memory, blocking from the partner card,
reviewed within 24 hours, guidelines at the URL above."

---

## 2. Apple — App Privacy and age rating

App Store Connect → _App Privacy_.

**Data linked to you** (all of it — there is no anonymous tier):

| Category     | Detail                                  | Purposes                   | Tracking? |
| ------------ | --------------------------------------- | -------------------------- | --------- |
| Contact info | Email address                           | App functionality, account | No        |
| User content | Photos, notes, plans, memories, ratings | App functionality          | No        |
| Identifiers  | User ID, device push token              | App functionality          | No        |
| Usage data   | Reports and blocks                      | App functionality          | No        |
| Diagnostics  | None collected by an SDK                | —                          | —         |

- **Data not linked to you** — none.
- **Tracking** — No. `NSUserTrackingUsageDescription` is therefore absent on
  purpose; do not add App Tracking Transparency for a form Apple would score as
  "no tracking".
- **Location** — "Approximate location", App functionality, not used for
  tracking, not stored.

### Age rating

Answer the questionnaire as: no cartoon or realistic violence, no mature themes,
**yes** to user-generated content, no unrestricted web access (only fixed legal
pages open in-app). Expected outcome 4+ / "Everyone" — the 18+ rule is a product
decision enforced at sign-up, not a rating driver. Mention it in the review
notes so a reviewer does not treat the birth-date gate as a defect.

---

## 3. Reviewer test account

App Review cannot pair with a stranger, and every meaningful screen sits behind a
pair. Ship both sides of a pre-made couple in the review notes:

```
Demo couple (each signs in on a separate device/simulator):
  A: review.a@example.com / <password generated for this submission>
  B: review.b@example.com / <password generated for this submission>

Already paired, already onboarded, seeded with: 3 plans (one past, one today,
one future), 2 memories with photos, 5 saved places including 1 wishlist.
```

Notes for the reviewer:

1. Sign in as A, open **Places** → any venue → the flag icon → report.
2. **Profile** → **Report & Block Partner** → **Block only** (unpairs), then
   re-pair with B by pasting B's invite code from **Profile → Invite**.
3. **Profile** → **Delete Account**, type `DELETE` to see the flow without
   finishing (or use the disposable account).
4. Legal rows are at the bottom of Profile; the delete modal links to the web
   deletion page.

Keep the demo couple's password in the App Store Connect "Notes" field only — it
is not a secret worth a repo file, but rotate it every submission. The accounts
live in the production project and must be recreated manually if deleted;
`review.a`/`review.b` are the reserved handles.

---

## 4. Screenshot checklist

Required sizes: iPhone 6.9" and 6.5" (or 6.7"), plus 5.5" if the oldest supported
device needs it; Android phone 1080×1920 minimum and the 7"/10" sets only if
tablets were enabled (they are not — `supportsTablet: false`).

Per size, in this order (first two are the gallery's hook):

1. **Today** with a real plan card — "One shared plan, both calendars".
2. **Places** grid — "Save spots worth going back to".
3. **Place detail** with rating + map — "The details before you commit".
4. **Memory** with photos — "Keep the day, not just the receipt".
5. **Profile → partner card** — "One partner, one private space".
6. **Report sheet open** — "Report or block, in two taps" (shows the 1.2 story).
7. **Profile → Legal** — "Guidelines and deletion, in plain words".

Rules: no device frames, no added text beyond one line of caption, light mode,
same couple and same city across the whole set, and status bar at a fixed 09:41.
Capture with the demo couple so the content is identical on every size.

---

## 5. Submission gate

Do not file until every line is true:

- [ ] All four legal URLs resolve in a private window.
- [ ] In-app browser opens all four; the delete modal links to the web page.
- [x] Report exists on place detail, memory detail and partner card.
- [x] Block unpairs, and a blocked pair cannot re-pair (`redeem_invite_code`
      returns `blocked`).
- [x] Delete Account deletes server-side, confirmed on a throwaway account.
- [ ] Data Safety table matches the app's actual network calls.
- [ ] Apple privacy labels match the same calls.
- [ ] Reviewer couple seeded and the password pasted into review notes.
- [ ] Screenshots captured at every required size.
- [ ] Account deletion URL in both consoles (Play: Data safety; Apple: App
      Privacy → "Manage deletion").
