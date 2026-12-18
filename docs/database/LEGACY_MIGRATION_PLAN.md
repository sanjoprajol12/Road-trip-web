# Legacy migration review

17 December 2026 · Draft for owner review · No import performed

## Evidence and limits

A read-only inspection of the 29 November archive found 31 PHP migrations in the Laravel application's database directory. The [field inventory](LEGACY_FIELDS.csv) lists 542 distinct table and field pairs identified from schema builder calls across 57 tables. It includes later alterations. Some Laravel helpers generate implicit fields, and raw SQL and constraints need a separate live-schema comparison. The inventory is a review checklist, not executable mapping code.

The archive contains legacy Supabase documentation, tests and seed SQL. It does not contain a Laravel application database dump. No old database was contacted. Row counts, duplicates, outdated records, invalid references and file availability are unverified. No personal records were extracted.

## Proposed order and decision rules

1. Obtain a read-only, local, access-controlled snapshot and associated media inventory. Compare table definitions and indexes with the inventory before reading rows. Record counts and aggregate quality results without copying private text or credentials into reports.
2. Reserve new UUIDs in a crosswalk keyed by source table and legacy primary key. Require one-to-one mappings and stable reruns. Preserve dates with explicit time zones. Put ambiguous rows in a restricted review queue with a reason code. Do not overwrite existing accounts.
3. Normalize rider email case and username whitespace. Flag exact and case-insensitive collisions, deactivated accounts and pending deletion requests. Keep privileges, staff identities and rider identities separate. Never migrate credentials, sessions, recovery material, invitation tokens or API secrets. Re-enrol staff through the existing MFA workflow after approval. Reconcile permissions manually. Keep legacy audit evidence separately under a retention decision.
4. Validate each media file against its actual bytes, re-encode, remove metadata, verify rights, credit and alt text, and require approval before use. Resolve original paths through the crosswalk. Keep unclear licences and private records out of public storage.
5. Group duplicate destination candidates by normalized slug, name and district. Flag close coordinates for review. Quarantine out-of-range and swapped coordinates. Do not infer an official source from a legacy timestamp. Keep development seeds separate. Match segment endpoints explicitly, preserve ordering and report associations, convert estimated hours to minutes, and retain missing estimates as unknown. Review mismatches between recorded and stated distance. Unverified facts remain unpublished.
6. Import only supported contribution kinds after checking authorship, observation dates and segment IDs. Reassess moderation and verification decisions. Keep safety guides as drafts until an independent verified expert reviews the exact new version. Do not mark stale reports as current.
7. Resolve trip dates before converting day numbers to stop dates. Use legacy position for stable ordering on each day. Preserve planned and spent NPR separately. Do not merge private notes into shared text. Reconfirm sharing consent, event hosts and capacity before restoring group access. Do not send notifications during rehearsal. Resolve deletion holds and outstanding transfers first.
8. Map supported CMS items to draft articles. Flatten only reviewed plain text and preserve unsupported structured content for manual review. Require owner decisions on old menus, redirects, attachments, historical personal data and policy records. Re-enter secrets through the target environment, never through the migration.
9. Rehearse on a disposable target clone. Compare input counts with accepted, rejected and held counts by entity. Check foreign keys, unique active claims, route continuity, orphaned media, privacy isolation, event limits, draft visibility and anonymous responses. Run the same rehearsal twice and compare normalized results. Record recovery time from a restore exercise.

## Release gate

The owner must approve the mapping, unresolved fields and a separate import operation. Take a verified backup before cutover, pause writes, reconcile deltas and run smoke tests. If verification fails, stop writes to the new target, restore the pre-import snapshot and retain the legacy source unchanged. No import, purge or production operation is authorized by this document.
