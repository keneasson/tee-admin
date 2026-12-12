# Behaviour spec: Email lists

> **What this is.** Who can find, join, leave and manage an ecclesia's email
> lists (newsletters, reminders). It is the reference any change in this area is
> checked against. See [ADR-0007](../adr/0007-behavior-specs.md).
>
> **Status key:** ✅ Implemented (test cited) · ⚠️ Partial · ❌ Gap (issue) ·
> ⏸ Deferred · 🔷 Decision needed
>
> **Last reviewed:** 2026-12-12 · **Owner-confirmed rules:** marked *(owner)*

## Rules *(owner, 2026-12-12)*
1. A member is offered their **own ecclesia's lists first**.
2. Members of other ecclesias can **find and join** lists an ecclesia makes
   available beyond its own members.
3. Each list says **who it is offered to**: its own members, a region, a
   continent, or everyone. Owner/admin can change it.
4. An ecclesia's **Recording Brother and Rep see and manage who is on its
   lists**, members of that ecclesia or not.
5. The **owner and admins manage anyone's lists** (admins with regions: those
   regions). Removal is compliance: when someone asks to be taken off, the owner
   and admins must always be able to do it.
6. Only self-serve lists (newsletters, reminders) are chosen. Office and
   membership lists come with a role.

## Scenarios — `EMAIL-LISTS`
| ID | Scenario | Status |
|---|---|---|
| EMAIL-LISTS-01 | A member sees their own ecclesia's lists and every list offered to them (region, continent, everyone); another ecclesia's own-members list is never shown. | ✅ `email-lists-access.test` |
| EMAIL-LISTS-02 | A save can only change lists the person may join; anything else in the request is ignored. | ✅ `email-lists-access.test` |
| EMAIL-LISTS-03 | **Manage** on someone's profile opens the same email-preferences page for them. Signed out or guest → not found; a member who can't manage them → "Permission denied". | ✅ `email-lists-access.test` |
| EMAIL-LISTS-04 | The RB/Rep of another ecclesia can add or remove the person on **their own ecclesia's lists** only (any of them, including own-members lists). They see the address masked, and can't change "Stop all email". | ✅ `email-lists-access.test` |
| EMAIL-LISTS-05 | The RB/Rep of the person's own ecclesia manages every list the person could choose. Changes are recorded as made on the person's behalf. | ✅ `email-lists-access.test` |
| EMAIL-LISTS-06 | Owner/admin can add or remove anyone on any list, and can turn **Stop all email** on for them (a removal request). Only the person can turn it off. | ✅ `email-lists-access.test` |
| EMAIL-LISTS-07 | An admin with assigned regions manages people in those regions; elsewhere they have only their own ecclesia's lists. | ✅ `email-lists-access.test` |
| EMAIL-LISTS-08 | A person with no real address (none, or a `…@family.local` stand-in): nothing to manage, nothing saved. | ✅ `email-lists-access.test` |
| EMAIL-LISTS-09 | The ecclesia page's **Email lists** card is shown only to those who look after the ecclesia; others get "Permission denied" / not found. | ✅ `ecclesia-email-lists-route.test` |
| EMAIL-LISTS-10 | The card lists each of the ecclesia's lists and who is on it, from any ecclesia, with addresses masked. | ✅ `ecclesia-email-lists-route.test` |
| EMAIL-LISTS-11 | **Remove** takes that subscription off the list; never another ecclesia's list. Adding is done from the person's profile (Manage). | ✅ `ecclesia-email-lists-route.test` |
| EMAIL-LISTS-12 | Owner/admin change who a list is offered to on the Mailing lists page. Nobody is subscribed or unsubscribed by it. | ✅ `mailing-list-scope-edit.test` |
| EMAIL-LISTS-14 | An RB or Rep counts as one when they hold that **office** of their own ecclesia, not only with the older stored RB mark. The same applies to editing the ecclesia page. An office at another ecclesia grants nothing. | ✅ `email-lists-access.test`, `ecclesia-permissions-offices.test` |
| EMAIL-LISTS-13 | **Find email lists to subscribe to**: on the preferences page, typing an ecclesia's name shows its lists the person may join that aren't already shown. | ⚠️ UI only; the list data is covered by `email-lists-access.test` |

## Next
- Search only matters once a second ecclesia has lists: today the four
  Toronto East lists offered to everyone already show on everyone's page.
