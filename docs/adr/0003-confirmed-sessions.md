# 3. The provider confirms a session every hour

Status: accepted, 2026-12-25

## Context

A session was extended for as long as someone used the app, without asking the provider again.
A deactivated account kept its access, and a former admin stayed an admin, until they signed out.

## Decision

- While a session is used, the app trades its refresh token for a new one every hour.
  This extends the session, and updates the name and groups.
  The session ends when the provider refuses.
- The refresh token is encrypted with a key derived from the session's cookie.
  The database holds only a hash of the cookie, so a copy or a backup of it contains no usable token.
- While the provider can't be reached, a session lasts a day from the last check.
- A session without a refresh token isn't extended, because nobody could end it from the provider.

## Alternatives

- **Short sessions that sign in again silently** depend on the provider's own session, which in authentik ends with the
  browser by default.
- **Back-channel logout** ends sessions at once, but authentik sends it when its own session ends, so people would be
  signed out of the app just as often.
- **An encryption key in the environment** is one more secret to set up, and often ends up in the same backup.

## Consequences

- authentik doesn't look at the application's bindings when it refreshes a token.
  Removing someone from a group that is bound to the application stops their next sign-in, but not a session they have.
- The groups in [ADR 1](0001-kid-ownership.md) now apply within an hour instead of at the next sign-in.
