# CampusPool Security Specification (Phase 0)

## 1. Data Invariants
1. **Identity & Verification**: Only authenticated users with verified emails (`request.auth.token.email_verified == true`) can read dispatch state or mutate any record. Every document creation enforces `uid`/`hostUid`/`fromUid == request.auth.uid`.
2. **PII Isolation**: User email addresses and phone numbers live exclusively under `/students/{studentUid}/private/info` (strictly owner-readable/writable) and `/pods/{podId}/secrets/dispatch` (`memberContacts` + `meetupPin` + `booking.vehicleNumber`/`bookingOtp`, strictly readable only by UIDs listed in the parent pod's `memberUids`).
3. **Bounded Pod Membership**: `memberUids` and `members` on `/pods/{podId}` are strictly bounded by vehicle capacity (`3` for `RAPIDO_AUTO`, `4` for `MINI_CAB`).
4. **Atomic Secrets & Bundling**: Every `/pods/{podId}` creation requires atomic creation of `/pods/{podId}/secrets/dispatch`. Bundling a waiting student from `/freeNowQueue/{entryUid}` requires atomic creation/inclusion in the resulting pod (`existsAfter` + `getAfter`).
5. **Terminal State Locking & Immutable Ratings**: Once a pod reaches `COMPLETED` or `CANCELLED`, no further state updates are allowed. Ratings under `/ratings/{ratingId}` are immutable (`update`/`delete` forbidden), require `pod.status == 'COMPLETED'` with both `fromUid` and `toUid` in `pod.memberUids`, forbid self-rating, and enforce atomic update of the target student's `ratingSum` and `ratingCount`.
6. **Server Timestamps & Bounded TTL**: `createdAt`/`updatedAt` must match `request.time`, and `freeNowQueue.expiresAt` is capped to at most 1 hour ahead.

## 2. The "Dirty Dozen" Attack Payloads
1. **Unverified Email Spoof**: Write `/students/{uid}` with `email_verified: false` -> `PERMISSION_DENIED`.
2. **Ghost Field Injection (Shadow Update)**: Create `/pods/{podId}` with extra key `isVerified: true` -> `PERMISSION_DENIED`.
3. **PII Blanket Read**: Read `/students/{otherUid}/private/info` as a non-owner -> `PERMISSION_DENIED`.
4. **Gate PIN & OTP Leak**: Read `/pods/{podId}/secrets/dispatch` when `request.auth.uid` is not in `pod.memberUids` -> `PERMISSION_DENIED`.
5. **Identity Spoofing on Pod Create**: Create `/pods/{podId}` with `hostUid` set to another student's UID -> `PERMISSION_DENIED`.
6. **Capacity Overflow**: Join `/pods/{podId}` when `memberUids.size() == capacity` -> `PERMISSION_DENIED`.
7. **State Shortcutting**: Non-host attempts to lock (`/pods/{podId}` -> `READY_TO_BOOK`) or complete (`COMPLETED`) a pod -> `PERMISSION_DENIED`.
8. **Terminal State Tampering**: Update `/pods/{podId}` after `status == 'COMPLETED'` -> `PERMISSION_DENIED`.
9. **Self-Rating & Pre-Completion Rating**: Create `/ratings/{id}` when `toUid == request.auth.uid` or `pod.status != 'COMPLETED'` -> `PERMISSION_DENIED`.
10. **Rating Inflation**: Update `/students/{otherUid}` `ratingSum` by `+10` without an atomic valid `/ratings/{id}` creation (`existsAfter`) -> `PERMISSION_DENIED`.
11. **1MB Resource Poisoning**: Submit `note` (>60 chars), `comment` (>120 chars), or oversized doc ID (`>128` chars) -> `PERMISSION_DENIED`.
12. **Client Timestamp Forgery / Endless TTL**: Create `/freeNowQueue/{uid}` with `createdAt != request.time` or `expiresAt` > 1 hour in future -> `PERMISSION_DENIED`.
