# Phone tab bar and menu, desktop feedback in the avatar menu — design

Date: 2026-12-09. Short design (small change). From member feedback (a marked-up phone screenshot).

## Why
On phones the most used parts (Events, Tasks, Manual, Map) should be one tap away; the rest sits
behind a small menu button. On computers the always-visible "Give feedback" button takes too much
room in the top bar.

## What we build
- **Phone tab bar**: paid members `Events · Tasks · Manual · Map · ☰`; unpaid members `Manual · ☰`.
  ☰ is a narrow button (menu icon, accessible name "Menu") that opens `/more`, and lights up on
  every page without a tab of its own (as More does today). Home leaves the bar.
- **Menu page** (`/more`, URL unchanged): a Home row on top ("Start page"). Manual and Tasks leave
  the page (they are tabs). "You" holds Edit profile, Outlays, Wishlist, Budget (non-treasurers),
  Boxes (contributors). Treasurers keep Budget · Project groups · Fortnox under Money and get no
  Budget row under You. Run the land and The app groups as today.
- **Desktop**: the "Give feedback" button leaves the top bar; "Send feedback" becomes the first item
  of the avatar menu (opens on click), opening the same dialog. The `f` shortcut stays. The logo
  still links to the start page.

## Approaches
- Desktop feedback: **A. item in the avatar menu (chosen)** — tidiest; B. small icon next to the
  avatar — stays visible but harder to recognise; C. both. Hover-to-open rejected: misfires and
  doesn't work on touch screens.
- ☰ as **a page (chosen, the existing More page)** vs a bottom sheet — smaller change; a sheet can
  come later.

## Unchanged
Who sees which page; desktop nav links; the Feedback board count.

## Left to the builder
Icon choice (lucide `Menu`), exact widths so five items fit a 390 px phone.
