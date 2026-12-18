/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore v1.7 — Parameterized PostgreSQL Queries for Nutritionist-Client Links
 */

import crypto from 'node:crypto';
import { query, withTransaction } from './neonPool.js';

export type NutritionistLinkStatus = 'pending' | 'active' | 'revoked';

export interface NutritionistClientLinkRow {
  id: string;
  nutritionistId: string;
  clientId: string;
  status: NutritionistLinkStatus;
  coachNote: string;
  createdAt: string;
  updatedAt: string;
}

export interface NutritionistClientWithUserRow extends NutritionistClientLinkRow {
  clientEmail: string;
  clientDisplayName: string;
  clientAccountStatus: string;
  clientGoal: string | null;
}

export interface ClientNutritionistWithUserRow extends NutritionistClientLinkRow {
  nutritionistEmail: string;
  nutritionistDisplayName: string;
}

function toIsoString(val: unknown): string {
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString();
  }
  if (typeof val === 'string' && val.trim()) {
    return val.trim();
  }
  return new Date().toISOString();
}

export async function findActiveNutritionistClientLink(
  nutritionistId: string,
  clientId: string
): Promise<NutritionistClientLinkRow | null> {
  const res = await query<{
    id: string;
    nutritionist_id: string;
    client_id: string;
    status: NutritionistLinkStatus;
    coach_note: string;
    created_at: Date | string;
    updated_at: Date | string;
  }>(
    `SELECT id, nutritionist_id, client_id, status, coach_note, created_at, updated_at
     FROM nutritionist_clients
     WHERE nutritionist_id = $1 AND client_id = $2 AND status = 'active'
     LIMIT 1`,
    [nutritionistId, clientId]
  );

  const row = res.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    nutritionistId: row.nutritionist_id,
    clientId: row.client_id,
    status: row.status,
    coachNote: row.coach_note || '',
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

export async function listNutritionistClientLinks(
  nutritionistId: string
): Promise<NutritionistClientWithUserRow[]> {
  const res = await query<{
    id: string;
    nutritionist_id: string;
    client_id: string;
    status: NutritionistLinkStatus;
    coach_note: string;
    created_at: Date | string;
    updated_at: Date | string;
    client_email: string;
    client_display_name: string;
    client_status: string;
    client_goal: string | null;
  }>(
    `SELECT
       nc.id,
       nc.nutritionist_id,
       nc.client_id,
       nc.status,
       nc.coach_note,
       nc.created_at,
       nc.updated_at,
       u.email AS client_email,
       u.display_name AS client_display_name,
       u.status AS client_status,
       u.profile_json->>'goal' AS client_goal
     FROM nutritionist_clients nc
     INNER JOIN users u ON u.uid = nc.client_id
     WHERE nc.nutritionist_id = $1
       AND nc.status IN ('active', 'pending')
     ORDER BY
       CASE nc.status WHEN 'active' THEN 0 ELSE 1 END,
       nc.updated_at DESC`,
    [nutritionistId]
  );

  return res.rows.map(row => ({
    id: row.id,
    nutritionistId: row.nutritionist_id,
    clientId: row.client_id,
    status: row.status,
    coachNote: row.coach_note || '',
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
    clientEmail: row.client_email,
    clientDisplayName: row.client_display_name || row.client_email,
    clientAccountStatus: row.client_status || 'active',
    clientGoal: row.client_goal ?? null,
  }));
}

export async function findUserAccountByEmail(email: string): Promise<{
  uid: string;
  email: string;
  displayName: string;
  role: string;
  status: string;
} | null> {
  const normalized = email.trim().toLowerCase();
  const res = await query<{
    uid: string;
    email: string;
    display_name: string;
    role: string;
    status: string;
  }>(
    `SELECT uid, email, display_name, role, status
     FROM users
     WHERE LOWER(email) = $1
     LIMIT 1`,
    [normalized]
  );

  const row = res.rows[0];
  if (!row) return null;
  return {
    uid: row.uid,
    email: row.email,
    displayName: row.display_name || row.email,
    role: row.role,
    status: row.status,
  };
}

export async function findUserBasicInfoByUid(uid: string): Promise<{
  uid: string;
  email: string;
  displayName: string;
  goal: string | null;
} | null> {
  const res = await query<{
    uid: string;
    email: string;
    display_name: string;
    goal: string | null;
  }>(
    `SELECT uid, email, display_name, profile_json->>'goal' AS goal
     FROM users
     WHERE uid = $1
     LIMIT 1`,
    [uid]
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    uid: row.uid,
    email: row.email,
    displayName: row.display_name || row.email,
    goal: row.goal ?? null,
  };
}

export async function createOrRefreshPendingClientLink(
  nutritionistId: string,
  clientId: string,
  coachNote?: string
): Promise<{ link: NutritionistClientLinkRow; alreadyPending: boolean }> {
  const cleanNote = typeof coachNote === 'string' ? coachNote.trim().slice(0, 600) : undefined;

  return withTransaction(async client => {
    const existingRes = await client.query<{
      id: string;
      nutritionist_id: string;
      client_id: string;
      status: NutritionistLinkStatus;
      coach_note: string;
      created_at: Date | string;
      updated_at: Date | string;
    }>(
      `SELECT id, nutritionist_id, client_id, status, coach_note, created_at, updated_at
       FROM nutritionist_clients
       WHERE nutritionist_id = $1 AND client_id = $2
       FOR UPDATE`,
      [nutritionistId, clientId]
    );

    const existing = existingRes.rows[0];
    if (existing) {
      if (existing.status === 'active') {
        throw new Error('CLIENT_ALREADY_ACTIVE');
      }

      const nextNote = cleanNote !== undefined ? cleanNote : existing.coach_note || '';
      const updatedRes = await client.query<{
        id: string;
        nutritionist_id: string;
        client_id: string;
        status: NutritionistLinkStatus;
        coach_note: string;
        created_at: Date | string;
        updated_at: Date | string;
      }>(
        `UPDATE nutritionist_clients
         SET status = 'pending',
             coach_note = $3,
             updated_at = NOW()
         WHERE id = $1 AND nutritionist_id = $2
         RETURNING id, nutritionist_id, client_id, status, coach_note, created_at, updated_at`,
        [existing.id, nutritionistId, nextNote]
      );
      const row = updatedRes.rows[0];
      return {
        alreadyPending: existing.status === 'pending',
        link: {
          id: row.id,
          nutritionistId: row.nutritionist_id,
          clientId: row.client_id,
          status: row.status,
          coachNote: row.coach_note || '',
          createdAt: toIsoString(row.created_at),
          updatedAt: toIsoString(row.updated_at),
        },
      };
    }

    const newId = crypto.randomUUID();
    const insertedRes = await client.query<{
      id: string;
      nutritionist_id: string;
      client_id: string;
      status: NutritionistLinkStatus;
      coach_note: string;
      created_at: Date | string;
      updated_at: Date | string;
    }>(
      `INSERT INTO nutritionist_clients (
         id, nutritionist_id, client_id, status, coach_note, created_at, updated_at
       ) VALUES ($1, $2, $3, 'pending', $4, NOW(), NOW())
       RETURNING id, nutritionist_id, client_id, status, coach_note, created_at, updated_at`,
      [newId, nutritionistId, clientId, cleanNote ?? '']
    );
    const row = insertedRes.rows[0];
    return {
      alreadyPending: false,
      link: {
        id: row.id,
        nutritionistId: row.nutritionist_id,
        clientId: row.client_id,
        status: row.status,
        coachNote: row.coach_note || '',
        createdAt: toIsoString(row.created_at),
        updatedAt: toIsoString(row.updated_at),
      },
    };
  });
}

export async function updateActiveLinkCoachNote(
  nutritionistId: string,
  clientId: string,
  coachNote: string
): Promise<NutritionistClientLinkRow | null> {
  const res = await query<{
    id: string;
    nutritionist_id: string;
    client_id: string;
    status: NutritionistLinkStatus;
    coach_note: string;
    created_at: Date | string;
    updated_at: Date | string;
  }>(
    `UPDATE nutritionist_clients
     SET coach_note = $3,
         updated_at = NOW()
     WHERE nutritionist_id = $1 AND client_id = $2 AND status = 'active'
     RETURNING id, nutritionist_id, client_id, status, coach_note, created_at, updated_at`,
    [nutritionistId, clientId, coachNote.trim().slice(0, 600)]
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    nutritionistId: row.nutritionist_id,
    clientId: row.client_id,
    status: row.status,
    coachNote: row.coach_note || '',
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

export async function listClientNutritionistLinks(
  clientId: string
): Promise<ClientNutritionistWithUserRow[]> {
  const res = await query<{
    id: string;
    nutritionist_id: string;
    client_id: string;
    status: NutritionistLinkStatus;
    coach_note: string;
    created_at: Date | string;
    updated_at: Date | string;
    nutritionist_email: string;
    nutritionist_display_name: string;
  }>(
    `SELECT
       nc.id,
       nc.nutritionist_id,
       nc.client_id,
       nc.status,
       nc.coach_note,
       nc.created_at,
       nc.updated_at,
       u.email AS nutritionist_email,
       u.display_name AS nutritionist_display_name
     FROM nutritionist_clients nc
     INNER JOIN users u ON u.uid = nc.nutritionist_id
     WHERE nc.client_id = $1
       AND nc.status IN ('active', 'pending')
     ORDER BY
       CASE nc.status WHEN 'active' THEN 0 ELSE 1 END,
       nc.updated_at DESC`,
    [clientId]
  );

  return res.rows.map(row => ({
    id: row.id,
    nutritionistId: row.nutritionist_id,
    clientId: row.client_id,
    status: row.status,
    coachNote: row.coach_note || '',
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
    nutritionistEmail: row.nutritionist_email,
    nutritionistDisplayName: row.nutritionist_display_name || row.nutritionist_email,
  }));
}

export async function respondToClientNutritionistLink(
  clientId: string,
  params: {
    linkId?: string;
    nutritionistId?: string;
    action: 'accept' | 'revoke';
  }
): Promise<NutritionistClientLinkRow> {
  return withTransaction(async client => {
    const res = params.linkId
      ? await client.query<{
          id: string;
          nutritionist_id: string;
          client_id: string;
          status: NutritionistLinkStatus;
          coach_note: string;
          created_at: Date | string;
          updated_at: Date | string;
        }>(
          `SELECT id, nutritionist_id, client_id, status, coach_note, created_at, updated_at
           FROM nutritionist_clients
           WHERE id = $1 AND client_id = $2
           FOR UPDATE`,
          [params.linkId, clientId]
        )
      : params.nutritionistId
        ? await client.query<{
            id: string;
            nutritionist_id: string;
            client_id: string;
            status: NutritionistLinkStatus;
            coach_note: string;
            created_at: Date | string;
            updated_at: Date | string;
          }>(
            `SELECT id, nutritionist_id, client_id, status, coach_note, created_at, updated_at
             FROM nutritionist_clients
             WHERE nutritionist_id = $1 AND client_id = $2
             FOR UPDATE`,
            [params.nutritionistId, clientId]
          )
        : await client.query<{
            id: string;
            nutritionist_id: string;
            client_id: string;
            status: NutritionistLinkStatus;
            coach_note: string;
            created_at: Date | string;
            updated_at: Date | string;
          }>(
            `SELECT id, nutritionist_id, client_id, status, coach_note, created_at, updated_at
             FROM nutritionist_clients
             WHERE client_id = $1 AND status IN ('active', 'pending')
             ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END, updated_at DESC
             LIMIT 1
             FOR UPDATE`,
            [clientId]
          );

    const target = res.rows[0];
    if (!target) {
      throw new Error('LINK_NOT_FOUND');
    }

    if (params.action === 'accept') {
      if (target.status !== 'pending') {
        if (target.status === 'active') {
          return {
            id: target.id,
            nutritionistId: target.nutritionist_id,
            clientId: target.client_id,
            status: target.status,
            coachNote: target.coach_note || '',
            createdAt: toIsoString(target.created_at),
            updatedAt: toIsoString(target.updated_at),
          };
        }
        throw new Error('LINK_NOT_PENDING');
      }

      await client.query(
        `UPDATE nutritionist_clients
         SET status = 'revoked', updated_at = NOW()
         WHERE client_id = $1 AND status = 'active' AND id <> $2`,
        [clientId, target.id]
      );

      const upd = await client.query<{
        id: string;
        nutritionist_id: string;
        client_id: string;
        status: NutritionistLinkStatus;
        coach_note: string;
        created_at: Date | string;
        updated_at: Date | string;
      }>(
        `UPDATE nutritionist_clients
         SET status = 'active', updated_at = NOW()
         WHERE id = $1 AND client_id = $2
         RETURNING id, nutritionist_id, client_id, status, coach_note, created_at, updated_at`,
        [target.id, clientId]
      );
      const row = upd.rows[0];
      return {
        id: row.id,
        nutritionistId: row.nutritionist_id,
        clientId: row.client_id,
        status: row.status,
        coachNote: row.coach_note || '',
        createdAt: toIsoString(row.created_at),
        updatedAt: toIsoString(row.updated_at),
      };
    }

    if (target.status === 'revoked') {
      return {
        id: target.id,
        nutritionistId: target.nutritionist_id,
        clientId: target.client_id,
        status: target.status,
        coachNote: target.coach_note || '',
        createdAt: toIsoString(target.created_at),
        updatedAt: toIsoString(target.updated_at),
      };
    }

    const upd = await client.query<{
      id: string;
      nutritionist_id: string;
      client_id: string;
      status: NutritionistLinkStatus;
      coach_note: string;
      created_at: Date | string;
      updated_at: Date | string;
    }>(
      `UPDATE nutritionist_clients
       SET status = 'revoked', updated_at = NOW()
       WHERE id = $1 AND client_id = $2
       RETURNING id, nutritionist_id, client_id, status, coach_note, created_at, updated_at`,
      [target.id, clientId]
    );
    const row = upd.rows[0];
    return {
      id: row.id,
      nutritionistId: row.nutritionist_id,
      clientId: row.client_id,
      status: row.status,
      coachNote: row.coach_note || '',
      createdAt: toIsoString(row.created_at),
      updatedAt: toIsoString(row.updated_at),
    };
  });
}
