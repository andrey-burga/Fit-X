/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Temporary Zoho Catalyst SDK Type & Stub Replacements
 * Allows `server/` to compile cleanly without `@zcatalyst/*` packages while
 * migrating persistence and authentication to Render + Neon PostgreSQL.
 */

export const USER_STATUS = {
  ACTIVE: 'ACTIVE',
  DISABLED: 'DISABLED',
  ENABLE: 'ENABLE',
  DISABLE: 'DISABLE',
} as const;

export type USER_STATUS = (typeof USER_STATUS)[keyof typeof USER_STATUS] | string;

export interface RealCatalystUser {
  zuid: string;
  user_id: string;
  status: string;
  is_confirmed: boolean;
  email_id: string;
  org_id?: string;
  first_name?: string;
  last_name?: string;
  role_details?: { role_name?: string; role_id?: string };
  created_time?: string;
  modified_time?: string;
}

export type Authentication = Record<string, unknown>;

export const CONSTANTS = {
  CSRF_TOKEN_NAME: 'ZD_CSRF_TOKEN',
  CATALYST_ORIGIN: 'https://api.catalyst.zoho.com',
  ACCOUNTS_ORIGIN: 'https://accounts.zoho.com',
  SERVED_BY_CLI_HEADER: 'x-zc-served-by-cli',
  CREDENTIAL_TYPE: {
    token: 'token',
  },
  CREDENTIAL_USER: {
    user: 'user',
    admin: 'admin',
  },
  CREDENTIAL_HEADER: {
    user_token: 'x-zc-user-cred-token',
    user_cred_type: 'x-zc-user-cred-type',
    cookie: 'x-zc-cookie',
    user: 'x-zc-user-type',
    admin_cred_type: 'x-zc-admin-cred-type',
    admin_token: 'x-zc-admin-cred-token',
  },
  PROJECT_HEADER: {
    id: 'x-zc-projectid',
    key: 'x-zc-project-key',
    environment: 'x-zc-environment',
    domain: 'x-zc-project-domain',
  },
  DOMAIN_HEADER: {
    api: 'x-zc-api-domain',
    authPortal: 'x-zc-accounts-domain',
  },
} as const;

export class AccessTokenCredential {
  public readonly access_token: string;
  constructor(opts: { access_token: string }) {
    this.access_token = opts.access_token;
  }
  getCurrentUser(): string {
    return CONSTANTS.CREDENTIAL_USER.user;
  }
  getCurrentUserType(): string {
    return CONSTANTS.CREDENTIAL_USER.user;
  }
  async authenticateRequest(req: { headers?: Record<string, string> }): Promise<void> {
    if (req.headers) {
      req.headers.Authorization = `Zoho-oauthtoken ${this.access_token}`;
    }
  }
}

export class RefreshTokenCredential {
  public readonly config: Record<string, string | undefined>;
  constructor(opts: {
    client_id?: string;
    client_secret?: string;
    refresh_token?: string;
    auth_url?: string;
    clientId?: string;
    clientSecret?: string;
    refreshToken?: string;
    accountsUrl?: string;
  }) {
    this.config = { ...opts };
  }
  async authenticateRequest(_req: { headers?: Record<string, string> }): Promise<void> {
    throw new Error('LEGACY_CATALYST_SDK_REMOVED: Migrate auth/admin credentials to PostgreSQL + custom auth.');
  }
}

export interface CatalystAppConfig {
  projectId: string;
  projectKey: string;
  projectSecretKey?: string;
  projectDomain: string;
  environment?: string;
  origin?: string;
  apiDomain?: string;
  authPortalDomain?: string;
  servedByCLI?: boolean;
  credential?: unknown;
  [key: string]: unknown;
}

export class CatalystApp {
  public readonly config: CatalystAppConfig;
  public readonly credential: unknown;

  constructor(config: Partial<CatalystAppConfig> = {}) {
    this.config = {
      projectId: String(config.projectId ?? ''),
      projectKey: String(config.projectKey ?? ''),
      projectDomain: String(config.projectDomain ?? ''),
      ...config,
    };
    this.credential = config.credential;
  }

  async authenticateRequest(req: { headers?: Record<string, string> }): Promise<void> {
    if (
      this.credential &&
      typeof (this.credential as { authenticateRequest?: unknown }).authenticateRequest === 'function'
    ) {
      await (this.credential as { authenticateRequest: (r: { headers?: Record<string, string> }) => Promise<void> }).authenticateRequest(req);
    }
  }
}

export class ZCAuth {
  init(
    options: Record<string, unknown>,
    _config?: { type?: string; scope?: string; appName?: string }
  ): CatalystApp {
    return new CatalystApp(options);
  }
}

export class UserManagement {
  constructor(private readonly _app: CatalystApp) {}

  async getCurrentUser(): Promise<RealCatalystUser> {
    throw new Error('LEGACY_CATALYST_SDK_REMOVED: Custom auth provider pending Neon DB migration.');
  }

  async getUserDetails(_userId: string): Promise<RealCatalystUser> {
    throw new Error('LEGACY_CATALYST_SDK_REMOVED: Custom auth provider pending Neon DB migration.');
  }

  async updateUserStatus(_userId: string, _status: USER_STATUS): Promise<boolean> {
    throw new Error('LEGACY_CATALYST_SDK_REMOVED: Custom auth provider pending Neon DB migration.');
  }

  async resetPassword(
    _email: string,
    _opts?: { platform_type?: string; redirect_url?: string }
  ): Promise<void> {
    throw new Error('LEGACY_CATALYST_SDK_REMOVED: Custom auth provider pending Neon DB migration.');
  }
}

export const NoSQLEnum = {
  NoSQLOperator: {
    EQUALS: 'equals',
    NOT_EQUALS: 'not_equals',
    LESS_THAN: 'less_than',
    LESS_EQUAL: 'less_equal',
    GREATER_THAN: 'greater_than',
    GREATER_EQUAL: 'greater_equal',
    BETWEEN: 'between',
    BEGINS_WITH: 'begins_with',
    IN: 'in',
  },
  NoSQLConditionGroupOperator: {
    AND: 'AND',
    OR: 'OR',
  },
  NoSQLCrudOperation: {
    UPDATE: 'UPDATE',
  },
} as const;

export const NoSQLUpdateOperationType = {
  PUT: 'PUT',
  DELETE: 'DELETE',
} as const;

export type TNoSQLAttribute = Record<string, unknown>;

export const NoSQLMarshall = {
  make(val: unknown, _opts?: { removeUndefinedValues?: boolean }): TNoSQLAttribute {
    if (typeof val === 'number') return { N: String(val) };
    if (typeof val === 'string') return { S: val };
    if (typeof val === 'boolean') return { BOOL: val };
    if (val === null) return { NULL: true };
    if (Array.isArray(val)) return { L: val.map(v => NoSQLMarshall.make(v)) };
    if (typeof val === 'object') {
      const m: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        if (v !== undefined) m[k] = NoSQLMarshall.make(v);
      }
      return { M: m };
    }
    return { S: String(val) };
  },
  makeNumber(val: number): TNoSQLAttribute {
    return { N: String(val) };
  },
  makeString(val: string): TNoSQLAttribute {
    return { S: val };
  },
  makeList(val: unknown[]): TNoSQLAttribute {
    return { L: val.map(v => NoSQLMarshall.make(v)) };
  },
};

function unmarshallAttribute(attr: unknown): unknown {
  if (!attr || typeof attr !== 'object' || Array.isArray(attr)) {
    return attr;
  }
  const rec = attr as Record<string, unknown>;
  if ('S' in rec && typeof rec.S === 'string') return rec.S;
  if ('N' in rec) return Number(rec.N);
  if ('BOOL' in rec) return Boolean(rec.BOOL);
  if ('NULL' in rec) return null;
  if ('L' in rec && Array.isArray(rec.L)) return rec.L.map(unmarshallAttribute);
  if ('M' in rec && rec.M && typeof rec.M === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rec.M as Record<string, unknown>)) {
      out[k] = unmarshallAttribute(v);
    }
    return out;
  }
  return attr;
}

export class NoSQLItem {
  private readonly raw: Record<string, unknown>;
  private readonly plain?: Record<string, unknown>;

  constructor(raw: Record<string, unknown>, plain?: Record<string, unknown>) {
    this.raw = raw;
    this.plain = plain;
  }

  static from(
    obj: Record<string, unknown>,
    _opts?: { removeUndefinedValues?: boolean }
  ): NoSQLItem {
    const clean: Record<string, unknown> = {};
    const marshalled: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v !== undefined) {
        clean[k] = v;
        marshalled[k] = NoSQLMarshall.make(v);
      }
    }
    return new NoSQLItem(marshalled, clean);
  }

  to(): Record<string, unknown> {
    if (this.plain) return { ...this.plain };
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(this.raw)) {
      out[k] = unmarshallAttribute(v);
    }
    return out;
  }

  toJSON(): Record<string, unknown> {
    return { ...this.raw };
  }
}

export interface INoSQLCondition {
  attribute?: string[];
  operator?: string;
  value?: TNoSQLAttribute;
  function?: {
    function_name: string;
    args: Array<Record<string, unknown>>;
  };
  negate?: boolean;
  group_operator?: string;
  group?: INoSQLCondition[];
}

export interface INoSQLUpdateAttrOp {
  operation_type: (typeof NoSQLUpdateOperationType)[keyof typeof NoSQLUpdateOperationType];
  attribute_path: string[];
  update_value?: TNoSQLAttribute;
  update_function?: {
    function_name: 'add' | 'subtract';
    args: Array<Record<string, unknown>>;
  };
}

export interface INoSQLUpdateItem {
  keys: NoSQLItem;
  update_attributes: INoSQLUpdateAttrOp[];
  condition?: INoSQLCondition;
  return?: 'NEW' | 'OLD' | 'NULL';
}

export interface INoSQLFetchItem {
  keys: NoSQLItem[];
  consistent_read?: boolean;
  required_attributes?: Array<Array<string>>;
}

export interface INoSQLQuery {
  key_condition: INoSQLCondition;
  consistent_read?: boolean;
  forward_scan?: boolean;
  limit?: number;
  start_key?: NoSQLItem;
}

export interface INoSQLInsertItem {
  item: NoSQLItem;
  condition?: INoSQLCondition;
}

export interface INoSQLDeleteItem {
  keys: NoSQLItem;
  condition?: INoSQLCondition;
}

export interface NoSQLDataEntry {
  status: string;
  item?: NoSQLItem;
  old_item?: NoSQLItem;
}

export interface NoSQLResponse {
  size: number;
  operation?: string;
  start_key?: NoSQLItem;
  get?: NoSQLDataEntry[];
  create?: NoSQLDataEntry[];
  update?: NoSQLDataEntry[];
  delete?: NoSQLDataEntry[];
}

type TableNameLiteral = 'Users' | 'UserData' | 'AdminInvitations' | 'AuditLogs' | 'SystemControl';

function resolveTableName(rawId: string | undefined): TableNameLiteral {
  const valid: readonly TableNameLiteral[] = [
    'Users',
    'UserData',
    'AdminInvitations',
    'AuditLogs',
    'SystemControl',
  ];
  if (rawId && valid.includes(rawId as TableNameLiteral)) {
    return rawId as TableNameLiteral;
  }
  throw new Error(`UNKNOWN_TABLE: '${rawId ?? ''}' is not a valid VigorCore table.`);
}

function toInternalCondition(cond: INoSQLCondition | undefined): any {
  if (!cond) return undefined;
  if (cond.group_operator && Array.isArray(cond.group)) {
    return {
      type: cond.group_operator === 'OR' ? 'or' : 'and',
      conditions: cond.group.map(c => toInternalCondition(c)),
    };
  }
  if (cond.function?.function_name === 'attribute_exists') {
    const arg0 = cond.function.args?.[0] as { attribute_path?: string[] } | undefined;
    const attr = arg0?.attribute_path?.[0] ?? 'pk';
    return {
      type: cond.negate ? 'attribute_not_exists' : 'attribute_exists',
      attr,
    };
  }
  const attr = cond.attribute?.[0];
  if (!attr) return undefined;
  const val = unmarshallAttribute(cond.value);
  switch (cond.operator) {
    case 'equals':
      return { type: 'equals', attr, value: val };
    case 'not_equals':
      return { type: 'not_equals', attr, value: val };
    case 'less_than':
      return { type: 'lt', attr, value: Number(val) };
    case 'less_equal':
      return { type: 'lte', attr, value: Number(val) };
    case 'greater_than':
      return { type: 'gt', attr, value: Number(val) };
    case 'greater_equal':
      return { type: 'gte', attr, value: Number(val) };
    case 'begins_with':
      return { type: 'begins_with', attr, prefix: String(val ?? '') };
    case 'in':
      return { type: 'in', attr, values: Array.isArray(val) ? val : [] };
    case 'between': {
      const pair = Array.isArray(val) ? val : [undefined, undefined];
      return { type: 'between', attr, low: pair[0], high: pair[1] };
    }
    default:
      return undefined;
  }
}

function extractQueryParts(
  cond: INoSQLCondition
): {
  partitionKeyValue: string;
  sortKeyEquals?: string;
  sortKeyPrefix?: string;
  sortKeyBetween?: [string, string];
} {
  const leafList: INoSQLCondition[] =
    Array.isArray(cond.group) && cond.group.length > 0 ? cond.group : [cond];
  const pkLeaf = leafList[0];
  const partitionKeyValue = String(unmarshallAttribute(pkLeaf?.value) ?? '');
  const skLeaf = leafList[1];
  if (!skLeaf) {
    return { partitionKeyValue };
  }
  const skVal = unmarshallAttribute(skLeaf.value);
  if (skLeaf.operator === 'equals') {
    return { partitionKeyValue, sortKeyEquals: String(skVal ?? '') };
  }
  if (skLeaf.operator === 'begins_with') {
    return { partitionKeyValue, sortKeyPrefix: String(skVal ?? '') };
  }
  if (skLeaf.operator === 'between' && Array.isArray(skVal)) {
    return {
      partitionKeyValue,
      sortKeyBetween: [String(skVal[0] ?? ''), String(skVal[1] ?? '')],
    };
  }
  return { partitionKeyValue };
}

export class NoSQLTable {
  constructor(
    private readonly handler?: { send?: () => Promise<{ data?: { data?: Record<string, unknown> } }> },
    private readonly _opts?: { tableId?: string }
  ) {}

  private async getPostgresAdapter() {
    const { PostgresStoreAdapter } = await import('../db/postgresStoreAdapter.js');
    return new PostgresStoreAdapter();
  }

  async fetchItem(payload: INoSQLFetchItem): Promise<NoSQLResponse> {
    const table = resolveTableName(this._opts?.tableId);
    const adapter = await this.getPostgresAdapter();
    const rawKey = payload.keys[0]?.to() ?? {};
    const found = await adapter.fetchItem(
      table,
      {
        pk: String(rawKey.pk ?? ''),
        ...(rawKey.sk !== undefined ? { sk: String(rawKey.sk) } : {}),
      },
      { consistent_read: payload.consistent_read }
    );
    return {
      size: found ? 1 : 0,
      operation: 'GET',
      get: found
        ? [{ status: 'Success', item: NoSQLItem.from(found) }]
        : [{ status: 'CriteriaMismatch' }],
    };
  }

  async insertItems(...payloads: INoSQLInsertItem[]): Promise<NoSQLResponse> {
    const table = resolveTableName(this._opts?.tableId);
    const adapter = await this.getPostgresAdapter();
    const create: NoSQLDataEntry[] = [];
    for (const p of payloads) {
      const item = p.item.to();
      const res = await adapter.insertItem(table, item, toInternalCondition(p.condition));
      create.push({
        status: res.inserted ? 'Success' : res.error || 'ConditionMismatch',
        ...(res.inserted ? { item: NoSQLItem.from(item) } : {}),
      });
    }
    return {
      size: create.filter(c => c.status === 'Success').length,
      operation: 'CREATE',
      create,
    };
  }

  async updateItems(payload: INoSQLUpdateItem): Promise<NoSQLResponse> {
    if (this.handler && typeof this.handler.send === 'function') {
      const resp = await this.handler.send();
      const data = resp?.data?.data;
      if (data) {
        const rawUpdate = Array.isArray(data.update) ? data.update : [];
        return {
          size: Number(data.size ?? 0),
          operation: typeof data.operation === 'string' ? data.operation : 'UPDATE',
          update: rawUpdate.map((u: Record<string, unknown>) => ({
            status: String(u.status ?? 'Success'),
            item: u.item ? new NoSQLItem(u.item as Record<string, unknown>) : undefined,
            old_item: u.old_item ? new NoSQLItem(u.old_item as Record<string, unknown>) : undefined,
          })),
        };
      }
    }

    const table = resolveTableName(this._opts?.tableId);
    const adapter = await this.getPostgresAdapter();
    const rawKey = payload.keys.to();
    const updates: Record<string, unknown> = {};
    const increments: Record<string, number> = {};

    for (const op of payload.update_attributes) {
      const attr = op.attribute_path[0];
      if (!attr) continue;
      if (op.operation_type === 'DELETE') {
        updates[attr] = undefined;
      } else if (op.update_function) {
        const deltaRaw = Number(unmarshallAttribute(op.update_function.args?.[1]) ?? 0);
        increments[attr] = op.update_function.function_name === 'subtract' ? -deltaRaw : deltaRaw;
      } else {
        updates[attr] = unmarshallAttribute(op.update_value);
      }
    }

    const res = await adapter.updateItem(
      table,
      {
        pk: String(rawKey.pk ?? ''),
        ...(rawKey.sk !== undefined ? { sk: String(rawKey.sk) } : {}),
      },
      updates,
      toInternalCondition(payload.condition),
      Object.keys(increments).length > 0 ? increments : undefined
    );

    return {
      size: res.updated ? 1 : 0,
      operation: 'UPDATE',
      update: [
        {
          status: res.status,
          ...(res.item ? { item: NoSQLItem.from(res.item) } : {}),
        },
      ],
    };
  }

  async deleteItems(...payloads: INoSQLDeleteItem[]): Promise<NoSQLResponse> {
    const table = resolveTableName(this._opts?.tableId);
    const adapter = await this.getPostgresAdapter();
    const del: NoSQLDataEntry[] = [];
    for (const p of payloads) {
      const rawKey = p.keys.to();
      const res = await adapter.deleteItem(
        table,
        {
          pk: String(rawKey.pk ?? ''),
          ...(rawKey.sk !== undefined ? { sk: String(rawKey.sk) } : {}),
        },
        toInternalCondition(p.condition)
      );
      del.push({
        status: res.deleted ? 'Success' : res.error || 'CriteriaMismatch',
      });
    }
    return {
      size: del.filter(d => d.status === 'Success').length,
      operation: 'DELETE',
      delete: del,
    };
  }

  async queryTable(payload: INoSQLQuery): Promise<NoSQLResponse> {
    const table = resolveTableName(this._opts?.tableId);
    const adapter = await this.getPostgresAdapter();
    const parts = extractQueryParts(payload.key_condition);
    const startRaw = payload.start_key?.to();
    const page = await adapter.queryTable(table, {
      ...parts,
      consistent_read: payload.consistent_read,
      scanDescending: payload.forward_scan === false,
      limit: payload.limit,
      startKey: typeof startRaw?.offset === 'number' ? String(startRaw.offset) : undefined,
    });
    return {
      size: page.items.length,
      operation: 'QUERY',
      get: page.items.map(item => ({ status: 'Success', item: NoSQLItem.from(item) })),
      ...(page.nextStartKey
        ? { start_key: NoSQLItem.from({ offset: Number(page.nextStartKey) }) }
        : {}),
    };
  }

  async queryIndex(indexNameOrId: string, payload: INoSQLQuery): Promise<NoSQLResponse> {
    const table = resolveTableName(this._opts?.tableId);
    const adapter = await this.getPostgresAdapter();
    const parts = extractQueryParts(payload.key_condition);
    const startRaw = payload.start_key?.to();
    const page = await adapter.queryIndex(table, {
      indexName: indexNameOrId,
      ...parts,
      consistent_read: payload.consistent_read,
      scanDescending: payload.forward_scan === false,
      limit: payload.limit,
      startKey: typeof startRaw?.offset === 'number' ? String(startRaw.offset) : undefined,
    });
    return {
      size: page.items.length,
      operation: 'QUERY_INDEX',
      get: page.items.map(item => ({ status: 'Success', item: NoSQLItem.from(item) })),
      ...(page.nextStartKey
        ? { start_key: NoSQLItem.from({ offset: Number(page.nextStartKey) }) }
        : {}),
    };
  }
}

export class NoSQL {
  constructor(private readonly _app?: CatalystApp) {}

  table(tableId: string): NoSQLTable {
    return new NoSQLTable(undefined, { tableId });
  }

  async getAllTable(): Promise<Array<{ toJSON(): Record<string, unknown> }>> {
    const tables: TableNameLiteral[] = [
      'Users',
      'UserData',
      'AdminInvitations',
      'AuditLogs',
      'SystemControl',
    ];
    return tables.map(name => ({
      toJSON: () => ({ id: name, name }),
    }));
  }
}
