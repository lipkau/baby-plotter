# 1. Owners decide who can edit a kid

Status: accepted, 2026-12-01

## Context

With OpenID Connect sign-in, relatives outside the household use the app too. Everyone should see all kids, but only
change their own. Kids added before this, or while the app ran without user accounts, have no recorded creator.

## Decision

- A kid has one or more owners. Its creator is the first. Owners have equal rights, including choosing owners.
- A kid without an owner is read-only for everyone except admins, who assign one. Members of the provider group named
  in `OIDC_ADMIN_GROUP` are admins and can edit every kid.
- The server checks every change. `canEdit` in its responses only tells the web app which buttons to show.
- Without OpenID Connect there are no user accounts, so everyone can edit everything.

## Alternatives

- **One owner per kid** is simpler, but the second parent could only edit by sharing a login.
- **Anyone can claim a kid without an owner** needs no admins, but someone could claim the wrong kid, and only they
  could undo it.
- **Kids without an owner stay editable by everyone** until assigned. Nobody would be locked out after the upgrade, but
  existing kids would stay unprotected until someone acted.

## Consequences

- The app stores a user at their first sign-in, so only people who have signed in can become owners.
- Users are identified by the provider's `sub` claim. If that changes, for example through authentik's **Subject mode**,
  they become new users and an admin has to assign their kids again.
- Groups are kept with the session. [ADR 3](0003-confirmed-sessions.md) describes when a change in the provider applies.
  A change to `OIDC_ADMIN_GROUP` applies after a restart.
