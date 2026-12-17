# Security Specification — Shared Multi-User MixFlow Dispatch

## 1. Data Invariants
1. **Shared Open Field Collaboration (Zero-Login Multi-User Sync)**: Any dispatcher, receiver, or control tower viewer opening the app can read live `trips`, `mixers`, and `projectConfig/pour_campaign`, and can dispatch, receive, complete unloading, or delete entries so every screen stays synchronized globally.
2. **Atomic Mixer Fleet Lock**: Creating an `IN_TRANSIT` trip in `trips/{tripId}` MUST atomically lock `mixers/{tmId}` in the same transaction/batch (`activeTripId == tripId`, `status == "IN_TRANSIT"`). Double-dispatching an active mixer (`status != "AVAILABLE"`) is rejected.
3. **Strict Lifecycle State Machine**: Trips can only transition `IN_TRANSIT -> ARRIVED` (Acknowledge Arrival) and `ARRIVED -> COMPLETED` (Unloading Completed). State shortcuts (`IN_TRANSIT -> COMPLETED`) are denied.
4. **Terminal State Locking**: Once a trip reaches `status: "COMPLETED"`, subsequent field updates are denied (deletion remains allowed for error correction).
5. **Temporal Integrity**: `createdAt`, `updatedAt`, `arrivedAt`, and `completedAt` are validated against `request.time`.
6. **Strict Key, Type & Size Enforcement**: Every document creation enforces `hasAll` and `hasOnly`; every update enforces `affectedKeys().hasOnly(...)`; all IDs match `^[a-zA-Z0-9_\\-]+$`; all strings and numbers enforce strict bounds (`tmId` 2–24 chars, `quantityM3` > 0 and <= 15).
7. **Contact Subcollection Scoping**: Listing `/trips/{tripId}/contact` is forbidden (`allow list: if false`); only single-document `get` on `contact/driver` is permitted.
