# 2. Restoring a backup only adds records

Status: accepted, 2026-12-24

## Context

The JSON export had no way back in.
People need it after deleting a kid by mistake, or when they move to a new installation.
A restore can also do harm: someone may pick an old file, or one that covers kids they don't own.

## Decision

- A restore adds the kids and measurements that are missing. It never changes or deletes a record.
- The server first reports what it would add for each kid, and writes only after the user confirms.
- The server validates the whole file with the same rules as manual input, then writes everything in one transaction.
- A kid is the same if name and birth date match. Ids differ between installations, and SQLite reuses them.
  Only when several kids share both, for example because each parent recorded the same child, does the id decide.
- If a day holds a measurement that the backup lacks, the current day wins.
- Owners are not restored. Whoever restores a kid becomes its first owner, as with any new kid.

## Alternatives

- **Replace everything** gives an exact copy, but the wrong file would destroy newer measurements.
  With OpenID Connect, only admins could be allowed to do it.
  Deleting a kid before restoring it gives the same result for that kid, and that already asks for confirmation.
- **Let the backup win on days that differ** would undo corrections made since the export.
- **Restore owners by id or name** could give a kid to the wrong person on another installation.

## Consequences

- Restoring the same file twice adds nothing the second time.
- Measurements that were deleted or moved to another date since the export come back on their old date.
- A kid whose name or birth date changed since the export would be created again, so the preview lets the user leave kids out.
