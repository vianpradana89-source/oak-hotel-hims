import { Router, type Request, type Response } from 'express';
import type { Pool } from 'pg';
import { hashPassword, isPlatformSuperAdmin } from '../auth/authService';
import { requireAuth, type AuthenticatedRequest } from '../auth/authMiddleware';

export function createUsersRouter(pool: Pool): Router {
  const router = Router();

  // All user management endpoints require authentication
  router.use(requireAuth);

  // 1. GET /api/users
  router.get('/', async (req: AuthenticatedRequest, res: Response) => {
    try {
      const propertyId = Number(req.query.property_id || req.query.propertyId || req.user?.property_id || 1);
      
      const result = await pool.query(
        `SELECT u.id, u.property_id, u.role_id, u.username, u.email,
                u.full_name, u.is_active, u.created_at, u.updated_at,
                r.name AS role_name,
                e.position, e.department, e.phone, e.employee_code
         FROM users u
         LEFT JOIN roles r ON r.id = u.role_id
         LEFT JOIN hr_employees e ON (LOWER(e.email) = LOWER(u.email) OR LOWER(e.username) = LOWER(u.username))
         WHERE u.property_id = $1
         ORDER BY u.id ASC`,
        [propertyId]
      );

      return res.json({
        status: 'OK',
        data: result.rows.map(row => ({
          id: Number(row.id),
          property_id: Number(row.property_id),
          role_id: row.role_id ? Number(row.role_id) : 1,
          role_name: row.role_name || 'Staff',
          username: row.username,
          email: row.email,
          full_name: row.full_name,
          position: row.position || row.role_name || 'Staff',
          department: row.department || 'Front Office',
          phone: row.phone || '',
          employee_code: row.employee_code || `EMP-${row.id}`,
          is_active: row.is_active !== false,
          created_at: row.created_at,
          updated_at: row.updated_at
        }))
      });
    } catch (err: any) {
      return res.status(500).json({ status: 'ERROR', code: 'INTERNAL_ERROR', message: err.message });
    }
  });

  // 2. POST /api/users - Create new employee / user
  router.post('/', async (req: AuthenticatedRequest, res: Response) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const {
        email,
        username,
        password,
        full_name,
        name,
        role,
        role_id,
        department,
        position,
        phone,
        property_id
      } = req.body;

      const propId = Number(property_id || req.user?.property_id || 1);
      const cleanEmail = (email || '').trim().toLowerCase();
      const cleanUsername = (username || cleanEmail.split('@')[0] || '').trim().toLowerCase();
      const cleanFullName = (full_name || name || '').trim();
      const initialPassword = password || 'OakHotel2026!';

      if (!cleanEmail || !cleanFullName) {
        throw Object.assign(new Error('Email dan Nama Lengkap wajib diisi.'), { statusCode: 400, code: 'INVALID_INPUT' });
      }

      // Resolve role_id
      let targetRoleId = Number(role_id);
      let targetRoleName = role || 'Front Office';

      if (!targetRoleId) {
        const roleQuery = await client.query(`SELECT id, name FROM roles WHERE LOWER(name) = LOWER($1) LIMIT 1`, [targetRoleName]);
        if (roleQuery.rows.length > 0) {
          targetRoleId = Number(roleQuery.rows[0].id);
          targetRoleName = roleQuery.rows[0].name;
        } else {
          targetRoleId = 2; // Default to Front Office
          targetRoleName = 'Front Office';
        }
      } else {
        const roleById = await client.query(`SELECT id, name FROM roles WHERE id = $1 LIMIT 1`, [targetRoleId]);
        if (roleById.rows.length > 0) {
          targetRoleName = roleById.rows[0].name;
        }
      }

      if (
        targetRoleId === 1 ||
        String(targetRoleName || '').trim().toLowerCase() === 'super admin'
      ) {
        const callerIsSuperAdmin = await isPlatformSuperAdmin(client, Number(req.user?.id));
        if (!callerIsSuperAdmin) {
          throw Object.assign(
            new Error('Akses ditolak: Hanya Super Admin yang dapat membuat atau menetapkan akun dengan role Super Admin.'),
            { statusCode: 403, code: 'FORBIDDEN_SUPER_ADMIN_ROLE' }
          );
        }
      }

      // Check existing email / username
      const dupCheck = await client.query(
        `SELECT id FROM users WHERE LOWER(email) = $1 OR LOWER(username) = $2 LIMIT 1`,
        [cleanEmail, cleanUsername]
      );

      if (dupCheck.rows.length > 0) {
        throw Object.assign(new Error(`Pengguna dengan email '${cleanEmail}' atau username '${cleanUsername}' sudah terdaftar.`), {
          statusCode: 400,
          code: 'USER_ALREADY_EXISTS'
        });
      }

      const passwordHash = await hashPassword(initialPassword);

      // Insert into users
      const userRes = await client.query(
        `INSERT INTO users (property_id, role_id, username, email, password_hash, full_name, is_active, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, TRUE, NOW(), NOW())
         RETURNING id, property_id, role_id, username, email, full_name, is_active, created_at`,
        [propId, targetRoleId, cleanUsername, cleanEmail, passwordHash, cleanFullName]
      );

      const createdUser = userRes.rows[0];

      // Sync into hr_employees table for unified staff directory
      const existingEmp = await client.query(
        `SELECT id FROM hr_employees WHERE LOWER(email) = $1 OR LOWER(username) = $2 LIMIT 1`,
        [cleanEmail, cleanUsername]
      );

      if (existingEmp.rows.length === 0) {
        let empCode = `EMP-U${String(createdUser.id).padStart(3, '0')}`;
        const codeCheck = await client.query('SELECT id FROM hr_employees WHERE employee_code = $1', [empCode]);
        if (codeCheck.rows.length > 0) {
          empCode = `EMP-U${createdUser.id}-${Date.now().toString().slice(-4)}`;
        }

        await client.query(
          `INSERT INTO hr_employees (
             property_id, employee_code, full_name, position, department,
             hire_date, monthly_salary, status, role, username, email, phone, is_active, created_at, updated_at
           )
           VALUES ($1, $2, $3, $4, $5, CURRENT_DATE, 0, 'ACTIVE', $6, $7, $8, $9, TRUE, NOW(), NOW())`,
          [
            propId,
            empCode,
            cleanFullName,
            position || targetRoleName,
            department || (targetRoleName === 'Housekeeping' ? 'Housekeeping' : 'Front Office'),
            targetRoleName,
            cleanUsername,
            cleanEmail,
            phone || null
          ]
        );
      } else {
        await client.query(
          `UPDATE hr_employees
           SET full_name = $1, position = $2, department = $3, role = $4, username = $5, phone = $6, is_active = TRUE, updated_at = NOW()
           WHERE id = $7`,
          [
            cleanFullName,
            position || targetRoleName,
            department || (targetRoleName === 'Housekeeping' ? 'Housekeeping' : 'Front Office'),
            targetRoleName,
            cleanUsername,
            phone || null,
            existingEmp.rows[0].id
          ]
        );
      }

      // Audit Log
      await client.query(
        `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id)
         VALUES ('USER_MANAGEMENT', 'USER_CREATED', 'USER', $1, $2, $3, $4)`,
        [
          String(createdUser.id),
          JSON.stringify({ email: cleanEmail, role: targetRoleName, full_name: cleanFullName }),
          req.user?.username || 'admin',
          propId
        ]
      );

      await client.query('COMMIT');

      return res.status(201).json({
        status: 'OK',
        message: 'Akun karyawan baru berhasil dibuat.',
        data: {
          id: Number(createdUser.id),
          username: createdUser.username,
          email: createdUser.email,
          full_name: createdUser.full_name,
          role_name: targetRoleName,
          role_id: targetRoleId,
          is_active: true,
          created_at: createdUser.created_at
        }
      });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      const statusCode = err.statusCode || 500;
      return res.status(statusCode).json({
        status: 'ERROR',
        code: err.code || 'USER_CREATION_FAILED',
        message: err.message || 'Gagal membuat akun karyawan.'
      });
    } finally {
      client.release();
    }
  });

  // 3. PUT /api/users/:id - Update employee / user
  router.put('/:id', async (req: AuthenticatedRequest, res: Response) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const userId = Number(req.params.id);
      const { full_name, name, role, role_id, email, phone, position, department } = req.body;
      const cleanFullName = full_name || name || undefined;

      let targetRoleId = role_id ? Number(role_id) : undefined;
      let targetRoleName = role;

      if (!targetRoleId && targetRoleName) {
        const rRes = await client.query(`SELECT id, name FROM roles WHERE LOWER(name) = LOWER($1) LIMIT 1`, [targetRoleName]);
        if (rRes.rows.length > 0) {
          targetRoleId = Number(rRes.rows[0].id);
          targetRoleName = rRes.rows[0].name;
        }
      } else if (targetRoleId) {
        const rById = await client.query(`SELECT id, name FROM roles WHERE id = $1 LIMIT 1`, [targetRoleId]);
        if (rById.rows.length > 0) {
          targetRoleName = rById.rows[0].name;
        }
      }

      const targetIsSuperAdmin = await isPlatformSuperAdmin(client, userId);
      const assigningSuperAdmin =
        targetRoleId === 1 ||
        String(targetRoleName || '').trim().toLowerCase() === 'super admin';
      if (targetIsSuperAdmin || assigningSuperAdmin) {
        const callerIsSuperAdmin = await isPlatformSuperAdmin(client, Number(req.user?.id));
        if (!callerIsSuperAdmin) {
          throw Object.assign(
            new Error('Akses ditolak: Hanya Super Admin yang dapat mengubah akun atau menetapkan role Super Admin.'),
            { statusCode: 403, code: 'FORBIDDEN_SUPER_ADMIN_ROLE' }
          );
        }
      }

      const updateRes = await client.query(
        `UPDATE users
         SET full_name = COALESCE($1, full_name),
             email = COALESCE($2, email),
             role_id = COALESCE($3, role_id),
             updated_at = NOW()
         WHERE id = $4
         RETURNING id, username, email, full_name, role_id, is_active`,
        [cleanFullName, email ? email.trim().toLowerCase() : null, targetRoleId, userId]
      );

      if (updateRes.rows.length === 0) {
        throw Object.assign(new Error('User tidak ditemukan.'), { statusCode: 404, code: 'USER_NOT_FOUND' });
      }

      // Sync with hr_employees
      await client.query(
        `UPDATE hr_employees
         SET full_name = COALESCE($1, full_name),
             role = COALESCE($2, role),
             email = COALESCE($3, email),
             phone = COALESCE($4, phone),
             position = COALESCE($5, position),
             department = COALESCE($6, department),
             updated_at = NOW()
         WHERE email = $7 OR username = (SELECT username FROM users WHERE id = $8)`,
        [full_name, targetRoleName, email, phone, position, department, email, userId]
      );

      await client.query('COMMIT');

      return res.json({
        status: 'OK',
        message: 'Data karyawan berhasil diperbarui.',
        data: updateRes.rows[0]
      });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      const statusCode = err.statusCode || 500;
      return res.status(statusCode).json({
        status: 'ERROR',
        code: err.code || 'UPDATE_FAILED',
        message: err.message
      });
    } finally {
      client.release();
    }
  });

  // 4. PATCH /api/users/:id/status - Toggle active/inactive
  router.patch('/:id/status', async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = Number(req.params.id);
      const { is_active } = req.body;
      const targetActive = Boolean(is_active);

      // Prevent disabling own account
      if (userId === req.user?.id && !targetActive) {
        return res.status(400).json({
          status: 'ERROR',
          code: 'CANNOT_DEACTIVATE_SELF',
          message: 'Anda tidak dapat menonaktifkan akun Anda sendiri yang sedang aktif digunakan.'
        });
      }

      if (await isPlatformSuperAdmin(pool, userId)) {
        const callerIsSuperAdmin = await isPlatformSuperAdmin(pool, Number(req.user?.id));
        if (!callerIsSuperAdmin) {
          return res.status(403).json({
            status: 'ERROR',
            code: 'FORBIDDEN_SUPER_ADMIN_ROLE',
            message: 'Akses ditolak: Hanya Super Admin yang dapat mengubah status akun Super Admin.'
          });
        }
      }

      const resUpdate = await pool.query(
        `UPDATE users SET is_active = $1, updated_at = NOW() WHERE id = $2 RETURNING id, email, full_name, is_active`,
        [targetActive, userId]
      );

      if (resUpdate.rows.length === 0) {
        return res.status(404).json({ status: 'ERROR', code: 'USER_NOT_FOUND', message: 'User tidak ditemukan.' });
      }

      // Sync hr_employees
      await pool.query(
        `UPDATE hr_employees SET is_active = $1, updated_at = NOW() WHERE email = $2`,
        [targetActive, resUpdate.rows[0].email]
      );

      return res.json({
        status: 'OK',
        message: `Akun karyawan berhasil ${targetActive ? 'diaktifkan' : 'dinonaktifkan'}.`,
        data: resUpdate.rows[0]
      });
    } catch (err: any) {
      return res.status(500).json({ status: 'ERROR', code: 'INTERNAL_ERROR', message: err.message });
    }
  });

  // 5. POST /api/users/:id/reset-password - Admin password reset
  router.post('/:id/reset-password', async (req: AuthenticatedRequest, res: Response) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const userId = Number(req.params.id);
      const { new_password } = req.body;
      const passwordToSet = new_password || 'OakHotel2026!';

      if (passwordToSet.length < 6) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          status: 'ERROR',
          code: 'WEAK_PASSWORD',
          message: 'Password minimal harus 6 karakter.'
        });
      }

      const userRes = await client.query('SELECT * FROM users WHERE id = $1', [userId]);
      if (userRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ status: 'ERROR', code: 'USER_NOT_FOUND', message: 'User tidak ditemukan.' });
      }

      if (await isPlatformSuperAdmin(client, userId)) {
        const callerIsSuperAdmin = await isPlatformSuperAdmin(client, Number(req.user?.id));
        if (!callerIsSuperAdmin) {
          await client.query('ROLLBACK');
          return res.status(403).json({
            status: 'ERROR',
            code: 'FORBIDDEN_SUPER_ADMIN_ROLE',
            message: 'Akses ditolak: Hanya Super Admin yang dapat mereset password akun Super Admin.'
          });
        }
      }

      const targetUser = userRes.rows[0];
      const passwordHash = await hashPassword(passwordToSet);

      const hasEmployee = Boolean(targetUser.employee_id);
      const accountStatusToSet = hasEmployee ? 'FIRST_LOGIN_REQUIRED' : targetUser.account_status;

      const resUpdate = await client.query(
        `UPDATE users
         SET password_hash = $1,
             must_change_password = TRUE,
             account_status = $2,
             updated_at = NOW()
         WHERE id = $3
         RETURNING id, username, email, account_status, must_change_password, employee_id, property_id`,
        [passwordHash, accountStatusToSet, userId]
      );

      let faceRevoked = false;
      if (hasEmployee) {
        const revokeRes = await client.query(
          `UPDATE employee_face_enrollments
           SET status = 'REVOKED',
               revoked_at = NOW(),
               revoked_by_user_id = $1,
               revocation_reason = 'HR_PASSWORD_RESET',
               updated_at = NOW()
           WHERE employee_id = $2 AND property_id = $3 AND status = 'ACTIVE'
           RETURNING id, reference_photo_storage_key, reference_photo_hash`,
          [req.user?.id || null, targetUser.employee_id, targetUser.property_id]
        );

        faceRevoked = revokeRes.rows.length > 0;

        for (const faceRow of revokeRes.rows) {
          await client.query(
            `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
              'AUTH',
              'FACE_ENROLLMENT_REVOKED_FOR_PASSWORD_RESET',
              'EMPLOYEE_FACE_ENROLLMENT',
              String(faceRow.id),
              JSON.stringify({
                employee_id: targetUser.employee_id,
                target_user_id: targetUser.id,
                revoked_by_user_id: req.user?.id || null,
                revoked_by_name: req.user?.full_name || 'Admin',
                revocation_reason: 'HR_PASSWORD_RESET',
                storage_key: faceRow.reference_photo_storage_key,
                photo_hash: faceRow.reference_photo_hash
              }),
              req.user?.username || 'ADMIN',
              targetUser.property_id
            ]
          );
        }

        await client.query(
          `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            'AUTH',
            'FACE_REENROLLMENT_REQUIRED',
            'USER_AUTH',
            String(targetUser.id),
            JSON.stringify({
              employee_id: targetUser.employee_id,
              target_user_id: targetUser.id,
              reason: 'HR_PASSWORD_RESET',
              prior_active_face_revoked: faceRevoked
            }),
            req.user?.username || 'ADMIN',
            targetUser.property_id
          ]
        );
      }

      // Audit log on USER_AUTH
      await client.query(
        `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          'USERS',
          'PASSWORD_RESET',
          'USER_AUTH',
          String(targetUser.id),
          JSON.stringify({
            target_user_id: targetUser.id,
            employee_id: targetUser.employee_id,
            account_status: accountStatusToSet,
            must_change_password: true,
            face_revoked: faceRevoked
          }),
          req.user?.username || 'ADMIN',
          targetUser.property_id
        ]
      );

      await client.query('COMMIT');

      return res.json({
        status: 'OK',
        message: 'Password karyawan berhasil direset.',
        data: {
          user: resUpdate.rows[0],
          temporary_password: passwordToSet,
          face_revoked: faceRevoked
        }
      });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return res.status(500).json({ status: 'ERROR', code: 'INTERNAL_ERROR', message: err.message });
    } finally {
      client.release();
    }
  });

  return router;
}
