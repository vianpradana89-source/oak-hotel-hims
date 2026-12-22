'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  AUTHORITATIVE_SCHEMA_COLUMNS,
  AUTHORITATIVE_COLUMN_MAX_LENGTHS,
  AUTHORITATIVE_COLUMN_TYPES,
  FIXTURE_PROPERTY_CODE_MAX_LENGTH,
  FIXTURE_ROOM_NUMBER_MAX_LENGTH,
  PROVISIONED_SEQUENCE_TABLE_ALLOWLIST,
  SYNTHETIC_PNG_BASE64,
  validateSqlAgainstSchema,
  validateIsolatedDatabaseName,
  validateIsolatedDatabaseRole,
  assertSafeTestDatabase,
  planSequenceFloorNormalization,
  provisionCloneSequences,
  validateOperationalActorRow,
  resolveSuperAdminActor,
  createFrontOfficeFixtureActor,
  cleanupFrontOfficeFixtureActor,
  isSellableReadyRoomStatus,
  buildTrackedIdempotencyCacheKeys,
  generateFixtureShortCode,
  generateFixturePropertyCode,
  createCanonicalMultiRoomFixture,
  cleanupCanonicalMultiRoomFixture,
  createSyntheticPngEvidenceFile,
  settleCollectibleFolioForCheckout,
  captureBaselineGuestFloor,
  captureBaselineCustodyFloor,
  ensurePositiveCheckinTrackerState,
  prepareReservationForPositiveCheckin,
  prepareReservationForPositiveCheckout,
  markPlannedStorageKeysCommitted,
  recordCleanupRollback,
  planTrackedEvidenceFileDeletion,
  executeTrackedEvidenceFileDeletion,
  cleanupCommittedAndOrphanTrackedFiles,
  deleteTrackedEvidenceFiles,
  cleanupOwnedGuestRows,
  cleanupReservationDependencyTree,
  restorePendingAvailabilityBaseline,
  runWithManagedFixture,
  createCorrelationCleanupTracker,
  executeTrackedMutationRequest,
  runSuiteCleanupWithFixture
} = require('./legacy_integration_fixture_support');

function createSchemaValidatedClient(handler, options = {}) {
  const queries = [];
  const client = {
    queries,
    released: false,
    inTransaction: false,
    async query(sql, params = []) {
      const normalized = String(sql).replace(/\s+/g, ' ').trim();
      validateSqlAgainstSchema(normalized, AUTHORITATIVE_SCHEMA_COLUMNS, params, AUTHORITATIVE_COLUMN_MAX_LENGTHS);
      queries.push({ sql: normalized, params });
      if (normalized === 'BEGIN') client.inTransaction = true;
      if (normalized === 'COMMIT' || normalized === 'ROLLBACK') client.inTransaction = false;
      if (typeof handler === 'function') {
        const out = await handler(normalized, params, queries, client);
        if (out !== undefined) return out;
      }
      return { rows: [], rowCount: 0 };
    },
    release() {
      client.released = true;
    }
  };
  if (options.asPool) {
    return {
      clients: [client],
      queries,
      async connect() {
        return client;
      },
      async query(sql, params = []) {
        const normalized = String(sql).replace(/\s+/g, ' ').trim();
        if (/^(BEGIN|COMMIT|ROLLBACK)\b/i.test(normalized)) {
          throw new Error(`FORBIDDEN_POOL_TX_COMMAND: ${normalized} must not be called on Pool directly`);
        }
        return client.query(sql, params);
      }
    };
  }
  return client;
}

async function testSqlSchemaContractValidation() {
  // 1. Reject all 4 reviewer-flagged invalid column assumptions with PostgreSQL 42703 / 42P01
  assert.throws(
    () =>
      validateSqlAgainstSchema(
        'SELECT DISTINCT primary_guest_id FROM bookings WHERE id = ANY($1::bigint[]) AND primary_guest_id IS NOT NULL'
      ),
    (err) => err.code === '42703' && err.table === 'bookings' && err.column === 'primary_guest_id'
  );

  assert.throws(
    () =>
      validateSqlAgainstSchema(
        'SELECT g.id FROM guests g WHERE NOT EXISTS (SELECT 1 FROM bookings b WHERE b.primary_guest_id = g.id)'
      ),
    (err) => err.code === '42703' && err.table === 'bookings' && err.column === 'primary_guest_id'
  );

  assert.throws(
    () =>
      validateSqlAgainstSchema('DELETE FROM booking_create_requests WHERE correlation_id = ANY($1::text[])'),
    (err) => err.code === '42703' && err.table === 'booking_create_requests' && err.column === 'correlation_id'
  );

  assert.throws(
    () =>
      validateSqlAgainstSchema('DELETE FROM availability_locks WHERE correlation_id = ANY($1::text[])'),
    (err) => err.code === '42703' && err.table === 'availability_locks' && err.column === 'correlation_id'
  );

  assert.throws(
    () => validateSqlAgainstSchema('DELETE FROM idempotency_keys WHERE property_id = $1'),
    (err) => err.code === '42703' && err.table === 'idempotency_keys' && err.column === 'property_id'
  );

  assert.throws(
    () => validateSqlAgainstSchema('DELETE FROM idempotency_keys WHERE booking_id = ANY($1::bigint[])'),
    (err) => err.code === '42703' && err.table === 'idempotency_keys' && err.column === 'booking_id'
  );

  assert.throws(
    () =>
      validateSqlAgainstSchema(
        'SELECT g.id FROM guests g WHERE NOT EXISTS (SELECT 1 FROM guest_communications gc WHERE gc.confirmed_guest_id = g.id)'
      ),
    (err) => err.code === '42P01' && err.table === 'guest_communications'
  );

  // 2. Verify all SQL queries across legacy_integration_fixture_support.js and all 9 scoped test files
  const scopedFiles = [
    'legacy_integration_fixture_support.js',
    'booking_create_test.js',
    'reservation_create_compat_test.js',
    'room_overlap_test.js',
    'reservation_stay_dates_test.js',
    'reservation_patch_hardening_test.js',
    'booking_completion_test.js',
    'availability_regression_test.js',
    'rm1b_canonical_identity_test.js',
    'future_quick_booking_inventory_test.js'
  ];

  let totalValidatedQueries = 0;
  for (const fileName of scopedFiles) {
    const filePath = path.join(__dirname, fileName);
    const src = fs.readFileSync(filePath, 'utf8');

    assert.equal(
      /primary_guest_id/i.test(src),
      false,
      `${fileName} must not reference non-existent column primary_guest_id`
    );
    assert.equal(
      /guest_communications/i.test(src),
      false,
      `${fileName} must not reference non-existent table guest_communications`
    );
    assert.equal(
      /(?:FROM|INTO|UPDATE)\s+booking_create_requests[^;(]*correlation_id/i.test(src),
      false,
      `${fileName} must not reference non-existent booking_create_requests.correlation_id`
    );
    assert.equal(
      /(?:FROM|INTO|UPDATE)\s+availability_locks[^;(]*correlation_id/i.test(src),
      false,
      `${fileName} must not reference non-existent availability_locks.correlation_id`
    );
    assert.equal(
      /(?:FROM|INTO|UPDATE)\s+idempotency_keys[^;(]*(property_id|booking_id)/i.test(src),
      false,
      `${fileName} must not reference non-existent idempotency_keys.property_id or booking_id`
    );

    const queryMatches = src.matchAll(/\.query\(\s*(`[\s\S]*?`|'(?:\\'|[^'])*'|"(?:\\"|[^"])*")/g);
    for (const match of queryMatches) {
      let rawSql = match[1].slice(1, -1);
      if (/^(SAVEPOINT|RELEASE SAVEPOINT|ROLLBACK TO SAVEPOINT)\b/i.test(rawSql.trim())) {
        continue;
      }
      rawSql = rawSql.replace(/\$\{[^}]+\}/g, 'id');
      validateSqlAgainstSchema(rawSql, AUTHORITATIVE_SCHEMA_COLUMNS);
      totalValidatedQueries += 1;
    }
  }
  assert.ok(totalValidatedQueries >= 150, `Expected >=150 validated SQL queries, got ${totalValidatedQueries}`);
}

async function testDatabaseGuardStrictRoleAndCloneBinding() {
  // 1. Reject forbidden source/UAT/default databases
  for (const forbidden of [
    'oak_hims_edit_reservasi',
    'oak_hims_qb_payment_uat_20261111',
    'oak_hotel_db',
    'postgres',
    'template0',
    'template1',
    'oak_prod_main'
  ]) {
    assert.throws(
      () => validateIsolatedDatabaseName(forbidden),
      (err) => err && err.code === 'FIXTURE_DB_GUARD_FORBIDDEN',
      `Expected ${forbidden} to be rejected as forbidden`
    );
  }

  // 2. Reject generic test/clone/ci names that do not match oak_qbl_<run>_<suite>
  for (const unisolated of [
    'oak_hotel',
    'hims_dev',
    'main_db',
    'oak_test_db',
    'my_clone_db',
    'ci_pipeline_db',
    'oak_booking_completion_test'
  ]) {
    assert.throws(
      () => validateIsolatedDatabaseName(unisolated),
      (err) => err && err.code === 'FIXTURE_DB_GUARD_UNISOLATED',
      `Expected ${unisolated} to be rejected as unisolated`
    );
  }

  // 3. Reject missing DB or user
  assert.throws(
    () => validateIsolatedDatabaseName(''),
    (err) => err && err.code === 'FIXTURE_DB_GUARD_MISSING'
  );
  assert.throws(
    () => validateIsolatedDatabaseRole(''),
    (err) => err && err.code === 'FIXTURE_DB_GUARD_NO_USER'
  );
  assert.throws(
    () => validateIsolatedDatabaseRole('postgres'),
    (err) => err && err.code === 'FIXTURE_DB_GUARD_FORBIDDEN_USER'
  );

  // 4. Reviewer probe: reject current_user=postgres when DB_USER=expected_role
  const mismatchClient = {
    async query() {
      return {
        rows: [
          {
            current_database: 'oak_qbl_20261111_185109_e8ac61_01',
            current_user: 'postgres',
            session_user: 'postgres'
          }
        ]
      };
    }
  };
  await assert.rejects(
    () =>
      assertSafeTestDatabase(mismatchClient, {
        env: {
          DB_NAME: 'oak_qbl_20261111_185109_e8ac61_01',
          PGDATABASE: 'oak_qbl_20261111_185109_e8ac61_01',
          DB_USER: 'oak_qbl_20261111_185109_e8ac61_r',
          PGUSER: 'oak_qbl_20261111_185109_e8ac61_r'
        }
      }),
    (err) => err && err.code === 'FIXTURE_DB_GUARD_USER_MISMATCH'
  );

  // 5. Reject cross-run token mismatch between DB and role
  await assert.rejects(
    () =>
      assertSafeTestDatabase(mismatchClient, {
        env: {
          DB_NAME: 'oak_qbl_20261111_185109_e8ac61_01',
          DB_USER: 'oak_qbl_20261111_999999_ffffff_r'
        }
      }),
    (err) => err && err.code === 'FIXTURE_DB_GUARD_RUN_TOKEN_MISMATCH'
  );

  // 6. Reject ambiguous DB_NAME vs PGDATABASE or DB_USER vs PGUSER
  await assert.rejects(
    () =>
      assertSafeTestDatabase(mismatchClient, {
        env: {
          DB_NAME: 'oak_qbl_20261111_185109_e8ac61_01',
          PGDATABASE: 'oak_qbl_20261111_185109_e8ac61_02',
          DB_USER: 'oak_qbl_20261111_185109_e8ac61_r'
        }
      }),
    (err) => err && err.code === 'FIXTURE_DB_GUARD_AMBIGUOUS_ENV'
  );

  await assert.rejects(
    () =>
      assertSafeTestDatabase(mismatchClient, {
        env: {
          DB_NAME: 'oak_qbl_20261111_185109_e8ac61_01',
          DB_USER: 'oak_qbl_20261111_185109_e8ac61_r',
          PGUSER: 'postgres'
        }
      }),
    (err) => err && err.code === 'FIXTURE_DB_GUARD_AMBIGUOUS_USER_ENV'
  );

  // 7. Accept matching run-owned clone DB and role
  const validClient = {
    async query() {
      return {
        rows: [
          {
            current_database: 'oak_qbl_20261111_185109_e8ac61_01',
            current_user: 'oak_qbl_20261111_185109_e8ac61_r',
            session_user: 'oak_qbl_20261111_185109_e8ac61_r'
          }
        ]
      };
    }
  };
  const guardOk = await assertSafeTestDatabase(validClient, {
    env: {
      DB_NAME: 'oak_qbl_20261111_185109_e8ac61_01',
      PGDATABASE: 'oak_qbl_20261111_185109_e8ac61_01',
      DB_USER: 'oak_qbl_20261111_185109_e8ac61_r',
      PGUSER: 'oak_qbl_20261111_185109_e8ac61_r'
    }
  });
  assert.equal(guardOk.currentDatabase, 'oak_qbl_20261111_185109_e8ac61_01');
  assert.equal(guardOk.currentUser, 'oak_qbl_20261111_185109_e8ac61_r');
  assert.equal(guardOk.runToken, '20261111_185109_e8ac61');
}

async function testSuperAdminAndFrontOfficeActorCollisionAndRollback() {
  // 1. Validate Super Admin actor resolution
  const saClient = createSchemaValidatedClient((sql) => {
    if (sql.includes("WHERE LOWER(TRIM(r.name)) = 'super admin'")) {
      return {
        rows: [
          {
            id: 7,
            username: 'root_admin',
            email: 'root@oak.test',
            full_name: 'Platform Super Admin',
            property_id: 3,
            is_active: true,
            account_status: 'READY',
            must_change_password: false,
            access_type: 'ADMIN',
            employee_id: null,
            role_id: 1,
            role_name: 'Super Admin',
            role_is_active: true,
            is_system_role: true,
            role_property_id: null
          }
        ]
      };
    }
    return { rows: [] };
  });

  const saActor = await resolveSuperAdminActor(saClient, {
    propertyId: 99,
    signToken: (payload) => `signed-sa-${payload.id}-${payload.property_id}`
  });
  assert.equal(saActor.userId, 7);
  assert.equal(saActor.propertyId, 99);
  assert.equal(saActor.token, 'signed-sa-7-99');

  // 2. Role collision on target property must be rejected without activating/modifying/claiming existing role
  let roleInsertAttempted = false;
  const collisionPool = createSchemaValidatedClient(
    (sql) => {
      if (sql.startsWith('SELECT id, name, property_id, is_system_role, is_active FROM roles')) {
        return {
          rows: [
            {
              id: 12,
              name: 'Front Office',
              property_id: 50,
              is_system_role: false,
              is_active: false
            }
          ]
        };
      }
      if (sql.startsWith('INSERT INTO roles')) {
        roleInsertAttempted = true;
      }
      return { rows: [] };
    },
    { asPool: true }
  );

  await assert.rejects(
    () =>
      createFrontOfficeFixtureActor(collisionPool, {
        propertyId: 50,
        runId: 'collision-run',
        signToken: () => 'tok'
      }),
    (err) => err && err.code === 'FO_FIXTURE_ROLE_COLLISION' && err.existingRoleId === 12
  );
  assert.equal(roleInsertAttempted, false, 'Must not INSERT/UPDATE role when collision is detected');
  assert.equal(
    collisionPool.queries.some((q) => q.sql === 'ROLLBACK'),
    true,
    'Collision inside transaction must ROLLBACK cleanly'
  );
  assert.equal(collisionPool.clients[0].released, true, 'Checked-out client must be released after collision');

  // 3. Setup failure injection after role creation rolls back and leaves zero partial role/user rows
  const committedState = { roles: [], rolePerms: [], users: [] };
  let stagedState = { roles: [], rolePerms: [], users: [] };

  const failSetupPool = createSchemaValidatedClient(
    (sql) => {
      if (sql === 'BEGIN') {
        stagedState = {
          roles: [...committedState.roles],
          rolePerms: [...committedState.rolePerms],
          users: [...committedState.users]
        };
        return { rows: [] };
      }
      if (sql === 'COMMIT') {
        committedState.roles = [...stagedState.roles];
        committedState.rolePerms = [...stagedState.rolePerms];
        committedState.users = [...stagedState.users];
        return { rows: [] };
      }
      if (sql === 'ROLLBACK') {
        stagedState = {
          roles: [...committedState.roles],
          rolePerms: [...committedState.rolePerms],
          users: [...committedState.users]
        };
        return { rows: [] };
      }
      if (sql.startsWith('SELECT id, name, property_id, is_system_role, is_active FROM roles')) {
        return { rows: [] };
      }
      if (sql.startsWith('INSERT INTO roles')) {
        stagedState.roles.push(44);
        return {
          rows: [{ id: 44, name: 'Front Office', property_id: 50, is_system_role: false, is_active: true }]
        };
      }
      if (sql.startsWith('SELECT id, key FROM permissions')) {
        return {
          rows: [
            { id: 10, key: 'reservations.view' },
            { id: 11, key: 'reservations.edit' },
            { id: 12, key: 'rooms.view' }
          ]
        };
      }
      if (sql.startsWith('INSERT INTO role_permissions')) {
        stagedState.rolePerms.push(1);
        return { rows: [], rowCount: 1 };
      }
      return { rows: [] };
    },
    { asPool: true }
  );

  await assert.rejects(
    () =>
      createFrontOfficeFixtureActor(failSetupPool, {
        propertyId: 50,
        runId: 'fail-fo',
        failureInjectionStep: 'after_role_permissions',
        signToken: () => 'tok'
      }),
    (err) => err && err.code === 'FIXTURE_SETUP_INJECTED_FAILURE'
  );
  assert.deepEqual(committedState, { roles: [], rolePerms: [], users: [] });

  // 4. Successful FO creation + cleanup only deletes run-owned role and never touches baseline/unowned roles
  const foSuccessPool = createSchemaValidatedClient(
    (sql) => {
      if (sql.startsWith('SELECT id, name, property_id, is_system_role, is_active FROM roles')) {
        return { rows: [] };
      }
      if (sql.startsWith('INSERT INTO roles')) {
        return {
          rows: [
            {
              id: 44,
              name: 'Front Office',
              property_id: 50,
              is_system_role: false,
              is_active: true,
              description: 'Front Office fixture role unit-fo'
            }
          ]
        };
      }
      if (sql.startsWith('SELECT id, key FROM permissions')) {
        return {
          rows: [
            { id: 10, key: 'reservations.view' },
            { id: 11, key: 'reservations.create' },
            { id: 12, key: 'reservations.edit' },
            { id: 13, key: 'folios.view' },
            { id: 14, key: 'folios.create' },
            { id: 15, key: 'folios.edit' },
            { id: 16, key: 'rooms.view' },
            { id: 17, key: 'housekeeping.view' }
          ]
        };
      }
      if (sql.startsWith('INSERT INTO users')) {
        return {
          rows: [
            {
              id: 88,
              username: 'fo_fixture_unit-fo',
              email: 'fo_fixture_unit-fo@fixture.invalid',
              full_name: 'Front Office Fixture unit-fo',
              property_id: 50,
              is_active: true,
              account_status: 'READY',
              must_change_password: false,
              access_type: 'PMS_STAFF',
              employee_id: null
            }
          ]
        };
      }
      return { rows: [] };
    },
    { asPool: true }
  );

  const foActor = await createFrontOfficeFixtureActor(foSuccessPool, {
    propertyId: 50,
    runId: 'unit-fo',
    signToken: (payload) => `signed-fo-${payload.id}-${payload.role}-${payload.property_id}`
  });
  assert.equal(foActor.createdRole, true);
  assert.equal(foActor.createdRoleId, 44);
  assert.equal(foActor.isSystemRole, false);

  const cleanupClient = createSchemaValidatedClient();
  await cleanupFrontOfficeFixtureActor(cleanupClient, foActor);
  assert.equal(
    cleanupClient.queries.some((q) => q.sql.startsWith('DELETE FROM roles WHERE id = $1 AND property_id = $2 AND is_system_role = FALSE AND description LIKE $3')),
    true
  );

  // Non-owned or system role must never be deleted by cleanupFrontOfficeFixtureActor
  const nonOwnedCleanupClient = createSchemaValidatedClient();
  await cleanupFrontOfficeFixtureActor(nonOwnedCleanupClient, {
    ...foActor,
    createdRole: false
  });
  assert.equal(
    nonOwnedCleanupClient.queries.some((q) => q.sql.startsWith('DELETE FROM roles')),
    false,
    'Must not delete role when createdRole is false'
  );
}

async function testMultiRoomFixtureAtomicRollbackOnFailureInjection() {
  for (const injectionStep of ['after_property', 'after_room_type', 'after_rooms']) {
    const committedDb = {
      properties: [],
      roomCategories: [],
      roomTypes: [],
      ratePlans: [],
      rooms: [],
      availabilityDates: []
    };
    let txDb = null;
    let roomCounter = 900;

    const mockPool = createSchemaValidatedClient(
      (sql) => {
        if (sql === 'BEGIN') {
          txDb = {
            properties: [...committedDb.properties],
            roomCategories: [...committedDb.roomCategories],
            roomTypes: [...committedDb.roomTypes],
            ratePlans: [...committedDb.ratePlans],
            rooms: [...committedDb.rooms],
            availabilityDates: [...committedDb.availabilityDates]
          };
          return { rows: [] };
        }
        if (sql === 'COMMIT') {
          Object.assign(committedDb, txDb);
          txDb = null;
          return { rows: [] };
        }
        if (sql === 'ROLLBACK') {
          txDb = null;
          return { rows: [] };
        }
        assert.ok(txDb !== null, `Query executed outside active client transaction: ${sql}`);
        if (sql.startsWith('INSERT INTO properties')) {
          txDb.properties.push(501);
          return { rows: [{ id: 501 }] };
        }
        if (sql.startsWith('INSERT INTO room_categories')) {
          txDb.roomCategories.push(601);
          return { rows: [{ id: 601 }] };
        }
        if (sql.startsWith('INSERT INTO room_types')) {
          txDb.roomTypes.push(701);
          return { rows: [{ id: 701 }] };
        }
        if (sql.startsWith('INSERT INTO rate_plans')) {
          txDb.ratePlans.push(801);
          return { rows: [{ id: 801 }] };
        }
        if (sql.startsWith('INSERT INTO rooms')) {
          roomCounter += 1;
          txDb.rooms.push(roomCounter);
          return { rows: [{ id: roomCounter }] };
        }
        if (sql.startsWith('INSERT INTO availability_dates')) {
          txDb.availabilityDates.push(1);
          return { rows: [], rowCount: 281 };
        }
        return { rows: [], rowCount: 1 };
      },
      { asPool: true }
    );

    await assert.rejects(
      () =>
        createCanonicalMultiRoomFixture(mockPool, {
          runId: `fail-${injectionStep}`,
          roomCount: 3,
          failureInjectionStep: injectionStep
        }),
      (err) => err && err.code === 'FIXTURE_SETUP_INJECTED_FAILURE' && err.step === injectionStep
    );

    assert.deepEqual(
      committedDb,
      {
        properties: [],
        roomCategories: [],
        roomTypes: [],
        ratePlans: [],
        rooms: [],
        availabilityDates: []
      },
      `Failure at ${injectionStep} must ROLLBACK and leave zero partial rows in committed state`
    );
    assert.equal(mockPool.clients[0].released, true, `Client must be released after ${injectionStep} failure`);
  }

  // Successful multi-room creation + cleanup with tracked idempotency keys
  let roomSeq = 900;
  const successPool = createSchemaValidatedClient(
    (sql) => {
      if (sql.startsWith('INSERT INTO properties')) return { rows: [{ id: 501 }] };
      if (sql.startsWith('INSERT INTO room_categories')) return { rows: [{ id: 601 }] };
      if (sql.startsWith('INSERT INTO room_types')) return { rows: [{ id: 701 }] };
      if (sql.startsWith('INSERT INTO rate_plans')) return { rows: [{ id: 801 }] };
      if (sql.startsWith('INSERT INTO rooms')) {
        roomSeq += 1;
        return { rows: [{ id: roomSeq }] };
      }
      return { rows: [], rowCount: 1 };
    },
    { asPool: true }
  );

  const fixture = await createCanonicalMultiRoomFixture(successPool, {
    runId: 'BC-UNIT',
    roomCount: 3,
    baseRate: 150000
  });
  assert.equal(fixture.propertyId, 501);
  assert.deepEqual(fixture.roomIds, [901, 902, 903]);
  fixture.trackedIdempotencyKeys.push('booking-idem-key-1');

  const cleanupPool = createSchemaValidatedClient(null, { asPool: true });
  await cleanupCanonicalMultiRoomFixture(cleanupPool, fixture);
  const idemDeleteQuery = cleanupPool.queries.find((q) =>
    q.sql.startsWith('DELETE FROM idempotency_keys WHERE key = ANY($1::text[])')
  );
  assert.ok(idemDeleteQuery, 'cleanupCanonicalMultiRoomFixture must delete tracked idempotency keys by key');
  const expectedKeys = buildTrackedIdempotencyCacheKeys(501, ['booking-idem-key-1']);
  assert.deepEqual(idemDeleteQuery.params[0], expectedKeys);
}

async function testEvidenceFileDeletionOnlyAfterCommitAndRollbackSafety() {
  // 1. Success order: plan inside transaction -> COMMIT -> flushEvidenceFiles deletes files AFTER COMMIT
  const eventTimeline = [];
  const diskFiles = new Set(['evidences/2026/11/res_301_receipt.png', 'evidences/2026/11/tracker_only.png']);
  const paymentTracker = {
    evidenceFilePaths: ['evidences/2026/11/tracker_only.png'],
    records: []
  };

  const txClient = createSchemaValidatedClient((sql) => {
    eventTimeline.push(`SQL:${sql.split(' ').slice(0, 4).join(' ')}`);
    if (sql.startsWith('SELECT DISTINCT rg.guest_id')) {
      return { rows: [{ guest_id: 60, guest_name: 'RUN-COMMIT Guest' }] };
    }
    if (sql.startsWith('SELECT storage_key FROM payment_evidences')) {
      return { rows: [{ storage_key: 'evidences/2026/11/res_301_receipt.png' }] };
    }
    if (sql.startsWith('SELECT id FROM payment_transactions')) {
      return { rows: [{ id: 777 }] };
    }
    if (sql.includes('FROM guests g')) {
      return { rows: [{ id: 60, full_name: 'RUN-COMMIT Guest', created_property_id: 3 }] };
    }
    return { rows: [], rowCount: 1 };
  });

  await txClient.query('BEGIN');
  const plan = await cleanupReservationDependencyTree(txClient, {
    reservationIds: [301],
    bookingIds: [201],
    correlationIds: ['RUN-COMMIT-1'],
    baselineMaxGuestId: 50,
    ownedGuestNamePrefixes: ['RUN-COMMIT'],
    paymentTracker,
    deleteEvidenceFileFn: async (key) => {
      eventTimeline.push(`FILE_DELETE:${key}`);
      diskFiles.delete(key);
    }
  });

  // Before COMMIT, files MUST still exist on disk!
  assert.equal(diskFiles.size, 2, 'Evidence files must NOT be deleted before DB COMMIT');
  assert.equal(
    eventTimeline.some((e) => e.startsWith('FILE_DELETE:')),
    false,
    'No file deletion may occur before COMMIT'
  );

  await txClient.query('COMMIT');
  await plan.flushEvidenceFiles();

  assert.equal(diskFiles.size, 0, 'Evidence files must be deleted after DB COMMIT succeeds');
  const commitIdx = eventTimeline.indexOf('SQL:COMMIT');
  const firstFileDeleteIdx = eventTimeline.findIndex((e) => e.startsWith('FILE_DELETE:'));
  assert.ok(commitIdx > 0 && firstFileDeleteIdx > commitIdx, 'File deletion must happen strictly after SQL:COMMIT');

  // 2. Rollback with failure injection: SQL fails before COMMIT -> ROLLBACK -> files remain on disk
  const rollbackFiles = new Set(['evidences/2026/11/rollback_keep.png']);
  const rbClient = createSchemaValidatedClient((sql) => {
    if (sql.startsWith('SELECT storage_key FROM payment_evidences')) {
      return { rows: [{ storage_key: 'evidences/2026/11/rollback_keep.png' }] };
    }
    return { rows: [], rowCount: 1 };
  });

  await rbClient.query('BEGIN');
  await assert.rejects(
    async () => {
      const rbPlan = await cleanupReservationDependencyTree(rbClient, {
        reservationIds: [302],
        baselineMaxGuestId: 50,
        ownedGuestNamePrefixes: ['RUN-RB'],
        failureInjectionStep: 'after_payment_evidences_delete',
        deleteEvidenceFileFn: async (key) => {
          rollbackFiles.delete(key);
        }
      });
      await rbClient.query('COMMIT');
      await rbPlan.flushEvidenceFiles();
    },
    (err) => err && err.code === 'FIXTURE_SETUP_INJECTED_FAILURE'
  );
  await rbClient.query('ROLLBACK');
  assert.equal(
    rollbackFiles.has('evidences/2026/11/rollback_keep.png'),
    true,
    'Evidence file must be retained on disk when DB transaction rolls back'
  );

  // 3. Post-commit file deletion failure reports retryableStorageKeys without hiding the error
  await assert.rejects(
    () =>
      executeTrackedEvidenceFileDeletion(['evidences/ok.png', 'evidences/locked.png'], {
        deleteEvidenceFileFn: async (key) => {
          if (key === 'evidences/locked.png') {
            throw new Error('EBUSY: file locked');
          }
        }
      }),
    (err) =>
      err &&
      err.code === 'EVIDENCE_FILE_CLEANUP_FAILED' &&
      Array.isArray(err.retryableStorageKeys) &&
      err.retryableStorageKeys.length === 1 &&
      err.retryableStorageKeys[0] === 'evidences/locked.png'
  );
}

async function testCleanupOwnedGuestRowsStrictOwnershipAndFloorGuard() {
  // 1. Reviewer probe: guest 50 named UNRELATED with floor=49 and no tracker must NOT be deleted
  const probeClient1 = createSchemaValidatedClient((sql) => {
    if (sql.includes('FROM guests g')) {
      return { rows: [{ id: 50, full_name: 'UNRELATED', created_property_id: 3 }] };
    }
    return { rows: [] };
  });
  const deletedProbe1 = await cleanupOwnedGuestRows(probeClient1, [50], {
    baselineMaxGuestId: 49
  });
  assert.deepEqual(deletedProbe1, [], 'Must reject guest 50 above floor when no run-owned tracker is supplied');
  assert.equal(
    probeClient1.queries.some((q) => q.sql.startsWith('DELETE FROM guests')),
    false
  );

  // 2. Guest 50 named UNRELATED even with ownedGuestIds=[50] must NOT be deleted because name does not match run
  const probeClient2 = createSchemaValidatedClient((sql) => {
    if (sql.includes('FROM guests g')) {
      return { rows: [{ id: 50, full_name: 'UNRELATED', created_property_id: 3 }] };
    }
    return { rows: [] };
  });
  const deletedProbe2 = await cleanupOwnedGuestRows(probeClient2, [50], {
    baselineMaxGuestId: 49,
    ownedGuestIds: [50],
    ownedGuestNamePrefixes: ['RUN-2026']
  });
  assert.deepEqual(deletedProbe2, [], 'Must reject guest 50 named UNRELATED even when ID is in ownedGuestIds');

  // 3. Baseline/reused guest at or below floor (id=30 <= floor=49) must NEVER be deleted even if in ownedGuestIds
  const probeClient3 = createSchemaValidatedClient((sql) => {
    if (sql.includes('FROM guests g')) {
      return { rows: [{ id: 30, full_name: 'RUN-2026 Reused Guest', created_property_id: 3 }] };
    }
    return { rows: [] };
  });
  const deletedProbe3 = await cleanupOwnedGuestRows(probeClient3, [30], {
    baselineMaxGuestId: 49,
    ownedGuestIds: [30],
    ownedGuestNamePrefixes: ['RUN-2026']
  });
  assert.deepEqual(deletedProbe3, [], 'Must never delete guest at or below baselineMaxGuestId floor');

  // 4. Substring-only match ('Other Guest RUN-2026') must NOT be deleted (must startWith prefix or match exact tracked reservation guest_name)
  const probeClient4 = createSchemaValidatedClient((sql) => {
    if (sql.includes('FROM guests g')) {
      return {
        rows: [
          { id: 51, full_name: 'Other Guest RUN-2026', created_property_id: 3 },
          { id: 52, full_name: 'RUN-2026 Owned Guest', created_property_id: 3 },
          { id: 53, full_name: 'Booked Exclusion', created_property_id: 3 }
        ]
      };
    }
    return { rows: [] };
  });
  const deletedProbe4 = await cleanupOwnedGuestRows(probeClient4, [51, 52, 53], {
    baselineMaxGuestId: 49,
    ownedGuestIds: [51, 52, 53],
    ownedGuestNamePrefixes: ['RUN-2026'],
    ownedGuestNames: ['Booked Exclusion']
  });
  assert.deepEqual(deletedProbe4, [52, 53], 'Only strict-prefix or exact-tracked-name guests above floor in ownedGuestIds may be deleted');
}

async function testSyntheticEvidenceAndFolioSettlement() {
  const file = createSyntheticPngEvidenceFile('unit-receipt.png');
  assert.equal(file.mimetype, 'image/png');
  assert.equal(file.originalname, 'unit-receipt.png');
  assert.equal(file.size, Buffer.from(SYNTHETIC_PNG_BASE64, 'base64').length);
  assert.equal(file.buffer.subarray(0, 4).toString('hex'), '89504e47');

  assert.equal(isSellableReadyRoomStatus('Ready'), true);
  assert.equal(isSellableReadyRoomStatus('VACANT_CLEAN'), true);
  assert.equal(isSellableReadyRoomStatus('OUT_OF_ORDER'), false);

  const tracker = [];
  const fakePool = createSchemaValidatedClient((sql) => {
    if (sql.includes('FROM reservations r')) {
      return {
        rows: [
          {
            id: 301,
            booking_id: 201,
            total_price: 500000,
            amount_paid: 0,
            applied_deposit: 0,
            remaining_balance: 500000,
            payment_status: 'UNPAID',
            property_id: 3,
            payment_responsibility: 'HOTEL_COLLECT'
          }
        ]
      };
    }
    return { rows: [] };
  });

  const settled = await settleCollectibleFolioForCheckout(fakePool, {
    reservationId: 301,
    actor: { userId: 7, fullName: 'Platform Super Admin', roleName: 'Super Admin' },
    paymentTracker: tracker,
    calculateCollectibleFn: async () => ({
      hotel_collectible_remaining_balance: 500000
    }),
    createPaymentFn: async (_pool, input) => ({
      payment: { id: 910, amount: input.amount },
      evidence: { id: 410, storage_key: 'evidences/2026/11/res_301_synthetic.png' }
    })
  });
  assert.equal(settled.settled, true);
  assert.equal(settled.amount, 500000);
  assert.equal(tracker.length, 1);

  const floorClient = createSchemaValidatedClient(() => ({ rows: [{ max_id: 49 }] }));
  const floor = await captureBaselineGuestFloor(floorClient);
  assert.equal(floor, 49);

  let cleanupCalled = false;
  await assert.rejects(
    () =>
      runWithManagedFixture({
        execute: async () => {
          throw new Error('primary test failure');
        },
        cleanup: async () => {
          cleanupCalled = true;
          throw new Error('secondary cleanup failure');
        }
      }),
    (err) =>
      err.message.includes('primary test failure') &&
      err.message.includes('Cleanup also failed: secondary cleanup failure') &&
      Boolean(err.cleanupError)
  );
  assert.equal(cleanupCalled, true);
}

async function testR2PropertyCodeAndRoomNumberParameterLengthBounds() {
  // 1. Validator must reject overlong bound parameters on INSERT INTO properties / rooms with 22001
  assert.throws(
    () =>
      validateSqlAgainstSchema(
        `INSERT INTO properties (name, property_code, timezone, currency, address, is_active)
         VALUES ($1, $2, 'Asia/Jakarta', 'IDR', 'Canonical multi-room test fixture', TRUE)
         RETURNING id`,
        AUTHORITATIVE_SCHEMA_COLUMNS,
        ['Fixture Property R1', 'F1234ABC'],
        AUTHORITATIVE_COLUMN_MAX_LENGTHS
      ),
    (err) => err && err.code === '22001' && err.table === 'properties' && err.column === 'property_code' && err.maxLength === 6
  );

  assert.throws(
    () =>
      validateSqlAgainstSchema(
        `INSERT INTO rooms (property_id, room_type_id, room_number, name, status, is_active)
         VALUES ($1, $2, $3, $4, 'VACANT_CLEAN', TRUE)
         RETURNING id`,
        AUTHORITATIVE_SCHEMA_COLUMNS,
        [501, 701, 'FX-1234ABC-1', 'FixtureType'],
        AUTHORITATIVE_COLUMN_MAX_LENGTHS
      ),
    (err) => err && err.code === '22001' && err.table === 'rooms' && err.column === 'room_number' && err.maxLength === 10
  );

  // 2. Generator produces <= 6 char propertyCode and 5 char shortCode across short, empty, and 250-char runIds
  const runIdSamples = [
    '',
    'A',
    'BC-1794435000000-4f6a93',
    'AVAILREG-1794435000000-abcdef',
    `VERY-LONG-RUN-ID-${'X'.repeat(240)}-998877`
  ];
  for (const sample of runIdSamples) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const { shortCode, propertyCode } = generateFixturePropertyCode(sample, attempt, `ent-${attempt}`);
      assert.equal(shortCode.length, 5, `shortCode "${shortCode}" must be 5 chars`);
      assert.match(shortCode, /^[A-Z0-9]{5}$/);
      assert.ok(
        propertyCode.length <= FIXTURE_PROPERTY_CODE_MAX_LENGTH,
        `propertyCode "${propertyCode}" exceeds ${FIXTURE_PROPERTY_CODE_MAX_LENGTH}`
      );
      assert.equal(propertyCode.length, 6);
    }
  }

  // 3. Long runId (250 chars) in createCanonicalMultiRoomFixture binds valid parameter lengths on every INSERT
  let roomSeq = 1000;
  let collisionCounter = 0;
  const longRunPool = createSchemaValidatedClient(
    (sql) => {
      if (sql.startsWith('SELECT id FROM properties WHERE UPPER(TRIM(property_code)) = $1')) {
        collisionCounter += 1;
        // Simulate 2 collisions followed by a free code on attempt 3
        if (collisionCounter <= 2) {
          return { rows: [{ id: 100 + collisionCounter }] };
        }
        return { rows: [] };
      }
      if (sql.startsWith('INSERT INTO properties')) return { rows: [{ id: 555 }] };
      if (sql.startsWith('INSERT INTO room_categories')) return { rows: [{ id: 655 }] };
      if (sql.startsWith('INSERT INTO room_types')) return { rows: [{ id: 755 }] };
      if (sql.startsWith('INSERT INTO rate_plans')) return { rows: [{ id: 855 }] };
      if (sql.startsWith('INSERT INTO rooms')) {
        roomSeq += 1;
        return { rows: [{ id: roomSeq }] };
      }
      return { rows: [], rowCount: 1 };
    },
    { asPool: true }
  );

  const longRunId = `SUITE01-LONG-RUN-${'Z'.repeat(220)}-END42`;
  const created = await createCanonicalMultiRoomFixture(longRunPool, {
    runId: longRunId,
    roomCount: 3,
    maxPropertyCodeAttempts: 5,
    entropyGenerator: (attempt) => `fixed-seed-${attempt}`
  });
  assert.equal(collisionCounter, 3, 'Should retry until 3rd attempt succeeds');
  assert.ok(created.propertyCode.length <= 6);

  const propInsert = longRunPool.queries.find((q) => q.sql.startsWith('INSERT INTO properties'));
  assert.ok(propInsert, 'INSERT INTO properties must be executed');
  assert.ok(propInsert.params[0].length <= 150, 'properties.name parameter must be <= 150 chars');
  assert.ok(propInsert.params[1].length <= 6, `properties.property_code parameter "${propInsert.params[1]}" must be <= 6 chars`);

  const roomInserts = longRunPool.queries.filter((q) => q.sql.startsWith('INSERT INTO rooms'));
  assert.equal(roomInserts.length, 3);
  for (const ri of roomInserts) {
    assert.ok(ri.params[2].length <= FIXTURE_ROOM_NUMBER_MAX_LENGTH, `rooms.room_number "${ri.params[2]}" must be <= 10 chars`);
    assert.ok(ri.params[3].length <= 100, 'rooms.name parameter must be <= 100 chars');
  }

  // 4. Bounded collision exhaustion throws FIXTURE_PROPERTY_CODE_COLLISION_EXHAUSTED and rolls back cleanly
  const alwaysCollidePool = createSchemaValidatedClient(
    (sql) => {
      if (sql.startsWith('SELECT id FROM properties WHERE UPPER(TRIM(property_code)) = $1')) {
        return { rows: [{ id: 1 }] };
      }
      return { rows: [] };
    },
    { asPool: true }
  );
  await assert.rejects(
    () =>
      createCanonicalMultiRoomFixture(alwaysCollidePool, {
        runId: 'COLLIDE-EXHAUST',
        roomCount: 3,
        maxPropertyCodeAttempts: 4
      }),
    (err) => err && err.code === 'FIXTURE_PROPERTY_CODE_COLLISION_EXHAUSTED' && err.maxPropertyCodeAttempts === 4
  );
  assert.equal(
    alwaysCollidePool.queries.filter((q) => q.sql.startsWith('SELECT id FROM properties')).length,
    4,
    'Collision retry must stop at maxPropertyCodeAttempts=4'
  );
  assert.equal(alwaysCollidePool.queries.some((q) => q.sql === 'ROLLBACK'), true);
}

async function testR2SequenceProvisioningPolicyAndGuards() {
  assert.deepEqual(PROVISIONED_SEQUENCE_TABLE_ALLOWLIST, ['public.roles']);

  // 1. Desynced roles_id_seq (last_value=2, is_called=true, maxId=6) advances to setval(6, true) -> next=7
  const planDesync = planSequenceFloorNormalization({
    table: 'public.roles',
    sequenceName: 'public.roles_id_seq',
    rowCount: 6,
    maxId: 6,
    lastValue: 2,
    isCalled: true,
    incrementBy: 1,
    minValue: 1
  });
  assert.equal(planDesync.shouldUpdate, true);
  assert.equal(planDesync.currentNextValue, 3);
  assert.equal(planDesync.setvalValue, 6);
  assert.equal(planDesync.setvalIsCalled, true);
  assert.equal(planDesync.expectedNextValueAfter, 7);
  assert.equal(planDesync.reason, 'SEQUENCE_BEHIND_MAX_ID');

  // 2. Sequence already ahead of MAX(id) (e.g. users_id_seq: maxId=66, lastValue=78, isCalled=true) is NEVER lowered
  const planAhead = planSequenceFloorNormalization({
    table: 'public.roles',
    sequenceName: 'public.roles_id_seq',
    rowCount: 6,
    maxId: 66,
    lastValue: 78,
    isCalled: true,
    incrementBy: 1,
    minValue: 1
  });
  assert.equal(planAhead.shouldUpdate, false);
  assert.equal(planAhead.setvalValue, null);
  assert.equal(planAhead.expectedNextValueAfter, 79);
  assert.equal(planAhead.reason, 'ALREADY_AHEAD_OR_ALIGNED');

  // 3. Account for is_called=false: lastValue=6, isCalled=false -> next value is 6 <= maxId=6 -> MUST update!
  const planIsCalledFalseCollision = planSequenceFloorNormalization({
    table: 'public.roles',
    sequenceName: 'public.roles_id_seq',
    rowCount: 6,
    maxId: 6,
    lastValue: 6,
    isCalled: false,
    incrementBy: 1,
    minValue: 1
  });
  assert.equal(planIsCalledFalseCollision.currentNextValue, 6);
  assert.equal(planIsCalledFalseCollision.shouldUpdate, true);
  assert.equal(planIsCalledFalseCollision.setvalValue, 6);
  assert.equal(planIsCalledFalseCollision.setvalIsCalled, true);
  assert.equal(planIsCalledFalseCollision.expectedNextValueAfter, 7);

  // When lastValue=7, isCalled=false -> next value is 7 > maxId=6 -> already safe, do not touch
  const planIsCalledFalseSafe = planSequenceFloorNormalization({
    table: 'public.roles',
    sequenceName: 'public.roles_id_seq',
    rowCount: 6,
    maxId: 6,
    lastValue: 7,
    isCalled: false,
    incrementBy: 1,
    minValue: 1
  });
  assert.equal(planIsCalledFalseSafe.currentNextValue, 7);
  assert.equal(planIsCalledFalseSafe.shouldUpdate, false);

  // 4. Empty table (rowCount=0, maxId=null, lastValue=1, isCalled=false) -> safe, no update
  const planEmptySafe = planSequenceFloorNormalization({
    table: 'public.roles',
    sequenceName: 'public.roles_id_seq',
    rowCount: 0,
    maxId: null,
    lastValue: 1,
    isCalled: false,
    incrementBy: 1,
    minValue: 1
  });
  assert.equal(planEmptySafe.shouldUpdate, false);
  assert.equal(planEmptySafe.expectedNextValueAfter, 1);
  assert.equal(planEmptySafe.reason, 'ALREADY_SAFE_EMPTY_TABLE');

  // 5. Reject non-allowlisted tables and missing catalog sequence names
  assert.throws(
    () =>
      planSequenceFloorNormalization({
        table: 'public.users',
        sequenceName: 'public.users_id_seq',
        rowCount: 2,
        maxId: 66,
        lastValue: 78,
        isCalled: true
      }),
    (err) => err && err.code === 'SEQUENCE_TABLE_NOT_ALLOWLISTED'
  );

  assert.throws(
    () =>
      planSequenceFloorNormalization({
        table: 'public.roles',
        sequenceName: '',
        rowCount: 6,
        maxId: 6,
        lastValue: 2,
        isCalled: true
      }),
    (err) => err && err.code === 'SEQUENCE_CATALOG_NAME_REQUIRED'
  );

  // 6. provisionCloneSequences refuses _base template database and busy clones
  const baseTemplateClient = createSchemaValidatedClient((sql) => {
    if (sql.startsWith('SELECT current_database()')) {
      return {
        rows: [
          {
            current_database: 'oak_qbl_261112_090000_aabbcc_base',
            current_user: 'oak_qbl_261112_090000_aabbcc_r',
            session_user: 'oak_qbl_261112_090000_aabbcc_r'
          }
        ]
      };
    }
    return { rows: [] };
  });
  await assert.rejects(
    () =>
      provisionCloneSequences(baseTemplateClient, {
        env: {
          DB_NAME: 'oak_qbl_261112_090000_aabbcc_base',
          PGDATABASE: 'oak_qbl_261112_090000_aabbcc_base',
          DB_USER: 'oak_qbl_261112_090000_aabbcc_r',
          PGUSER: 'oak_qbl_261112_090000_aabbcc_r'
        }
      }),
    (err) => err && err.code === 'SEQUENCE_PROVISION_NOT_SUITE_CLONE'
  );

  const busyCloneClient = createSchemaValidatedClient((sql) => {
    if (sql.startsWith('SELECT current_database()')) {
      return {
        rows: [
          {
            current_database: 'oak_qbl_261112_090000_aabbcc_03',
            current_user: 'oak_qbl_261112_090000_aabbcc_r',
            session_user: 'oak_qbl_261112_090000_aabbcc_r'
          }
        ]
      };
    }
    if (sql.includes('FROM pg_stat_activity')) {
      return { rows: [{ other_backends: 2 }] };
    }
    return { rows: [] };
  });
  await assert.rejects(
    () =>
      provisionCloneSequences(busyCloneClient, {
        env: {
          DB_NAME: 'oak_qbl_261112_090000_aabbcc_03',
          PGDATABASE: 'oak_qbl_261112_090000_aabbcc_03',
          DB_USER: 'oak_qbl_261112_090000_aabbcc_r',
          PGUSER: 'oak_qbl_261112_090000_aabbcc_r'
        }
      }),
    (err) => err && err.code === 'SEQUENCE_PROVISION_CLONE_BUSY' && err.otherBackends === 2
  );

  // 7. Full provisionCloneSequences execution on fresh clone normalizes roles_id_seq and observes role_permissions/users read-only
  let rolesSeqState = { last_value: 2, is_called: true };
  const freshCloneClient = createSchemaValidatedClient((sql, params) => {
    if (sql.startsWith('SELECT current_database()')) {
      return {
        rows: [
          {
            current_database: 'oak_qbl_261112_090000_aabbcc_03',
            current_user: 'oak_qbl_261112_090000_aabbcc_r',
            session_user: 'oak_qbl_261112_090000_aabbcc_r'
          }
        ]
      };
    }
    if (sql.includes('FROM pg_stat_activity')) {
      return { rows: [{ other_backends: 0 }] };
    }
    if (sql.startsWith('SELECT pg_get_serial_sequence')) {
      const tbl = params[0];
      if (tbl === 'public.roles') return { rows: [{ seq_name: 'public.roles_id_seq' }] };
      if (tbl === 'public.role_permissions') return { rows: [{ seq_name: 'public.role_permissions_id_seq1' }] };
      if (tbl === 'public.users') return { rows: [{ seq_name: 'public.users_id_seq' }] };
    }
    if (sql.includes('FROM public.roles_id_seq')) {
      return {
        rows: [
          {
            row_count: 6,
            max_id: 6,
            last_value: rolesSeqState.last_value,
            is_called: rolesSeqState.is_called,
            increment_by: 1,
            min_value: 1
          }
        ]
      };
    }
    if (sql.startsWith('SELECT setval($1::regclass, $2::bigint, $3::boolean)')) {
      assert.equal(params[0], 'public.roles_id_seq');
      rolesSeqState = { last_value: Number(params[1]), is_called: Boolean(params[2]) };
      return { rows: [{ setval_result: rolesSeqState.last_value }] };
    }
    if (sql.includes('FROM public.role_permissions_id_seq1')) {
      return {
        rows: [{ row_count: 24, max_id: 35, last_value: 35, is_called: true, increment_by: 1, min_value: 1 }]
      };
    }
    if (sql.includes('FROM public.users_id_seq')) {
      return {
        rows: [{ row_count: 2, max_id: 66, last_value: 78, is_called: true, increment_by: 1, min_value: 1 }]
      };
    }
    return { rows: [] };
  });

  const provReport = await provisionCloneSequences(freshCloneClient, {
    env: {
      DB_NAME: 'oak_qbl_261112_090000_aabbcc_03',
      PGDATABASE: 'oak_qbl_261112_090000_aabbcc_03',
      DB_USER: 'oak_qbl_261112_090000_aabbcc_r',
      PGUSER: 'oak_qbl_261112_090000_aabbcc_r'
    }
  });
  assert.equal(provReport.provisioned.length, 1);
  assert.equal(provReport.provisioned[0].table, 'public.roles');
  assert.equal(provReport.provisioned[0].modified, true);
  assert.equal(provReport.provisioned[0].before.nextValue, 3);
  assert.equal(provReport.provisioned[0].after.nextValue, 7);
  assert.equal(provReport.provisioned[0].boundaryVerified, true);
  assert.equal(provReport.observedReadOnly.length, 2);
  assert.equal(provReport.observedReadOnly.every((o) => o.modified === false && o.inSync === true), true);

  // Verify createFrontOfficeFixtureActor does NOT contain any hidden setval
  const helperSrc = fs.readFileSync(path.join(__dirname, 'legacy_integration_fixture_support.js'), 'utf8');
  const foFnSlice = helperSrc.slice(
    helperSrc.indexOf('async function createFrontOfficeFixtureActor'),
    helperSrc.indexOf('async function cleanupFrontOfficeFixtureActor')
  );
  assert.equal(/setval/i.test(foFnSlice), false, 'createFrontOfficeFixtureActor must not contain hidden setval');
}

async function testR2Suite04AndSuite07FixtureContracts() {
  // Verify Suite 07 (availability_regression_test.js) provisions isolated createCanonicalMultiRoomFixture with [-5, 300]
  const availSrc = fs.readFileSync(path.join(__dirname, 'availability_regression_test.js'), 'utf8');
  assert.match(availSrc, /createCanonicalMultiRoomFixture\s*\(\s*pool\s*,/);
  assert.match(availSrc, /startOffset\s*:\s*-5/);
  assert.match(availSrc, /endOffset\s*:\s*300/);
  assert.match(availSrc, /cleanupCanonicalMultiRoomFixture\s*\(\s*pool\s*,\s*roomFixture\s*\)/);

  // Verify Suite 04 (reservation_stay_dates_test.js) settles collectible folio before positive setup check-ins and before checkout
  const stayDatesSrc = fs.readFileSync(path.join(__dirname, 'reservation_stay_dates_test.js'), 'utf8');
  const checkinPrepMatches = [...stayDatesSrc.matchAll(/await\s+prepareReservationForPositiveCheckin\s*\(\s*pool\s*,/g)];
  const checkoutPrepMatches = [...stayDatesSrc.matchAll(/await\s+prepareReservationForPositiveCheckout\s*\(\s*pool\s*,/g)];
  assert.equal(
    checkinPrepMatches.length + checkoutPrepMatches.length,
    8,
    `Expected 8 positive checkin/checkout preparation calls in reservation_stay_dates_test.js (7 positive setup check-ins + 1 pre-checkout), got ${checkinPrepMatches.length + checkoutPrepMatches.length}`
  );
  assert.equal(checkinPrepMatches.length, 7, 'Expected 7 prepareReservationForPositiveCheckin calls in reservation_stay_dates_test.js');
  assert.equal(checkoutPrepMatches.length, 1, 'Expected 1 prepareReservationForPositiveCheckout call in reservation_stay_dates_test.js');
  const overlapSrc = fs.readFileSync(path.join(__dirname, 'room_overlap_test.js'), 'utf8');
  assert.equal([...overlapSrc.matchAll(/await\s+prepareReservationForPositiveCheckin\s*\(\s*pool\s*,/g)].length, 2);
  assert.equal([...overlapSrc.matchAll(/await\s+prepareReservationForPositiveCheckout\s*\(\s*pool\s*,/g)].length, 1);
  const rm1bSrc = fs.readFileSync(path.join(__dirname, 'rm1b_canonical_identity_test.js'), 'utf8');
  assert.equal([...rm1bSrc.matchAll(/await\s+prepareReservationForPositiveCheckin\s*\(\s*pool\s*,/g)].length, 1);
  assert.equal([...rm1bSrc.matchAll(/await\s+prepareReservationForPositiveCheckout\s*\(\s*pool\s*,/g)].length, 1);
}

async function testR3TrackedCorrelationCleanupFailurePathAndDeduplication() {
  // 1. Failure-path simulation matching Suite 01 callsite:
  //    - Correlation ID is tracked BEFORE the mutation request executes.
  //    - POST unexpectedly returns 201 (persisting booking 89 + reservation 97 on room 65 + ledger reserved_qty=1 + evidence file).
  //    - Subsequent assertion throws immediately.
  //    - Final suite cleanup STILL receives the correlation ID, cleans reservation/booking/ledger/evidence (after COMMIT)
  //      BEFORE cleanupCanonicalMultiRoomFixture deletes rooms/properties (preventing reservations_room_id_fkey 23503).
  const tracker = createCorrelationCleanupTracker();
  const executionTimeline = [];
  const activeReservationsByCorr = new Map();
  const ledgerReservedByTypeDate = new Map([['10|2028-01-16', 0]]);
  const diskEvidenceFiles = new Set(['evidences/2026/11/unexpected_201_receipt.png']);

  const mockRoomFixture = {
    propertyId: 10,
    roomCategoryId: 20,
    roomTypeId: 30,
    ratePlanId: 40,
    roomIds: [65, 66, 67],
    roomCount: 3,
    trackedIdempotencyKeys: []
  };

  const mockPool = createSchemaValidatedClient(
    (sql, params) => {
      executionTimeline.push(`SQL:${sql.split(' ').slice(0, 4).join(' ')}`);
      if (sql.startsWith('SELECT storage_key FROM payment_evidences')) {
        return { rows: [{ storage_key: 'evidences/2026/11/unexpected_201_receipt.png' }] };
      }
      if (sql.startsWith('DELETE FROM rooms WHERE id = ANY')) {
        if (activeReservationsByCorr.size > 0) {
          const fkErr = new Error(
            'update or delete on table "rooms" violates foreign key constraint "reservations_room_id_fkey" on table "reservations"'
          );
          fkErr.code = '23503';
          throw fkErr;
        }
      }
      return { rows: [], rowCount: 1 };
    },
    { asPool: true }
  );

  async function simulatedCleanupCorrelation(correlationId) {
    executionTimeline.push(`CLEANUP_CORR_START:${correlationId}`);
    const client = await mockPool.connect();
    try {
      await client.query('BEGIN');
      const created = activeReservationsByCorr.get(correlationId);
      let cleanupPlan = null;
      if (created) {
        const prevQty = ledgerReservedByTypeDate.get('10|2028-01-16') || 0;
        ledgerReservedByTypeDate.set('10|2028-01-16', Math.max(0, prevQty - 1));
        cleanupPlan = await cleanupReservationDependencyTree(client, {
          reservationIds: [created.reservationId],
          bookingIds: [created.bookingId],
          correlationIds: [correlationId],
          propertyId: mockRoomFixture.propertyId,
          baselineMaxGuestId: 50,
          ownedGuestNamePrefixes: ['BOOKING-'],
          deleteEvidenceFileFn: async (key) => {
            executionTimeline.push(`EVIDENCE_FILE_DELETE:${key}`);
            diskEvidenceFiles.delete(key);
          }
        });
        activeReservationsByCorr.delete(correlationId);
      }
      await client.query('DELETE FROM reservations WHERE correlation_id = $1', [correlationId]);
      await client.query('DELETE FROM bookings WHERE correlation_id = $1', [correlationId]);
      await client.query('COMMIT');
      if (cleanupPlan) {
        assert.equal(
          diskEvidenceFiles.has('evidences/2026/11/unexpected_201_receipt.png'),
          true,
          'Evidence file must still exist on disk until AFTER COMMIT inside correlation cleanup'
        );
        await cleanupPlan.flushEvidenceFiles();
      }
      executionTimeline.push(`CLEANUP_CORR_DONE:${correlationId}`);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  let mainError = null;
  try {
    const rawCorr = '  BOOKING-UNEXPECTED-201  ';
    tracker.track(rawCorr);
    const response = await executeTrackedMutationRequest({
      tracker,
      correlationId: rawCorr,
      idempotencyKey: 'idem-unexpected-201',
      roomFixture: mockRoomFixture,
      sendRequest: async ({ correlationId, idempotencyKey }) => {
        assert.equal(correlationId, 'BOOKING-UNEXPECTED-201', 'Correlation ID must be normalized before request');
        assert.equal(
          tracker.hasPending('BOOKING-UNEXPECTED-201'),
          true,
          'Correlation ID must be pending in tracker BEFORE sendRequest executes'
        );
        assert.equal(
          mockRoomFixture.trackedIdempotencyKeys.includes('idem-unexpected-201'),
          true,
          'Idempotency key must be tracked BEFORE sendRequest executes'
        );
        executionTimeline.push(`HTTP_POST:${correlationId}:${idempotencyKey}`);
        activeReservationsByCorr.set(correlationId, { bookingId: 89, reservationId: 97, roomId: 65 });
        ledgerReservedByTypeDate.set('10|2028-01-16', 1);
        return {
          status: 201,
          text: '{"status":"SUCCESS"}',
          json: {
            status: 'SUCCESS',
            correlation_id: 'BOOKING-UNEXPECTED-201-RESP',
            data: { booking_id: 89, reservations: [{ id: 97, room_id: 65 }] }
          },
          correlationId
        };
      }
    });

    // Both sent correlationId and response correlation_id are tracked before the assertion below throws
    assert.equal(tracker.hasPending('BOOKING-UNEXPECTED-201'), true);
    assert.equal(tracker.hasPending('BOOKING-UNEXPECTED-201-RESP'), true);

    if (response.status !== 409) {
      throw new Error(`Expected 409 for negative scenario, got ${response.status}`);
    }
  } catch (err) {
    mainError = err;
  }

  await assert.rejects(
    () =>
      runSuiteCleanupWithFixture({
        tracker,
        cleanupCorrelationFn: simulatedCleanupCorrelation,
        roomFixture: mockRoomFixture,
        cleanupFixtureFn: async (fx) => {
          executionTimeline.push('CLEANUP_FIXTURE_START');
          await cleanupCanonicalMultiRoomFixture(mockPool, fx);
          executionTimeline.push('CLEANUP_FIXTURE_DONE');
        },
        mainError
      }),
    (err) => {
      assert.equal(
        err.message,
        'Expected 409 for negative scenario, got 201',
        'Primary assertion error must be preserved without any FK cleanup error'
      );
      return true;
    }
  );

  assert.equal(activeReservationsByCorr.size, 0, 'Unexpected 201 reservation must be cleaned before fixture deletion');
  assert.equal(ledgerReservedByTypeDate.get('10|2028-01-16'), 0, 'Ledger reserved_qty must be restored to 0');
  assert.equal(diskEvidenceFiles.size, 0, 'Evidence file must be deleted after correlation cleanup commit');

  const corrDoneIdx = executionTimeline.indexOf('CLEANUP_CORR_DONE:BOOKING-UNEXPECTED-201');
  const fixtureStartIdx = executionTimeline.indexOf('CLEANUP_FIXTURE_START');
  const evidenceDeleteIdx = executionTimeline.indexOf('EVIDENCE_FILE_DELETE:evidences/2026/11/unexpected_201_receipt.png');
  assert.ok(corrDoneIdx >= 0 && fixtureStartIdx > corrDoneIdx, 'Correlation cleanup must finish BEFORE fixture room/property deletion starts');
  assert.ok(evidenceDeleteIdx > 0 && evidenceDeleteIdx < fixtureStartIdx, 'Evidence file deletion must occur after correlation commit and before fixture completion');

  // 2. Deduplication: cleaning the same correlation ID twice without a new request must be a no-op on the second call
  const dedupTracker = createCorrelationCleanupTracker();
  dedupTracker.track('CORR-DEDUP-1');
  dedupTracker.track('CORR-DEDUP-1');
  assert.deepEqual(dedupTracker.listTracked(), ['CORR-DEDUP-1']);
  assert.deepEqual(dedupTracker.listPending(), ['CORR-DEDUP-1']);

  let ledgerDecrementCalls = 0;
  const firstClean = await dedupTracker.cleanupOne('CORR-DEDUP-1', async () => {
    ledgerDecrementCalls += 1;
  });
  const secondClean = await dedupTracker.cleanupOne('CORR-DEDUP-1', async () => {
    ledgerDecrementCalls += 1;
  });
  const remainingClean = await dedupTracker.cleanupRemaining(async () => {
    ledgerDecrementCalls += 1;
  });
  assert.equal(firstClean.executed, true);
  assert.equal(secondClean.executed, false);
  assert.equal(secondClean.skippedDeduplicated, true);
  assert.deepEqual(remainingClean.attemptedIds, []);
  assert.equal(ledgerDecrementCalls, 1, 'Deduplicated tracker must never decrement ledger twice for the same correlation');

  // 3. Dual error preservation: when both assertion and cleanup fail, neither error is swallowed
  const dualTracker = createCorrelationCleanupTracker();
  dualTracker.track('CORR-FAIL-CLEANUP');
  await assert.rejects(
    () =>
      runSuiteCleanupWithFixture({
        tracker: dualTracker,
        cleanupCorrelationFn: async () => {
          throw new Error('simulated cleanup DB error');
        },
        roomFixture: null,
        cleanupFixtureFn: null,
        mainError: new Error('primary assertion failure')
      }),
    (err) =>
      err &&
      err.message === 'primary assertion failure | Cleanup also failed: simulated cleanup DB error' &&
      err.cleanupError &&
      err.cleanupError.message === 'simulated cleanup DB error'
  );

  // 4. Verify booking_create_test.js uses createCorrelationCleanupTracker, executeTrackedMutationRequest, and runSuiteCleanupWithFixture
  const bookingTestSrc = fs.readFileSync(path.join(__dirname, 'booking_create_test.js'), 'utf8');
  assert.match(bookingTestSrc, /createCorrelationCleanupTracker\s*\(\s*\)/);
  assert.match(bookingTestSrc, /executeTrackedMutationRequest\s*\(\s*\{/);
  assert.match(bookingTestSrc, /runSuiteCleanupWithFixture\s*\(\s*\{/);
}

async function testR4PositiveCheckinAndCheckoutPreparationAndCleanup() {
  const actor = {
    userId: 10,
    fullName: 'Super Admin Fixture',
    roleName: 'Super Admin'
  };

  // 1. Refuse negative scenarios and CANCELLED reservations
  await assert.rejects(
    () =>
      prepareReservationForPositiveCheckin(
        {},
        { reservationId: 901, propertyId: 1, actor, negativeScenario: true, silent: true }
      ),
    (err) => err && err.code === 'POSITIVE_CHECKIN_HELPER_FORBIDDEN_ON_NEGATIVE_SCENARIO'
  );
  await assert.rejects(
    () =>
      prepareReservationForPositiveCheckout(
        {},
        { reservationId: 901, propertyId: 1, actor, negativeScenario: true, silent: true }
      ),
    (err) => err && err.code === 'POSITIVE_CHECKOUT_HELPER_FORBIDDEN_ON_NEGATIVE_SCENARIO'
  );

  const cancelledPool = createSchemaValidatedClient(
    (sql) => {
      if (sql.startsWith('SELECT r.id, r.booking_id, r.room_id')) {
        return {
          rows: [
            {
              id: 901,
              booking_id: 801,
              room_id: 65,
              status: 'CANCELLED',
              stay_status: 'CANCELLED',
              guest_name: 'Cancelled Guest',
              property_id: 1
            }
          ]
        };
      }
      return { rows: [] };
    },
    { asPool: true }
  );
  await assert.rejects(
    () =>
      prepareReservationForPositiveCheckin(cancelledPool, {
        reservationId: 901,
        propertyId: 1,
        actor,
        paymentTracker: {},
        baselineMaxGuestId: 50,
        baselineMaxCustodyId: 20,
        silent: true
      }),
    (err) => err && err.code === 'POSITIVE_CHECKIN_CANCELLED_FORBIDDEN'
  );

  // 2. Baseline / Reused Guest Non-Mutation + 7-Gate Verification + holdIdentity / returnIdentity + Extend Settlement
  const mutatedGuestIds = [];
  const holdCalls = [];
  const returnCalls = [];
  const settleCalls = [];
  let heldCustodyRow = null;
  let roomStatus = 'VACANT_DIRTY';

  const happyPool = createSchemaValidatedClient(
    (sql, params) => {
      if (sql.startsWith('SELECT r.id, r.booking_id, r.room_id')) {
        return {
          rows: [
            {
              id: 902,
              booking_id: 802,
              room_id: 65,
              status: 'BOOKED',
              stay_status: 'BOOKED',
              guest_name: 'Baseline Reused Guest',
              property_id: 10
            }
          ]
        };
      }
      if (sql.startsWith('SELECT r.id, r.booking_id, r.status, r.stay_status')) {
        return {
          rows: [
            {
              id: 902,
              booking_id: 802,
              status: 'CHECKED_IN',
              stay_status: 'IN_HOUSE',
              property_id: 10
            }
          ]
        };
      }
      if (sql.startsWith('SELECT rg.id AS reservation_guest_id')) {
        // Point to a baseline guest (id = 12 <= baselineMaxGuestId = 50) that is also reused
        return {
          rows: [
            {
              reservation_guest_id: 500,
              guest_id: 12,
              full_name: 'Protected Baseline Guest',
              phone: null,
              identity_type: null,
              identity_number: null,
              identity_storage_key: null,
              has_valid_identity: false,
              created_property_id: 10
            }
          ]
        };
      }
      if (sql.startsWith('SELECT COUNT(*)::int AS other_count FROM reservation_guests')) {
        return { rows: [{ other_count: 2 }] };
      }
      if (sql.startsWith('INSERT INTO guests')) {
        return {
          rows: [
            {
              id: 105,
              full_name: params[0],
              phone: params[2],
              identity_number: params[5],
              identity_storage_key: null,
              has_valid_identity: false,
              created_property_id: params[7]
            }
          ]
        };
      }
      if (sql.startsWith('UPDATE reservation_guests')) {
        return { rowCount: 1, rows: [] };
      }
      if (sql.startsWith('SELECT id, property_id, reservation_id, status, scope FROM identity_custody')) {
        return { rows: heldCustodyRow ? [heldCustodyRow] : [] };
      }
      if (sql.startsWith('SELECT id, status, property_id FROM rooms')) {
        return { rows: [{ id: 65, status: roomStatus, property_id: 10 }] };
      }
      if (sql.startsWith('UPDATE rooms SET status = $1')) {
        roomStatus = params[0];
        return { rowCount: 1, rows: [] };
      }
      return { rows: [] };
    },
    { asPool: true }
  );

  const tracker = ensurePositiveCheckinTrackerState({});
  const services = {
    persistIdentityDocumentFn: async ({ propertyId }) => ({
      storageKey: `identity-documents/property-${propertyId}/2026-11/synth-doc-105.png`,
      mimeType: 'image/png',
      sizeBytes: 68,
      sha256: 'a'.repeat(64),
      originalFilename: 'fixture-identity-guest-105.png'
    }),
    createPendingIdentityDocumentUploadFn: async () => ({
      documentUploadId: '11111111-2222-3333-4444-555555555555'
    }),
    confirmVerifiedIdentityFn: async (_pool, input) => {
      mutatedGuestIds.push(Number(input.guest_id));
      return { guestId: Number(input.guest_id) };
    },
    settleCollectibleFolioForCheckoutFn: async (_pool, opts) => {
      settleCalls.push({ reservationId: opts.reservationId, propertyId: opts.propertyId });
      opts.paymentTracker.evidenceFilePaths.push('payment-evidences/2026-11/10/902/synth-pay-902.png');
      opts.paymentTracker.records.push({
        reservationId: opts.reservationId,
        paymentId: 'pay-902',
        evidenceId: 'ev-902',
        storageKey: 'payment-evidences/2026-11/10/902/synth-pay-902.png'
      });
      return { settled: true, amount: 300000 };
    },
    holdIdentityFn: async (_pool, input) => {
      holdCalls.push(input);
      heldCustodyRow = {
        id: 77,
        property_id: input.propertyId,
        reservation_id: input.reservationId,
        status: 'HELD',
        scope: input.scope
      };
      return heldCustodyRow;
    },
    returnIdentityFn: async (_pool, input) => {
      returnCalls.push(input);
      heldCustodyRow = {
        ...heldCustodyRow,
        status: 'RETURNED'
      };
      return heldCustodyRow;
    },
    evaluatePreCheckinEligibilityFn: async () => ({
      eligible: true,
      guest_name_ok: true,
      guest_phone_ok: true,
      identity_ok: true,
      payment_ok: true,
      payment_evidence_ok: true,
      guarantee_ok: true,
      room_ready_ok: roomStatus === 'VACANT_CLEAN',
      missing: []
    })
  };

  const prepReport = await prepareReservationForPositiveCheckin(happyPool, {
    reservationId: 902,
    propertyId: 10,
    actor,
    paymentTracker: tracker,
    baselineMaxGuestId: 50,
    baselineMaxCustodyId: 20,
    runPrefix: 'R4-UNIT',
    services,
    silent: true
  });

  // Verify baseline guest 12 was NEVER mutated; dedicated run-owned guest 105 was created, tracked, and verified
  assert.deepEqual(mutatedGuestIds, [105], 'Must never mutate baseline/reused guest 12');
  assert.equal(tracker.ownedGuestIds.includes(12), false, 'Baseline guest 12 must never be claimed as run-owned');
  assert.equal(tracker.ownedGuestIds.includes(105), true, 'New run-owned guest 105 must be tracked before mutation');
  assert.equal(prepReport.guestOwnershipDecision, 'REPLACED_BASELINE_GUEST_BINDING');
  assert.equal(prepReport.eligible, true);
  assert.deepEqual(prepReport.missingCodes, []);
  assert.equal(Object.values(prepReport.gates).every(Boolean), true, 'All 7 pre-checkin gates must be true');
  assert.equal(roomStatus, 'VACANT_CLEAN', 'Physical room must be prepared to VACANT_CLEAN');
  assert.equal(holdCalls.length, 1);
  assert.equal(holdCalls[0].scope, 'ROOM_RESERVATION');
  assert.equal(holdCalls[0].propertyId, 10);
  assert.equal(holdCalls[0].reservationId, 902);
  assert.equal(holdCalls[0].actor.userId, '10');
  assert.equal(tracker.custodyIds.includes(77), true);

  // Verify that if ANY gate is false or missing is non-empty, prepareReservationForPositiveCheckin throws PRECHECKIN_SEVEN_GATES_NOT_SATISFIED
  await assert.rejects(
    () =>
      prepareReservationForPositiveCheckin(happyPool, {
        reservationId: 902,
        propertyId: 10,
        actor,
        paymentTracker: tracker,
        baselineMaxGuestId: 50,
        baselineMaxCustodyId: 20,
        runPrefix: 'R4-UNIT',
        silent: true,
        services: {
          ...services,
          evaluatePreCheckinEligibilityFn: async () => ({
            eligible: false,
            guest_name_ok: true,
            guest_phone_ok: true,
            identity_ok: false,
            payment_ok: true,
            payment_evidence_ok: true,
            guarantee_ok: true,
            room_ready_ok: true,
            missing: [{ code: 'IDENTITY_DOCUMENT_REQUIRED', label: 'Identity document required' }]
          })
        }
      }),
    (err) =>
      err &&
      err.code === 'PRECHECKIN_SEVEN_GATES_NOT_SATISFIED' &&
      Boolean(err.gateReport?.gates?.identity_ok === false) &&
      Boolean(err.gateReport?.missingCodes?.includes('IDENTITY_DOCUMENT_REQUIRED'))
  );

  // Verify prepareReservationForPositiveCheckout returns HELD custody -> RETURNED and settles post-extend folio balance
  const checkoutReport = await prepareReservationForPositiveCheckout(happyPool, {
    reservationId: 902,
    propertyId: 10,
    actor,
    paymentTracker: tracker,
    baselineMaxCustodyId: 20,
    services,
    silent: true
  });
  assert.deepEqual(checkoutReport.returnedCustodyIds, [77]);
  assert.equal(returnCalls.length, 1);
  assert.equal(returnCalls[0].custodyId, 77);
  assert.equal(heldCustodyRow.status, 'RETURNED');
  assert.equal(settleCalls.length >= 2, true, 'Checkout preparation must settle any post-extend folio balance');

  // Verify baseline custody protection (custodyId <= baselineMaxCustodyId is refused)
  heldCustodyRow = {
    id: 15,
    property_id: 10,
    reservation_id: 902,
    status: 'HELD',
    scope: 'ROOM_RESERVATION'
  };
  await assert.rejects(
    () =>
      prepareReservationForPositiveCheckout(happyPool, {
        reservationId: 902,
        propertyId: 10,
        actor,
        paymentTracker: tracker,
        baselineMaxCustodyId: 20,
        services,
        silent: true
      }),
    (err) => err && err.code === 'BASELINE_CUSTODY_MUTATION_FORBIDDEN'
  );

  // 3. Mid-setup failure + ROLLBACK file preservation + post-COMMIT file & FK cleanup
  heldCustodyRow = null;
  const diskFiles = new Set();
  const midFailTracker = ensurePositiveCheckinTrackerState({});
  await assert.rejects(
    () =>
      prepareReservationForPositiveCheckin(happyPool, {
        reservationId: 902,
        propertyId: 10,
        actor,
        paymentTracker: midFailTracker,
        baselineMaxGuestId: 50,
        baselineMaxCustodyId: 20,
        runPrefix: 'R4-FAIL',
        failureInjectionStep: 'after_hold_identity',
        silent: true,
        services: {
          ...services,
          persistIdentityDocumentFn: async ({ propertyId }) => {
            const key = `identity-documents/property-${propertyId}/2026-11/midfail-doc-105.png`;
            diskFiles.add(key);
            return {
              storageKey: key,
              mimeType: 'image/png',
              sizeBytes: 68,
              sha256: 'b'.repeat(64),
              originalFilename: 'midfail.png'
            };
          },
          settleCollectibleFolioForCheckoutFn: async (_pool, opts) => {
            const payKey = 'payment-evidences/2026-11/10/902/midfail-pay-902.png';
            diskFiles.add(payKey);
            opts.paymentTracker.evidenceFilePaths.push(payKey);
            opts.paymentTracker.records.push({
              reservationId: opts.reservationId,
              paymentId: 'pay-midfail',
              evidenceId: 'ev-midfail',
              storageKey: payKey
            });
            return { settled: true, amount: 300000 };
          },
          holdIdentityFn: async (_pool, input) => {
            heldCustodyRow = {
              id: 88,
              property_id: input.propertyId,
              reservation_id: input.reservationId,
              status: 'HELD',
              scope: 'ROOM_RESERVATION'
            };
            return heldCustodyRow;
          }
        }
      }),
    (err) => err && err.code === 'FIXTURE_SETUP_INJECTED_FAILURE'
  );

  // Even though prepareReservationForPositiveCheckin failed mid-setup, tracker already recorded guest 105, upload, custody 88, and both files
  assert.equal(midFailTracker.ownedGuestIds.includes(105), true);
  assert.equal(midFailTracker.custodyIds.includes(88), true);
  assert.equal(
    midFailTracker.identityStorageKeys.includes('identity-documents/property-10/2026-11/midfail-doc-105.png'),
    true
  );

  const sqlDeleteOrder = [];
  const cleanupClient = createSchemaValidatedClient((rawSql) => {
    const sql = String(rawSql || '').replace(/\s+/g, ' ').trim();
    if (sql.startsWith('DELETE FROM ')) {
      sqlDeleteOrder.push(sql.split(' ').slice(0, 4).join(' '));
    }
    if (sql.startsWith('SELECT g.id, g.identity_storage_key FROM guests g')) {
      return {
        rows: [
          {
            id: 105,
            identity_storage_key: 'identity-documents/property-10/2026-11/midfail-doc-105.png'
          }
        ]
      };
    }
    if (sql.startsWith('SELECT id, storage_key FROM identity_document_uploads')) {
      return {
        rows: [
          {
            id: '11111111-2222-3333-4444-555555555555',
            storage_key: 'identity-documents/property-10/2026-11/midfail-doc-105.png'
          }
        ]
      };
    }
    if (sql.startsWith('SELECT g.id, g.full_name, g.created_property_id FROM guests g')) {
      return {
        rows: [
          {
            id: 105,
            full_name: 'R4-FAIL Checkin Guest 902',
            created_property_id: 10
          }
        ]
      };
    }
    return { rows: [], rowCount: 1 };
  });

  // Simulate ROLLBACK first: neither payment evidence file nor identity document file may be deleted before COMMIT
  await cleanupClient.query('BEGIN');
  const rollbackPlan = await cleanupReservationDependencyTree(cleanupClient, {
    reservationIds: [902],
    bookingIds: [802],
    propertyId: 10,
    baselineMaxGuestId: 50,
    baselineMaxCustodyId: 20,
    paymentTracker: midFailTracker,
    deleteEvidenceFileFn: async (key) => {
      diskFiles.delete(key);
    },
    deleteIdentityDocumentFn: async (key) => {
      diskFiles.delete(key);
      return true;
    }
  });
  await cleanupClient.query('ROLLBACK');
  assert.equal(diskFiles.size, 2, 'Both payment evidence and identity document files must remain on disk on DB ROLLBACK');

  // Now simulate COMMIT + flushEvidenceFiles(): verify FK delete order and post-commit file removal
  sqlDeleteOrder.length = 0;
  await cleanupClient.query('BEGIN');
  const commitPlan = await cleanupReservationDependencyTree(cleanupClient, {
    reservationIds: [902],
    bookingIds: [802],
    propertyId: 10,
    baselineMaxGuestId: 50,
    baselineMaxCustodyId: 20,
    paymentTracker: midFailTracker,
    deleteEvidenceFileFn: async (key) => {
      diskFiles.delete(key);
    },
    deleteIdentityDocumentFn: async (key) => {
      diskFiles.delete(key);
      return true;
    }
  });
  assert.equal(diskFiles.size, 2, 'Files must still exist before flushEvidenceFiles() is called after COMMIT');
  await cleanupClient.query('COMMIT');
  const flushedFiles = await commitPlan.flushEvidenceFiles();
  assert.equal(diskFiles.size, 0, 'Both payment evidence and identity document files must be deleted after COMMIT');
  assert.equal(flushedFiles.length, 2);

  const custodyDelIdx = sqlDeleteOrder.indexOf('DELETE FROM identity_custody WHERE');
  const resDelIdx = sqlDeleteOrder.indexOf('DELETE FROM reservations WHERE');
  const uploadDelIdx = sqlDeleteOrder.indexOf('DELETE FROM identity_document_uploads WHERE');
  const guestDelIdx = sqlDeleteOrder.indexOf('DELETE FROM guests WHERE');
  assert.ok(custodyDelIdx >= 0 && resDelIdx > custodyDelIdx, 'identity_custody must be deleted before reservations');
  assert.ok(uploadDelIdx > resDelIdx && guestDelIdx > uploadDelIdx, 'identity_document_uploads must be deleted after reservations and before guests');
}

async function testR5UuidTypeContractAndRollbackFilePreservation() {
  const realisticUuid1 = '7c847cf4-a35e-4e64-9a43-50920c5c7519';
  const realisticUuid2 = 'a8098c1a-f86e-11da-bd1a-00112444be1e';

  // 1. Old R4 queries with `WHERE id = ANY($1::text[])` MUST fail typed contract check (42883: uuid = text)
  assert.throws(
    () =>
      validateSqlAgainstSchema(
        'SELECT id, storage_key FROM identity_document_uploads WHERE id = ANY($1::text[])',
        AUTHORITATIVE_SCHEMA_COLUMNS,
        [[realisticUuid1]],
        AUTHORITATIVE_COLUMN_MAX_LENGTHS,
        AUTHORITATIVE_COLUMN_TYPES
      ),
    (err) =>
      err &&
      err.code === '42883' &&
      err.typeMismatchCode === 'SQL_PARAMETER_TYPE_MISMATCH' &&
      err.table === 'identity_document_uploads' &&
      err.column === 'id' &&
      err.message.includes('operator does not exist: uuid = text')
  );

  assert.throws(
    () =>
      validateSqlAgainstSchema(
        'DELETE FROM identity_document_uploads WHERE id = ANY($1::text[])',
        AUTHORITATIVE_SCHEMA_COLUMNS,
        [[realisticUuid1]],
        AUTHORITATIVE_COLUMN_MAX_LENGTHS,
        AUTHORITATIVE_COLUMN_TYPES
      ),
    (err) =>
      err &&
      err.code === '42883' &&
      err.typeMismatchCode === 'SQL_PARAMETER_TYPE_MISMATCH' &&
      err.table === 'identity_document_uploads' &&
      err.column === 'id' &&
      err.message.includes('operator does not exist: uuid = text')
  );

  // Number(id) or non-UUID string bound to `WHERE id = ANY($1::uuid[])` MUST fail with 22P02
  assert.throws(
    () =>
      validateSqlAgainstSchema(
        'DELETE FROM identity_document_uploads WHERE id = ANY($1::uuid[])',
        AUTHORITATIVE_SCHEMA_COLUMNS,
        [[12345]],
        AUTHORITATIVE_COLUMN_MAX_LENGTHS,
        AUTHORITATIVE_COLUMN_TYPES
      ),
    (err) => err && err.code === '22P02' && err.typeMismatchCode === 'SQL_PARAMETER_TYPE_MISMATCH'
  );

  // Corrected R5 queries with `WHERE id = ANY($1::uuid[])` and realistic UUID strings MUST pass
  const validSelect = validateSqlAgainstSchema(
    'SELECT id, storage_key FROM identity_document_uploads WHERE id = ANY($1::uuid[])',
    AUTHORITATIVE_SCHEMA_COLUMNS,
    [[realisticUuid1, realisticUuid2]],
    AUTHORITATIVE_COLUMN_MAX_LENGTHS,
    AUTHORITATIVE_COLUMN_TYPES
  );
  assert.equal(validSelect.valid, true);

  const validDelete = validateSqlAgainstSchema(
    'DELETE FROM identity_document_uploads WHERE id = ANY($1::uuid[])',
    AUTHORITATIVE_SCHEMA_COLUMNS,
    [[realisticUuid1, realisticUuid2]],
    AUTHORITATIVE_COLUMN_MAX_LENGTHS,
    AUTHORITATIVE_COLUMN_TYPES
  );
  assert.equal(validDelete.valid, true);

  // 2. Failure-injection on real cleanup path:
  //    SQL `identity_document_uploads` query fails after cleanup transaction starts -> ROLLBACK -> `finally` runs
  //    `deleteTrackedEvidenceFiles(paymentTracker)` and `cleanupCommittedAndOrphanTrackedFiles(pool, paymentTracker)` ->
  //    ZERO files unlinked -> DB rows and disk files remain consistent and keys remain in tracker.
  const paymentStorageKey = '2026/11/r5-payment-evidence-905.png';
  const identityStorageKey = 'identity-documents/1/2026/11/r5-identity-doc-905.png';
  const diskFiles = new Set([paymentStorageKey, identityStorageKey]);
  const committedDbRows = {
    payment_evidences: [{ id: 501, reservation_id: 905, storage_key: paymentStorageKey }],
    identity_document_uploads: [{ id: realisticUuid1, property_id: 1, confirmed_guest_id: 109, storage_key: identityStorageKey }],
    guests: [{ id: 109, full_name: 'R5-TEST Checkin Guest 905', identity_storage_key: identityStorageKey, created_property_id: 1 }]
  };
  let stagedDbRows = null;
  const unlinkCalls = [];

  const r5Tracker = ensurePositiveCheckinTrackerState({
    evidenceFilePaths: [paymentStorageKey],
    records: [{ reservationId: 905, storageKey: paymentStorageKey }],
    identityStorageKeys: [identityStorageKey],
    identityUploadIds: [realisticUuid1],
    identityDocumentRecords: [
      {
        reservationId: 905,
        guestId: 109,
        documentUploadId: realisticUuid1,
        storageKey: identityStorageKey
      }
    ],
    ownedGuestIds: [109],
    ownedGuestNames: ['R5-TEST Checkin Guest 905']
  });

  let injectIdentityUploadFailure = true;
  const mockCleanupPool = createSchemaValidatedClient(
    (sql, params) => {
      if (sql === 'BEGIN') {
        stagedDbRows = {
          payment_evidences: [...committedDbRows.payment_evidences],
          identity_document_uploads: [...committedDbRows.identity_document_uploads],
          guests: [...committedDbRows.guests]
        };
        return { rows: [] };
      }
      if (sql === 'ROLLBACK') {
        stagedDbRows = null;
        return { rows: [] };
      }
      if (sql === 'COMMIT') {
        committedDbRows.payment_evidences = [...stagedDbRows.payment_evidences];
        committedDbRows.identity_document_uploads = [...stagedDbRows.identity_document_uploads];
        committedDbRows.guests = [...stagedDbRows.guests];
        stagedDbRows = null;
        return { rows: [] };
      }
      if (sql.startsWith('SELECT storage_key FROM payment_evidences WHERE reservation_id = ANY($1::int[])')) {
        return { rows: stagedDbRows.payment_evidences.map((r) => ({ storage_key: r.storage_key })) };
      }
      if (sql.startsWith('DELETE FROM payment_evidences WHERE reservation_id = ANY($1::int[])')) {
        stagedDbRows.payment_evidences = [];
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('SELECT g.id, g.identity_storage_key FROM guests g')) {
        return { rows: stagedDbRows.guests };
      }
      if (sql.startsWith('SELECT id, storage_key FROM identity_document_uploads WHERE confirmed_guest_id = ANY($1::int[])')) {
        return { rows: stagedDbRows.identity_document_uploads };
      }
      if (sql.startsWith('SELECT id, storage_key FROM identity_document_uploads WHERE id = ANY($1::uuid[])')) {
        assert.deepEqual(params[0], [realisticUuid1]);
        if (injectIdentityUploadFailure) {
          const dbErr = new Error('Simulated SQL failure on identity_document_uploads during cleanup');
          dbErr.code = 'XX000';
          throw dbErr;
        }
        return { rows: stagedDbRows.identity_document_uploads };
      }
      if (sql.startsWith('DELETE FROM identity_document_uploads WHERE id = ANY($1::uuid[])')) {
        assert.deepEqual(params[0], [realisticUuid1]);
        stagedDbRows.identity_document_uploads = [];
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('SELECT g.id, g.full_name, g.created_property_id FROM guests g')) {
        return { rows: stagedDbRows.guests };
      }
      if (sql.startsWith('DELETE FROM guests WHERE id = ANY($1::int[])')) {
        stagedDbRows.guests = [];
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('SELECT storage_key FROM payment_evidences WHERE storage_key = ANY($1::text[])')) {
        return { rows: committedDbRows.payment_evidences.map((r) => ({ storage_key: r.storage_key })) };
      }
      if (sql.startsWith('SELECT storage_key FROM identity_document_uploads WHERE storage_key = ANY($1::text[])')) {
        return { rows: committedDbRows.identity_document_uploads.map((r) => ({ storage_key: r.storage_key })) };
      }
      if (sql.startsWith('SELECT identity_storage_key AS storage_key FROM guests WHERE identity_storage_key = ANY($1::text[])')) {
        return { rows: committedDbRows.guests.map((r) => ({ storage_key: r.identity_storage_key })) };
      }
      return { rows: [], rowCount: 1 };
    },
    { asPool: true }
  );

  const fileDeleteOptions = {
    deleteEvidenceFileFn: async (key) => {
      unlinkCalls.push(key);
      diskFiles.delete(key);
    },
    deleteIdentityDocumentFn: async (key) => {
      unlinkCalls.push(key);
      diskFiles.delete(key);
      return true;
    }
  };

  // Simulate Suite 04 / Suite 08 failure + finally block when SQL cleanup rolls back:
  let combinedThrownError = null;
  try {
    let mainError = new Error('Primary scenario assertion failure');
    let cleanupFailure = null;
    try {
      const client = await mockCleanupPool.connect();
      try {
        await client.query('BEGIN');
        const plan = await cleanupReservationDependencyTree(client, {
          reservationIds: [905],
          bookingIds: [805],
          propertyId: 1,
          baselineMaxGuestId: 50,
          baselineMaxCustodyId: 20,
          ownedGuestNamePrefixes: ['R5-TEST'],
          paymentTracker: r5Tracker,
          ...fileDeleteOptions
        });
        await client.query('COMMIT');
        await plan.flushEvidenceFiles();
      } catch (err) {
        await client.query('ROLLBACK');
        recordCleanupRollback(r5Tracker, [905]);
        throw err;
      } finally {
        client.release();
      }
    } catch (cleanupErr) {
      cleanupFailure = cleanupErr;
    }

    // Finally runs both deleteTrackedEvidenceFiles(r5Tracker) and cleanupCommittedAndOrphanTrackedFiles
    await deleteTrackedEvidenceFiles(r5Tracker, [], [], fileDeleteOptions);
    await cleanupCommittedAndOrphanTrackedFiles(mockCleanupPool, r5Tracker, {
      ...fileDeleteOptions,
      verifyOrphansWithDb: true
    });

    if (mainError && cleanupFailure) {
      mainError.cleanupError = cleanupFailure;
      mainError.message = `${mainError.message} | Cleanup also failed: ${cleanupFailure.message}`;
      throw mainError;
    }
  } catch (caught) {
    combinedThrownError = caught;
  }

  // Verify dual error preservation AND zero file deletions after rollback
  assert.ok(combinedThrownError, 'Must throw combined error');
  assert.match(combinedThrownError.message, /Primary scenario assertion failure/);
  assert.match(combinedThrownError.message, /Cleanup also failed: Simulated SQL failure on identity_document_uploads/);
  assert.ok(combinedThrownError.cleanupError, 'Must attach cleanupError to primary error');

  assert.equal(unlinkCalls.length, 0, 'Zero files may be unlinked when SQL cleanup rolls back');
  assert.equal(diskFiles.has(paymentStorageKey), true, 'Payment evidence file must remain on disk after rollback');
  assert.equal(diskFiles.has(identityStorageKey), true, 'Identity document file must remain on disk after rollback');
  assert.equal(committedDbRows.payment_evidences.length, 1, 'DB payment_evidences row still exists after rollback');
  assert.equal(committedDbRows.identity_document_uploads.length, 1, 'DB identity_document_uploads row still exists after rollback');
  assert.equal(r5Tracker.evidenceFilePaths.includes(paymentStorageKey), true, 'Payment key must remain in tracker after rollback');
  assert.equal(r5Tracker.identityStorageKeys.includes(identityStorageKey), true, 'Identity key must remain in tracker after rollback');
  assert.equal(r5Tracker.committedStorageKeys.length, 0, 'No rolled-back keys may be in committedStorageKeys');

  // 3. Now run the SUCCESS path: SQL cleanup succeeds -> COMMIT -> flushEvidenceFiles unlinks files ->
  //    subsequent `finally` call does NOT double-delete!
  injectIdentityUploadFailure = false;
  const successClient = await mockCleanupPool.connect();
  try {
    await successClient.query('BEGIN');
    const successPlan = await cleanupReservationDependencyTree(successClient, {
      reservationIds: [905],
      bookingIds: [805],
      propertyId: 1,
      baselineMaxGuestId: 50,
      baselineMaxCustodyId: 20,
      ownedGuestNamePrefixes: ['R5-TEST'],
      paymentTracker: r5Tracker,
      ...fileDeleteOptions
    });
    assert.equal(unlinkCalls.length, 0, 'Must not unlink before COMMIT');
    await successClient.query('COMMIT');
    await successPlan.flushEvidenceFiles();
  } finally {
    successClient.release();
  }

  assert.equal(unlinkCalls.length, 2, 'Both files must be unlinked after COMMIT');
  assert.equal(diskFiles.size, 0, 'Disk files must be empty after post-commit flush');
  assert.equal(r5Tracker.evidenceFilePaths.length, 0, 'Completed payment keys must be pruned from tracker');
  assert.equal(r5Tracker.identityStorageKeys.length, 0, 'Completed identity keys must be pruned from tracker');
  assert.equal(r5Tracker.committedStorageKeys.length, 0, 'Committed queue must be pruned after unlink');

  // Calling finally helpers again must be a no-op (no double-delete)
  await deleteTrackedEvidenceFiles(r5Tracker, [], [], fileDeleteOptions);
  await cleanupCommittedAndOrphanTrackedFiles(mockCleanupPool, r5Tracker, {
    ...fileDeleteOptions,
    verifyOrphansWithDb: true
  });
  assert.equal(unlinkCalls.length, 2, 'Must never double-delete already-pruned keys in finally');
}

async function testR6PendingAvailabilityRestoreOrderAndFailurePaths() {
  // Stateful mock DB with real canonical keys (id, room_type, room_type_id, date, total_rooms, reserved_qty)
  const dbState = {
    availability_dates: [
      { id: 1053, room_type: 'Deluxe Twin', room_type_id: 14, date: '2027-03-02', total_rooms: 3, reserved_qty: 1 },
      { id: 1054, room_type: 'Deluxe Twin', room_type_id: 14, date: '2027-03-03', total_rooms: 3, reserved_qty: 1 },
      { id: 1055, room_type: 'Deluxe Twin', room_type_id: 14, date: '2027-03-04', total_rooms: 3, reserved_qty: 0 },
      { id: 1086, room_type: 'Deluxe Twin', room_type_id: 14, date: '2027-03-08', total_rooms: 3, reserved_qty: 1 },
      { id: 1087, room_type: 'Deluxe Twin', room_type_id: 14, date: '2027-03-09', total_rooms: 3, reserved_qty: 1 },
      { id: 1088, room_type: 'Deluxe Twin', room_type_id: 14, date: '2027-03-10', total_rooms: 3, reserved_qty: 0 }
    ],
    reservations: [
      { id: 91, room_id: 13, room_type_id: 14, status: 'CHECKED_IN', check_in: '2027-03-02', check_out: '2027-03-04' },
      { id: 92, room_id: 13, room_type_id: 14, status: 'CHECKED_IN', check_in: '2027-03-08', check_out: '2027-03-10' }
    ]
  };
  let minObservedReservedQty = 0;
  const recordMinQty = () => {
    for (const r of dbState.availability_dates) {
      if (r.reserved_qty < minObservedReservedQty) {
        minObservedReservedQty = r.reserved_qty;
      }
    }
  };

  const r6Pool = createSchemaValidatedClient(
    (sql, params) => {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
        return { rows: [] };
      }
      if (sql.includes('FROM reservations') && sql.includes('WHERE id = ANY($1::int[])')) {
        const ids = new Set((params[0] || []).map(Number));
        return {
          rows: dbState.reservations
            .filter((r) => ids.has(Number(r.id)))
            .map((r) => ({
              id: r.id,
              status: r.status,
              check_in_key: r.check_in,
              check_out_key: r.check_out
            }))
        };
      }
      if (sql.startsWith('DELETE FROM availability_dates WHERE id = $1 AND room_type_id = $2 AND date = $3')) {
        const [id, rtid, dt] = [Number(params[0]), Number(params[1]), String(params[2])];
        dbState.availability_dates = dbState.availability_dates.filter(
          (r) => !(Number(r.id) === id && Number(r.room_type_id) === rtid && r.date === dt)
        );
        recordMinQty();
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('UPDATE availability_dates') && sql.includes('SET reserved_qty = reserved_qty - 1') && sql.includes('WHERE room_type_id = $1 AND date = $2')) {
        const [rtid, dt] = [Number(params[0]), String(params[1])];
        for (const r of dbState.availability_dates) {
          if (Number(r.room_type_id) === rtid && r.date === dt) {
            r.reserved_qty -= 1;
          }
        }
        recordMinQty();
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('UPDATE availability_dates SET reserved_qty = total_rooms WHERE id = $1 AND room_type_id = $2 AND date = $3')) {
        const [id, rtid, dt] = [Number(params[0]), Number(params[1]), String(params[2])];
        for (const r of dbState.availability_dates) {
          if (Number(r.id) === id && Number(r.room_type_id) === rtid && r.date === dt) {
            r.reserved_qty = r.total_rooms;
          }
        }
        recordMinQty();
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('UPDATE availability_dates SET reserved_qty = $1 WHERE id = $2 AND room_type_id = $3 AND date = $4')) {
        const [qty, id, rtid, dt] = [Number(params[0]), Number(params[1]), Number(params[2]), String(params[3])];
        for (const r of dbState.availability_dates) {
          if (Number(r.id) === id && Number(r.room_type_id) === rtid && r.date === dt) {
            r.reserved_qty = qty;
          }
        }
        recordMinQty();
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('FROM availability_dates') && sql.includes('WHERE room_type_id = $1 AND date = $2')) {
        const [rtid, dt] = [Number(params[0]), String(params[1])];
        return {
          rows: dbState.availability_dates
            .filter((r) => Number(r.room_type_id) === rtid && r.date === dt)
            .map((r) => ({ ...r, date_key: r.date }))
        };
      }
      if (sql.includes('FROM availability_dates') && sql.includes('WHERE id = $1 AND room_type_id = $2 AND date = $3')) {
        const [id, rtid, dt] = [Number(params[0]), Number(params[1]), String(params[2])];
        return {
          rows: dbState.availability_dates
            .filter((r) => Number(r.id) === id && Number(r.room_type_id) === rtid && r.date === dt)
            .map((r) => ({ ...r, date_key: r.date }))
        };
      }
      if (sql.startsWith('SELECT id FROM availability_dates WHERE id = $1')) {
        const id = Number(params[0]);
        return { rows: dbState.availability_dates.filter((r) => Number(r.id) === id).map((r) => ({ id: r.id })) };
      }
      if (sql.startsWith('INSERT INTO availability_dates (id, room_type, room_type_id, date, total_rooms, reserved_qty)')) {
        const [id, rt, rtid, dt, tr, rq] = params;
        dbState.availability_dates.push({
          id: Number(id),
          room_type: String(rt),
          room_type_id: Number(rtid),
          date: String(dt),
          total_rooms: Number(tr),
          reserved_qty: Number(rq)
        });
        recordMinQty();
        return { rows: [], rowCount: 1 };
      }
      return { rows: [] };
    },
    { asPool: true }
  );

  // ── Path 1: INSERT mode (DELETE target -> extend 200 auto-seeds row with reserved_qty=1 -> assertion throws ->
  //            cleanup contribution FIRST -> restore baseline SECOND -> reserved_qty=0 without -1/double-decrement)
  const createdReservationIds = new Set([91, 92]);
  const r6Tracker = ensurePositiveCheckinTrackerState({});
  const missingSnapshot = { ...dbState.availability_dates.find((r) => r.id === 1055) };
  let pendingAvailabilityRestore = {
    mode: 'INSERT',
    id: missingSnapshot.id,
    room_type: missingSnapshot.room_type,
    room_type_id: missingSnapshot.room_type_id,
    property_id: 3,
    date: missingSnapshot.date,
    total_rooms: missingSnapshot.total_rooms,
    reserved_qty: missingSnapshot.reserved_qty,
    reservationId: 91
  };

  // Step 1a: DELETE target row (id=1055, room_type_id=14, date='2027-03-04')
  await r6Pool.query(
    'DELETE FROM availability_dates WHERE id = $1 AND room_type_id = $2 AND date = $3',
    [missingSnapshot.id, missingSnapshot.room_type_id, missingSnapshot.date]
  );
  assert.equal(
    dbState.availability_dates.filter((r) => r.room_type_id === 14 && r.date === '2027-03-04').length,
    0,
    'Target availability_dates row must be absent after DELETE'
  );

  // Step 1b: Production extend 200 auto-seeds a new row (id=3099, reserved_qty=1) and advances reservation 91 check_out
  dbState.availability_dates.push({
    id: 3099,
    room_type: 'Deluxe Twin',
    room_type_id: 14,
    date: '2027-03-04',
    total_rooms: 3,
    reserved_qty: 1
  });
  dbState.reservations.find((r) => r.id === 91).check_out = '2027-03-05';

  // Step 1c: Attempting to restore BEFORE cleaning up reservation 91's contribution MUST fail and leave DB untouched
  await assert.rejects(
    async () =>
      restorePendingAvailabilityBaseline(r6Pool, pendingAvailabilityRestore, {
        createdReservationIds,
        paymentTracker: r6Tracker,
        requireReservationDeleted: true
      }),
    (err) => err && err.code === 'AVAILABILITY_RESTORE_ACTIVE_FIXTURE_CONTRIBUTION_PRESENT'
  );
  assert.equal(
    dbState.availability_dates.find((r) => r.room_type_id === 14 && r.date === '2027-03-04').reserved_qty,
    1,
    'Premature restore must not overwrite auto-seeded reserved_qty=1 before cleanupReservation'
  );
  // Clear preserved plans from the deliberate premature rejection test
  r6Tracker.pendingAvailabilityRestorePlans = [];
  delete pendingAvailabilityRestore.preservedReason;

  // Step 1d: Simulate post-extend assertion failure and execute Suite 04 finally order:
  //          1) cleanupReservation(91) decrements active nights ['2027-03-02', '2027-03-03', '2027-03-04'] and deletes res 91
  //          2) restorePendingAvailabilityBaseline replaces auto-seeded id=3099 (reserved_qty=0) with original id=1055 (reserved_qty=0)
  let caughtPostExtendError = null;
  try {
    try {
      throw new Error('Simulated post-extend assertion failure after HTTP 200');
    } finally {
      // 1) Cleanup reservation 91 contribution first
      for (const dt of ['2027-03-02', '2027-03-03', '2027-03-04']) {
        await r6Pool.query(
          `UPDATE availability_dates
           SET reserved_qty = reserved_qty - 1
           WHERE room_type_id = $1 AND date = $2`,
          [14, dt]
        );
      }
      dbState.reservations = dbState.reservations.filter((r) => r.id !== 91);
      createdReservationIds.delete(91);

      // 2) Restore baseline snapshot second
      const restoreRes = await restorePendingAvailabilityBaseline(r6Pool, pendingAvailabilityRestore, {
        createdReservationIds,
        paymentTracker: r6Tracker,
        requireReservationDeleted: true
      });
      assert.equal(restoreRes.restored, true);
      pendingAvailabilityRestore = null;
    }
  } catch (err) {
    caughtPostExtendError = err;
  }
  assert.ok(caughtPostExtendError && /Simulated post-extend assertion failure/.test(caughtPostExtendError.message));

  const restoredRow1055 = dbState.availability_dates.find(
    (r) => r.room_type_id === 14 && r.date === '2027-03-04'
  );
  assert.deepEqual(
    restoredRow1055,
    { id: 1055, room_type: 'Deluxe Twin', room_type_id: 14, date: '2027-03-04', total_rooms: 3, reserved_qty: 0 },
    'Auto-seeded row id=3099 must be replaced by original baseline snapshot id=1055 with reserved_qty=0'
  );
  assert.equal(
    dbState.availability_dates.some((r) => r.id === 3099),
    false,
    'Auto-seeded row id=3099 must not remain alongside restored snapshot id=1055'
  );
  assert.equal(minObservedReservedQty, 0, 'reserved_qty must never drop below 0 (-1 double-decrement prevented)');

  // ── Path 2: UPDATE mode (capacity 409) normal & failure path
  const capSnapshot = { ...dbState.availability_dates.find((r) => r.id === 1088) };
  let pendingCapRestore = {
    mode: 'UPDATE',
    id: capSnapshot.id,
    room_type: capSnapshot.room_type,
    room_type_id: capSnapshot.room_type_id,
    property_id: 3,
    date: capSnapshot.date,
    total_rooms: capSnapshot.total_rooms,
    reserved_qty: capSnapshot.reserved_qty,
    injected_reserved_qty: capSnapshot.total_rooms,
    reservationId: 92
  };
  await r6Pool.query(
    'UPDATE availability_dates SET reserved_qty = total_rooms WHERE id = $1 AND room_type_id = $2 AND date = $3',
    [capSnapshot.id, capSnapshot.room_type_id, capSnapshot.date]
  );
  assert.equal(dbState.availability_dates.find((r) => r.id === 1088).reserved_qty, 3);

  // Cleanup reservation 92 first, then restore UPDATE snapshot
  for (const dt of ['2027-03-08', '2027-03-09']) {
    await r6Pool.query(
      `UPDATE availability_dates
       SET reserved_qty = reserved_qty - 1
       WHERE room_type_id = $1 AND date = $2`,
      [14, dt]
    );
  }
  dbState.reservations = dbState.reservations.filter((r) => r.id !== 92);
  createdReservationIds.delete(92);

  const capRestoreRes = await restorePendingAvailabilityBaseline(r6Pool, pendingCapRestore, {
    createdReservationIds,
    paymentTracker: r6Tracker,
    requireReservationDeleted: true
  });
  assert.equal(capRestoreRes.restored, true);
  assert.equal(dbState.availability_dates.find((r) => r.id === 1088).reserved_qty, 0);

  // ── Path 3: Cleanup rollback guard — restore MUST NOT overwrite ledger when cleanup rolls back
  dbState.availability_dates.find((r) => r.id === 1088).reserved_qty = 3;
  dbState.reservations.push({
    id: 93,
    room_id: 13,
    room_type_id: 14,
    status: 'CHECKED_IN',
    check_in: '2027-03-08',
    check_out: '2027-03-10'
  });
  createdReservationIds.add(93);
  const rollbackRestorePlan = {
    mode: 'UPDATE',
    id: 1088,
    room_type: 'Deluxe Twin',
    room_type_id: 14,
    property_id: 3,
    date: '2027-03-10',
    total_rooms: 3,
    reserved_qty: 0,
    injected_reserved_qty: 3,
    reservationId: 93
  };
  recordCleanupRollback(r6Tracker, [93]);

  await assert.rejects(
    async () =>
      restorePendingAvailabilityBaseline(r6Pool, rollbackRestorePlan, {
        createdReservationIds,
        paymentTracker: r6Tracker,
        requireReservationDeleted: true
      }),
    (err) => err && err.code === 'AVAILABILITY_RESTORE_SKIPPED_DUE_TO_CLEANUP_ROLLBACK'
  );
  assert.equal(rollbackRestorePlan.preservedOnRollback, true);
  assert.equal(r6Tracker.pendingAvailabilityRestorePlans.includes(rollbackRestorePlan), true);
  assert.equal(
    dbState.availability_dates.find((r) => r.id === 1088).reserved_qty,
    3,
    'Ledger must not be overwritten with stale snapshot when cleanup rolled back'
  );
}

async function main() {
  await testSqlSchemaContractValidation();
  await testDatabaseGuardStrictRoleAndCloneBinding();
  await testSuperAdminAndFrontOfficeActorCollisionAndRollback();
  await testMultiRoomFixtureAtomicRollbackOnFailureInjection();
  await testEvidenceFileDeletionOnlyAfterCommitAndRollbackSafety();
  await testCleanupOwnedGuestRowsStrictOwnershipAndFloorGuard();
  await testSyntheticEvidenceAndFolioSettlement();
  await testR2PropertyCodeAndRoomNumberParameterLengthBounds();
  await testR2SequenceProvisioningPolicyAndGuards();
  await testR2Suite04AndSuite07FixtureContracts();
  await testR3TrackedCorrelationCleanupFailurePathAndDeduplication();
  await testR4PositiveCheckinAndCheckoutPreparationAndCleanup();
  await testR5UuidTypeContractAndRollbackFilePreservation();
  await testR6PendingAvailabilityRestoreOrderAndFailurePaths();
  console.log('PASS: legacy_integration_fixture_support R6 unit & schema contract checks passed');
}

main().catch((err) => {
  console.error('FAIL: legacy_integration_fixture_support_test failed:', err);
  process.exit(1);
});
