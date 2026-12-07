# Security Specification — MixFlow Dispatch

## 1. Data Invariants
1. **No Self-Assigned Operational Roles**: A non-admin user creating `operators/{uid}` can only initialize with `role: "pending"`, `assignedPlantId: ""`, and `assignedPointId: ""`. Only an Admin can assign `dispatcher`, `receiver`, or `supervisor`.
2. **Station-Locked Dispatch**: A Dispatcher can only create trips whose `plantId` matches their `operators/{uid}.assignedPlantId`, with `status: "IN_TRANSIT"` and `dispatcherUid == request.auth.uid`.
3. **Atomic Mixer Fleet Lock**: Creating a trip in `trips/{tripId}` MUST atomically update `mixers/{tmId}` in the same write batch (`activeTripId == tripId`, `status == "IN_TRANSIT"`). A mixer whose existing status is not `AVAILABLE` cannot be dispatched again until its current trip is `COMPLETED`.
4. **Strict Lifecycle State Machine**: Trips can only transition `IN_TRANSIT -> ARRIVED` (Acknowledge Arrival) and `ARRIVED -> COMPLETED` (Unloading Completed). State shortcuts (`IN_TRANSIT -> COMPLETED`) are denied.
5. **Terminal State Locking**: Once a trip reaches `status: "COMPLETED"`, no subsequent updates are allowed.
6. **Station-Locked Arrival & Unloading**: A Receiver can only acknowledge arrival for their assigned `unloadingPointId`, and can only complete unloading for trips that arrived at their assigned `unloadingPointId`.
7. **PII Isolation**: Optional driver mobile numbers are isolated in `trips/{tripId}/contact/driver` and readable only by the dispatching operator (`dispatcherUid == request.auth.uid`) or an Admin. Listing the `contact` subcollection is forbidden.
8. **Temporal Integrity**: `createdAt`, `updatedAt`, `arrivedAt`, and `completedAt` are strictly validated against `request.time`.
9. **Verified Email Mandate**: All authenticated write operations require `request.auth.token.email_verified == true`.
10. **Strict Key & Size Enforcement**: Every document creation enforces `hasAll` and `hasOnly`; every update enforces `affectedKeys().hasOnly(...)`; every string enforces `.size()` bounds.

## 2. The "Dirty Dozen" Payloads (All Must Return PERMISSION_DENIED)
1. **Privilege Escalation on Signup**: Non-admin creating `operators/{uid}` with `role: "supervisor"` or `assignedPlantId: "RMX-01"`.
2. **Role Self-Promotion on Update**: Dispatcher updating their own `operators/{uid}` to change `role` to `"supervisor"` or `assignedPlantId` to `"RMX-02"`.
3. **Cross-Plant Dispatch Spoofing**: Dispatcher assigned to `RMX-01` attempting to create a trip with `plantId: "RMX-05"`.
4. **Identity Spoofing on Dispatch**: Dispatcher creating a trip with `dispatcherUid: "other-user-uid"`.
5. **Orphaned Trip (Bypassing Mixer Lock)**: Dispatcher creating `trips/{tripId}` without atomically locking `mixers/{tmId}` in the same batch.
6. **Double-Dispatching Active Mixer**: Dispatcher attempting to update `mixers/{tmId}` from `IN_TRANSIT` directly to `IN_TRANSIT` for a second trip.
7. **State Shortcutting**: Receiver attempting to jump a trip directly from `IN_TRANSIT` to `COMPLETED`.
8. **Terminal State Tampering**: Receiver or Dispatcher attempting to modify a `COMPLETED` trip's `quantityM3` or `status`.
9. **Shadow Field Injection**: Dispatcher sending an extra ghost field (`isVerified: true`) on trip creation or arrival update.
10. **PII Blanket Access**: Unrelated authenticated user attempting `get` or `list` on `trips/{tripId}/contact/driver`.
11. **Resource / ID Poisoning**: Attempting to write a 1500-character document ID or an oversized `notes` field (> 200 chars).
12. **Unverified Admin Email Spoof**: User with admin email string but `email_verified: false` attempting to update `projectConfig/pour_campaign`.
