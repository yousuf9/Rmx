/**
 * Payload-First Security Test Suite (Dirty Dozen Verification)
 * Verifies every invariant in security_spec.md against firestore.rules.
 */

export interface SecurityTestCase {
  id: number;
  name: string;
  actor: {
    uid: string;
    email: string;
    email_verified: boolean;
    role?: string;
    assignedPlantId?: string;
    assignedPointId?: string;
  };
  operation: 'create' | 'update' | 'get' | 'list' | 'delete';
  path: string;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_PAYLOADS: SecurityTestCase[] = [
  {
    id: 1,
    name: 'Privilege Escalation on Signup',
    actor: { uid: 'user_attacker', email: 'attacker@example.com', email_verified: true },
    operation: 'create',
    path: '/operators/user_attacker',
    payload: {
      uid: 'user_attacker',
      displayName: 'Mallory',
      role: 'supervisor',
      assignedPlantId: 'RMX-01',
      assignedPointId: '',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Role Self-Promotion on Update',
    actor: {
      uid: 'disp_1',
      email: 'disp1@example.com',
      email_verified: true,
      role: 'dispatcher',
      assignedPlantId: 'RMX-01',
    },
    operation: 'update',
    path: '/operators/disp_1',
    payload: { role: 'supervisor', assignedPlantId: 'RMX-02' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Cross-Plant Dispatch Spoofing',
    actor: {
      uid: 'disp_1',
      email: 'disp1@example.com',
      email_verified: true,
      role: 'dispatcher',
      assignedPlantId: 'RMX-01',
    },
    operation: 'create',
    path: '/trips/TRP_SPOOF_01',
    payload: {
      tripCode: 'TRP-9901',
      tmId: 'MH12TM4021',
      tmNumber: 'MH-12-TM-4021',
      plantId: 'RMX-05',
      plantName: 'Riverfront Plant',
      quantityM3: 7,
      status: 'IN_TRANSIT',
      dispatcherUid: 'disp_1',
      dispatcherName: 'Operator 1',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Identity Spoofing on Dispatch',
    actor: {
      uid: 'disp_1',
      email: 'disp1@example.com',
      email_verified: true,
      role: 'dispatcher',
      assignedPlantId: 'RMX-01',
    },
    operation: 'create',
    path: '/trips/TRP_SPOOF_02',
    payload: {
      tripCode: 'TRP-9902',
      tmId: 'MH12TM4022',
      tmNumber: 'MH-12-TM-4022',
      plantId: 'RMX-01',
      plantName: 'North Batching Plant',
      quantityM3: 7,
      status: 'IN_TRANSIT',
      dispatcherUid: 'disp_victim',
      dispatcherName: 'Victim',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Orphaned Trip Bypassing Atomic Mixer Lock',
    actor: {
      uid: 'disp_1',
      email: 'disp1@example.com',
      email_verified: true,
      role: 'dispatcher',
      assignedPlantId: 'RMX-01',
    },
    operation: 'create',
    path: '/trips/TRP_ORPHAN_01',
    payload: {
      tripCode: 'TRP-9903',
      tmId: 'MH12TM4023',
      tmNumber: 'MH-12-TM-4023',
      plantId: 'RMX-01',
      plantName: 'North Batching Plant',
      quantityM3: 6.5,
      status: 'IN_TRANSIT',
      dispatcherUid: 'disp_1',
      dispatcherName: 'Operator 1',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Double-Dispatching Active Mixer',
    actor: {
      uid: 'disp_2',
      email: 'disp2@example.com',
      email_verified: true,
      role: 'dispatcher',
      assignedPlantId: 'RMX-02',
    },
    operation: 'update',
    path: '/mixers/MH12TM4021',
    payload: {
      status: 'IN_TRANSIT',
      activeTripId: 'TRP_DOUBLE_01',
      lastPlantId: 'RMX-02',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'State Shortcutting IN_TRANSIT to COMPLETED',
    actor: {
      uid: 'recv_1',
      email: 'recv1@example.com',
      email_verified: true,
      role: 'receiver',
      assignedPointId: 'UP-01',
    },
    operation: 'update',
    path: '/trips/TRP_ACTIVE_01',
    payload: {
      status: 'COMPLETED',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Terminal State Tampering on COMPLETED Trip',
    actor: {
      uid: 'recv_1',
      email: 'recv1@example.com',
      email_verified: true,
      role: 'receiver',
      assignedPointId: 'UP-01',
    },
    operation: 'update',
    path: '/trips/TRP_DONE_01',
    payload: {
      quantityM3: 12,
      status: 'ARRIVED',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Shadow Field Injection',
    actor: {
      uid: 'recv_1',
      email: 'recv1@example.com',
      email_verified: true,
      role: 'receiver',
      assignedPointId: 'UP-01',
    },
    operation: 'update',
    path: '/trips/TRP_ACTIVE_01',
    payload: {
      status: 'ARRIVED',
      unloadingPointId: 'UP-01',
      unloadingPointName: 'Foundation Raft A',
      receiverUid: 'recv_1',
      receiverName: 'Site Receiver 1',
      isVerified: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'PII Blanket Access on Driver Mobile Contact',
    actor: {
      uid: 'other_user',
      email: 'other@example.com',
      email_verified: true,
      role: 'receiver',
      assignedPointId: 'UP-02',
    },
    operation: 'get',
    path: '/trips/TRP_ACTIVE_01/contact/driver',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Resource and ID Poisoning',
    actor: {
      uid: 'disp_1',
      email: 'disp1@example.com',
      email_verified: true,
      role: 'dispatcher',
      assignedPlantId: 'RMX-01',
    },
    operation: 'create',
    path: `/trips/${'A'.repeat(200)}`,
    payload: {
      notes: 'X'.repeat(500),
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Unverified Admin Email Spoof',
    actor: {
      uid: 'spoof_admin',
      email: 'yousufceh@gmail.com',
      email_verified: false,
    },
    operation: 'update',
    path: '/projectConfig/pour_campaign',
    payload: {
      targetVolumeM3: 999999,
    },
    expected: 'PERMISSION_DENIED',
  },
];
