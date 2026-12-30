import path from 'path';
import fs from 'fs';
import Database from 'better-sqlite3';
import Store from 'electron-store';
import log from 'electron-log';
import {
    generateFingerprintConfig,
    normalizeBrowserEngine,
    normalizeDefaultFingerprintSettings,
    normalizeFingerprintConfig,
    parseFingerprintConfigJson,
} from '../domain/fingerprintProfile.js';
import {
    normalizeEnvironmentTags,
    parseStoredEnvironmentTags,
} from '../domain/environmentTags.js';
import { kernelUpdatePolicy, publicKernelState, readKernelState } from '../domain/kernelUpdates.js';
import { isSameDirectory, resolveProfileDataDir } from '../domain/storagePathPolicy.js';
import {
    executeDeleteGroup,
    executeRenameGroup,
} from './groupRepository.js';
import type {
    BrowserEngineType,
    FingerprintBrand,
    FingerprintPlatform,
    FingerprintSpoofingOptions,
} from './settingsRepository.js';

export interface FingerprintConfig {
    seed: number;
    platform: FingerprintPlatform;
    platformVersion: string;
    brand: FingerprintBrand;
    hardwareConcurrency: number;
    windowSize: {
        width: number;
        height: number;
    };
    spoofing: FingerprintSpoofingOptions;
}

export interface ChromeEnvironment {
    id: string;
    name: string;
    groupName: string;
    notes: string;
    dataDir: string;
    tags: string[];
    proxy?: string;
    proxyId?: string;
    proxyLabel?: string;
    userAgent?: string;
    timezone?: string;
    language?: string;
    startupUrl?: string;
    browserEngine?: BrowserEngineType;
    kernelId?: string;
    kernelUpdatePolicy?: 'auto' | 'notify' | 'pinned';
    pendingKernelId?: string;
    failedKernelId?: string;
    deferredKernelId?: string;
    rollbackForKernelId?: string;
    rollbackBytes?: number;
    cleanupPending?: boolean;
    rollbackKernelId?: string;
    rollbackAt?: string;
    recoveryRequired?: boolean;
    fingerprintConfig?: FingerprintConfig;
    createdAt: string;
    lastUsed: string;
    deletedAt?: string;
    isRunning: boolean;
    processId?: number;
    activeCdpSessions?: number;
}

export interface DBEnvironment {
    id: string;
    name: string;
    groupName: string;
    notes: string;
    dataDir: string;
    tags: string;
    proxy?: string;
    proxyId?: string;
    proxyLabel?: string;
    userAgent?: string;
    timezone?: string;
    language?: string;
    startupUrl?: string;
    browserEngine?: string;
    kernelId?: string;
    kernelUpdatePolicy?: 'auto' | 'notify' | 'pinned';
    kernelState?: string | null;
    fingerprintConfig?: string;
    createdAt: string;
    lastUsed: string;
    deletedAt?: string;
}

export interface DeleteGroupOptions {
    action: 'move' | 'trash';
    targetGroup?: string;
}

export interface DeleteGroupResult {
    groupName: string;
    action: 'move' | 'trash';
    targetGroup?: string;
    affectedCount: number;
}

export interface RenameGroupResult {
    oldName: string;
    newName: string;
    affectedCount: number;
}

const ALLOWED_UPDATE_COLUMNS = new Set([
    'name',
    'groupName',
    'notes',
    'tags',
    'proxy',
    'proxyId',
    'proxyLabel',
    'userAgent',
    'timezone',
    'language',
    'startupUrl',
    'browserEngine',
    'kernelId',
    'kernelUpdatePolicy',
    'fingerprintConfig',
]);

/**
 * SQLite Environment & Chrome Binary Persistence Repository (Layer 1 Infrastructure).
 * Zero process spawning, zero network calls, zero Electron UI / IPC coupling.
 */
export class EnvironmentRepository {
    private readonly db: Database.Database;
    private readonly profilesRoot: string;
    private readonly binaryStore: Store<{ chromeExecutablePath: unknown }>;

    private readonly proxyAddresses: import('./settingsRepository.js').SettingsManager['proxyAddresses'];

    constructor(options: {
        appDataPath: string;
        proxyAddresses: import('./settingsRepository.js').SettingsManager['proxyAddresses'];
        defaultChromeExecutable?: string;
    }) {
        this.profilesRoot = path.resolve(options.appDataPath, 'environments');
        this.proxyAddresses = options.proxyAddresses;
        const dbPath = path.join(options.appDataPath, 'chrome-environments.db');
        this.db = new Database(dbPath);
        try {
            this.db.pragma('journal_mode = WAL');
            this.db.pragma('busy_timeout = 5000');
        } catch (pragmaError) {
            log.warn('SQLite WAL 配置跳过:', pragmaError);
        }

        this.binaryStore = new Store({
            name: 'config',
            cwd: options.appDataPath,
            schema: {
                chromeExecutablePath: {
                    type: 'string',
                    default: options.defaultChromeExecutable || '',
                },
            },
        });

        this.initDatabase();
        this.relocateManagedDataDirs(options.appDataPath);
    }

    private relocateManagedDataDirs(appDataPath: string): void {
        try {
            const rows = this.db
                .prepare('SELECT id, dataDir FROM environments')
                .all() as Array<{ id: string; dataDir: string }>;
            const updates: Array<{ id: string; dataDir: string }> = [];
            for (const row of rows) {
                const resolved = resolveProfileDataDir({
                    storedDataDir: row.dataDir,
                    currentAppDataPath: appDataPath,
                    currentTargetExists: (candidate: string) =>
                        fs.existsSync(candidate),
                    storedTargetExists: (existing: string) =>
                        fs.existsSync(existing),
                });
                if (resolved.relocated && resolved.dataDir !== row.dataDir) {
                    updates.push({ id: row.id, dataDir: resolved.dataDir });
                }
            }
            if (updates.length > 0) {
                const stmt = this.db.prepare(
                    'UPDATE environments SET dataDir = ? WHERE id = ?',
                );
                const applyUpdates = this.db.transaction(
                    (items: Array<{ id: string; dataDir: string }>) => {
                        for (const item of items) {
                            stmt.run(item.dataDir, item.id);
                        }
                    },
                );
                applyUpdates(updates);
                log.info(
                    `已自动重定位 ${updates.length} 个环境的本地目录路径`,
                );
            }
        } catch (error) {
            log.warn('环境数据目录自动重定位跳过:', error);
        }
    }

    public getCachedChromePath(): string {
        return (this.binaryStore.get('chromeExecutablePath') as string) || '';
    }

    public setCachedChromePath(executablePath: string): void {
        this.binaryStore.set('chromeExecutablePath', executablePath);
    }

    public checkIntegrity(): string {
        try {
            const result = this.db.pragma('integrity_check', { simple: true });
            return String(result || 'unknown');
        } catch (error) {
            log.warn('SQLite integrity_check 失败:', error);
            return 'error';
        }
    }

    public close(): void {
        try {
            if (this.db && this.db.open) {
                try {
                    this.db.pragma('wal_checkpoint(TRUNCATE)');
                } catch {
                    // Ignore checkpoint failure during shutdown.
                }
                this.db.close();
            }
        } catch (error) {
            log.warn('关闭环境数据库失败:', error);
        }
    }

    private initDatabase(): void {
        this.db.exec(`
      CREATE TABLE IF NOT EXISTS environments (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        groupName TEXT NOT NULL,
        notes TEXT,
        dataDir TEXT NOT NULL,
        tags TEXT,
        proxy TEXT,
        proxyLabel TEXT,
        userAgent TEXT,
        createdAt TEXT NOT NULL,
        lastUsed TEXT NOT NULL,
        deletedAt TEXT
      );
    `);

        this.migrateDatabase();

        try {
            this.db.exec(`
                CREATE INDEX IF NOT EXISTS idx_environments_deleted_lastused
                ON environments (deletedAt, lastUsed DESC);
                CREATE INDEX IF NOT EXISTS idx_environments_proxy_id
                ON environments (proxyId);
            `);
        } catch (indexError) {
            log.warn('创建数据库索引跳过:', indexError);
        }
    }

    private migrateDatabase(): void {
        try {
            const tableInfo = this.db
                .prepare('PRAGMA table_info(environments)')
                .all() as Array<{ name: string }>;
            const hasCol = (col: string) =>
                tableInfo.some((column) => column.name === col);

            if (!hasCol('proxyId')) {
                this.db.exec('ALTER TABLE environments ADD COLUMN proxyId TEXT');
            }
            if (!hasCol('deletedAt')) {
                this.db.exec('ALTER TABLE environments ADD COLUMN deletedAt TEXT');
            }
            if (!hasCol('proxyLabel')) {
                this.db.exec('ALTER TABLE environments ADD COLUMN proxyLabel TEXT');
            }
            if (!hasCol('timezone')) {
                this.db.exec('ALTER TABLE environments ADD COLUMN timezone TEXT');
            }
            if (!hasCol('language')) {
                this.db.exec('ALTER TABLE environments ADD COLUMN language TEXT');
            }
            if (!hasCol('browserEngine')) {
                this.db.exec('ALTER TABLE environments ADD COLUMN browserEngine TEXT');
            }
            if (!hasCol('kernelId')) {
                this.db.exec('ALTER TABLE environments ADD COLUMN kernelId TEXT');
            }
            if (!hasCol('kernelUpdatePolicy')) {
                this.db.exec("ALTER TABLE environments ADD COLUMN kernelUpdatePolicy TEXT NOT NULL DEFAULT 'notify'");
            }
            if (!hasCol('kernelState')) {
                this.db.exec('ALTER TABLE environments ADD COLUMN kernelState TEXT');
            }
            if (!hasCol('fingerprintConfig')) {
                this.db.exec('ALTER TABLE environments ADD COLUMN fingerprintConfig TEXT');
            }
            if (!hasCol('startupUrl')) {
                this.db.exec('ALTER TABLE environments ADD COLUMN startupUrl TEXT');
            }
        } catch (error) {
            log.error('数据库迁移失败:', error);
        }
    }

    // NULL identifies old rows only. An empty ID means there was no default
    // when this profile was created or migrated. Never bind it on a later boot.
    public pinLegacyKernels(activeId: string | null): void {
        this.db.prepare(
            "UPDATE environments SET kernelId = ? WHERE browserEngine = 'fingerprint-chromium' AND kernelId IS NULL",
        ).run(activeId ?? '');
    }

    // Include the recycle bin. Restoring an environment also restores its version.
    public countKernelReferences(kernelId: string): number {
        const row = this.db.prepare(`
            SELECT COUNT(*) AS n FROM environments WHERE
                (browserEngine = 'fingerprint-chromium' AND kernelId = ?) OR
                (kernelState IS NOT NULL AND CASE WHEN json_valid(kernelState) THEN
                    ? IN (json_extract(kernelState, '$.pending'), json_extract(kernelState, '$.rollback.from'),
                          json_extract(kernelState, '$.operation.from'), json_extract(kernelState, '$.operation.to'))
                    ELSE 1 END)
        `).get(kernelId, kernelId) as { n: number };
        return row.n;
    }

    public getKernelState(id: string) {
        const row = this.db.prepare('SELECT kernelState FROM environments WHERE id = ? AND deletedAt IS NULL')
            .get(id) as Pick<DBEnvironment, 'kernelState'> | undefined;
        if (!row) throw new Error('环境不存在或已移入回收站');
        return readKernelState(row.kernelState);
    }

    public commitKernelState(id: string, expectedId: string, state: object, nextId = expectedId,
        policy?: ChromeEnvironment['kernelUpdatePolicy']): void {
        const result = this.db.prepare(`
            UPDATE environments SET kernelId = ?, kernelState = ?,
                kernelUpdatePolicy = COALESCE(?, kernelUpdatePolicy)
            WHERE id = ? AND kernelId = ? AND deletedAt IS NULL AND browserEngine = 'fingerprint-chromium'
        `).run(nextId, JSON.stringify(state), policy ? kernelUpdatePolicy(policy) : null, id, expectedId);
        if (result.changes !== 1) throw new Error('升级期间环境绑定发生变化，请重新检查');
    }

    public hydrateEnvironment(
        dbEnv: DBEnvironment,
        isRunning: boolean,
    ): ChromeEnvironment {
        const {
            // Backward compatibility: strip legacy column if present in older local SQLite files
            walletAddress: _legacyWalletAddress,
            kernelState,
            ...rest
        } = dbEnv as DBEnvironment & { walletAddress?: string };
        void _legacyWalletAddress;
        const addresses = this.proxyAddresses;
        return {
            ...rest,
            ...publicKernelState(kernelState), // private paths and snapshot IDs stay in SQLite
            kernelUpdatePolicy: dbEnv.kernelUpdatePolicy === 'auto' || dbEnv.kernelUpdatePolicy === 'pinned'
                ? dbEnv.kernelUpdatePolicy : 'notify',
            get proxy() { return dbEnv.proxy ? addresses.open(dbEnv.id, dbEnv.proxy) : undefined; },
            tags: parseStoredEnvironmentTags(dbEnv.tags),
            // Preserve unknown non-empty engines for repair. The launch
            // adapter must reject them instead of opening this data in Chrome.
            browserEngine: (dbEnv.browserEngine || 'system-chrome') as BrowserEngineType,
            kernelId: dbEnv.browserEngine === 'fingerprint-chromium' ? dbEnv.kernelId || undefined : undefined,
            fingerprintConfig: parseFingerprintConfigJson(
                dbEnv.fingerprintConfig,
            ) as FingerprintConfig | undefined,
            isRunning,
        };
    }

    public findAllActive(
        isRunningPredicate: (id: string) => boolean,
    ): ChromeEnvironment[] {
        const rows = this.db
            .prepare(
                'SELECT * FROM environments WHERE deletedAt IS NULL ORDER BY lastUsed DESC',
            )
            .all() as DBEnvironment[];
        return rows.map((row) =>
            this.hydrateEnvironment(row, isRunningPredicate(row.id)),
        );
    }

    public findAllDeleted(): ChromeEnvironment[] {
        const rows = this.db
            .prepare(
                'SELECT * FROM environments WHERE deletedAt IS NOT NULL ORDER BY deletedAt DESC',
            )
            .all() as DBEnvironment[];
        return rows.map((row) => this.hydrateEnvironment(row, false));
    }

    public findActiveById(
        id: string,
        isRunning = false,
    ): ChromeEnvironment | null {
        const row = this.db
            .prepare(
                'SELECT * FROM environments WHERE id = ? AND deletedAt IS NULL',
            )
            .get(id) as DBEnvironment | undefined;
        return row ? this.hydrateEnvironment(row, isRunning) : null;
    }

    public findAnyById(
        id: string,
        isRunning = false,
    ): ChromeEnvironment | null {
        const row = this.db
            .prepare('SELECT * FROM environments WHERE id = ?')
            .get(id) as DBEnvironment | undefined;
        return row ? this.hydrateEnvironment(row, isRunning) : null;
    }

    public insert(env: ChromeEnvironment): void {
        this.db
            .prepare(
                `INSERT INTO environments
                (id, name, groupName, notes, dataDir, tags, proxy, proxyId, proxyLabel, userAgent, timezone, language, startupUrl, browserEngine, kernelId, kernelUpdatePolicy, fingerprintConfig, createdAt, lastUsed)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
                env.id,
                env.name,
                env.groupName,
                env.notes,
                env.dataDir,
                JSON.stringify(env.tags),
                env.proxy ? this.proxyAddresses.seal(env.id, env.proxy) : null,
                env.proxyId ?? null,
                env.proxyLabel ?? null,
                env.userAgent ?? null,
                env.timezone ?? null,
                env.language ?? null,
                env.startupUrl ?? null,
                env.browserEngine,
                env.browserEngine === 'fingerprint-chromium' ? env.kernelId ?? '' : null,
                kernelUpdatePolicy(env.kernelUpdatePolicy),
                JSON.stringify(env.fingerprintConfig),
                env.createdAt,
                env.lastUsed,
            );
    }

    public saveFingerprintConfig(id: string, config: FingerprintConfig): void {
        this.db
            .prepare(
                'UPDATE environments SET fingerprintConfig = ? WHERE id = ?',
            )
            .run(JSON.stringify(config), id);
    }

    public touchLastUsed(id: string, isoTimestamp = new Date().toISOString()): void {
        this.db
            .prepare('UPDATE environments SET lastUsed = ? WHERE id = ?')
            .run(isoTimestamp, id);
    }

    public update(
        id: string,
        data: Partial<ChromeEnvironment>,
        fpDefaults: ReturnType<typeof normalizeDefaultFingerprintSettings>,
        isRunning: boolean,
        nextState?: object,
    ): ChromeEnvironment {
        const env = this.db
            .prepare('SELECT * FROM environments WHERE id = ?')
            .get(id) as DBEnvironment | undefined;
        if (!env) {
            throw new Error(`环境未找到: ${id}`);
        }

        const updateData: Partial<ChromeEnvironment> = { ...data };
        delete updateData.id;
        delete updateData.dataDir;
        delete updateData.createdAt;

        const updates: string[] = [];
        const params: unknown[] = [];

        Object.entries(updateData).forEach(([key, value]) => {
            if (!ALLOWED_UPDATE_COLUMNS.has(key)) {
                return;
            }
            if (key === 'proxy') {
                updates.push('proxy = ?');
                params.push(value ? this.proxyAddresses.seal(id, value) : null);
            } else if (key === 'tags' && Array.isArray(value)) {
                updates.push(`${key} = ?`);
                params.push(JSON.stringify(normalizeEnvironmentTags(value)));
            } else if (key === 'browserEngine') {
                updates.push(`${key} = ?`);
                params.push(normalizeBrowserEngine(value));
            } else if (key === 'kernelUpdatePolicy') {
                updates.push('kernelUpdatePolicy = ?');
                params.push(kernelUpdatePolicy(value));
            } else if (key === 'kernelId') {
                updates.push('kernelId = ?');
                params.push(value || '');
            } else if (key === 'fingerprintConfig') {
                updates.push(`${key} = ?`);
                params.push(
                    value
                        ? JSON.stringify(
                              normalizeFingerprintConfig(value, fpDefaults),
                          )
                        : null,
                );
            } else {
                updates.push(`${key} = ?`);
                params.push(value);
            }
        });

        if (
            updateData.browserEngine === 'fingerprint-chromium' &&
            !('fingerprintConfig' in updateData) &&
            !env.fingerprintConfig
        ) {
            updates.push('fingerprintConfig = ?');
            params.push(JSON.stringify(generateFingerprintConfig(fpDefaults)));
        }

        if (nextState !== undefined) {
            updates.push('kernelState = ?');
            params.push(JSON.stringify(nextState));
        }
        if (updates.length === 0) {
            return this.hydrateEnvironment(env, isRunning);
        }

        const updateSql = `UPDATE environments SET ${updates.join(', ')} WHERE id = ?`;
        params.push(id);
        this.db.prepare(updateSql).run(...params);

        const updatedEnv = this.db
            .prepare('SELECT * FROM environments WHERE id = ?')
            .get(id) as DBEnvironment;
        return this.hydrateEnvironment(updatedEnv, isRunning);
    }

    public softDelete(
        id: string,
        deletedAt = new Date().toISOString(),
    ): { deleted: boolean; name?: string } {
        const env = this.db
            .prepare(
                'SELECT id, name FROM environments WHERE id = ? AND deletedAt IS NULL',
            )
            .get(id) as { id: string; name: string } | undefined;
        if (!env) {
            return { deleted: false };
        }
        this.db
            .prepare('UPDATE environments SET deletedAt = ? WHERE id = ?')
            .run(deletedAt, id);
        return { deleted: true, name: env.name };
    }

    public restore(id: string): { restored: boolean; name?: string } {
        const env = this.db
            .prepare(
                'SELECT id, name FROM environments WHERE id = ? AND deletedAt IS NOT NULL',
            )
            .get(id) as { id: string; name: string } | undefined;
        if (!env) {
            return { restored: false };
        }
        this.db
            .prepare('UPDATE environments SET deletedAt = NULL WHERE id = ?')
            .run(id);
        return { restored: true, name: env.name };
    }

    public hardDeleteDeleted(id: string): DBEnvironment | null {
        const env = this.db
            .prepare(
                'SELECT * FROM environments WHERE id = ? AND deletedAt IS NOT NULL',
            )
            .get(id) as DBEnvironment | undefined;
        if (!env) {
            return null;
        }
        this.db.prepare('DELETE FROM environments WHERE id = ?').run(id);
        return env;
    }

    public purgeDeletedBefore(cutoffIso: string): DBEnvironment[] {
        const envs = this.db
            .prepare(
                'SELECT * FROM environments WHERE deletedAt IS NOT NULL AND deletedAt < ?',
            )
            .all(cutoffIso) as DBEnvironment[];
        if (envs.length > 0) {
            this.db
                .prepare(
                    'DELETE FROM environments WHERE deletedAt IS NOT NULL AND deletedAt < ?',
                )
                .run(cutoffIso);
        }
        return envs;
    }

    public assertKernelDataOwner(profile: ChromeEnvironment): void {
        const expected = path.join(this.profilesRoot, profile.id.slice(0, 8));
        if (!/^[a-f0-9]{8}$/i.test(path.basename(expected)) || !isSameDirectory(expected, profile.dataDir) ||
            !fs.lstatSync(this.profilesRoot).isDirectory() ||
            this.db.prepare('SELECT 1 FROM environments WHERE id <> ? AND dataDir = ? COLLATE NOCASE LIMIT 1')
                .get(profile.id, profile.dataDir)) {
            throw new Error('无法确认环境目录独占归属，已阻止升级');
        }
    }

    public hasDataDir(directory: string): boolean {
        return Boolean(this.db.prepare('SELECT 1 FROM environments WHERE dataDir = ? COLLATE NOCASE LIMIT 1').get(directory));
    }

    public transaction<T>(operation: () => T): T {
        return this.db.transaction(operation)();
    }

    public findDataDirById(id: string): string {
        const row = this.db
            .prepare('SELECT dataDir FROM environments WHERE id = ?')
            .get(id) as { dataDir?: string } | undefined;
        if (!row?.dataDir) {
            throw new Error('环境不存在');
        }
        return row.dataDir;
    }

    public findNameById(id: string): string | undefined {
        const row = this.db
            .prepare('SELECT name FROM environments WHERE id = ?')
            .get(id) as { name?: string } | undefined;
        return row?.name;
    }

    public findNamesByIds(ids: string[]): Map<string, string> {
        if (ids.length === 0) return new Map();
        const placeholders = ids.map(() => '?').join(', ');
        const rows = this.db
            .prepare(
                `SELECT id, name FROM environments WHERE id IN (${placeholders})`,
            )
            .all(...ids) as Array<{ id: string; name: string }>;
        return new Map(rows.map((row) => [row.id, row.name]));
    }

    public findAllProxyRows(): Array<{
        id: string;
        proxyId?: string;
        dataDir?: string;
    }> {
        return this.db
            .prepare('SELECT id, proxyId, dataDir FROM environments')
            .all() as Array<{ id: string; proxyId?: string; dataDir?: string }>;
    }

    public findRowsByProxyId(
        proxyId: string,
    ): Array<{ id: string; dataDir?: string }> {
        return this.db
            .prepare('SELECT id, dataDir FROM environments WHERE proxyId = ?')
            .all(proxyId) as Array<{ id: string; dataDir?: string }>;
    }

    public renameGroup(oldName: string, newName: string): RenameGroupResult {
        return executeRenameGroup({ db: this.db, oldName, newName }) as RenameGroupResult;
    }

    public async deleteGroup(
        groupName: string,
        options?: DeleteGroupOptions,
        closeRunningEnv?: (id: string) => Promise<void>,
    ): Promise<DeleteGroupResult> {
        return (await executeDeleteGroup({
            db: this.db,
            groupName,
            options,
            closeRunningEnv,
        })) as DeleteGroupResult;
    }

    public isGroupEmpty(groupName: string): boolean {
        const result = this.db
            .prepare(
                'SELECT COUNT(*) as count FROM environments WHERE groupName = ? AND deletedAt IS NULL',
            )
            .get(groupName) as { count: number };
        return result.count === 0;
    }

    public getEmptyGroups(): string[] {
        const usedGroups = this.db
            .prepare(
                'SELECT DISTINCT groupName FROM environments WHERE deletedAt IS NULL',
            )
            .all() as Array<{ groupName: string }>;
        const activeGroupNames = new Set(usedGroups.map((g) => g.groupName));
        return Array.from(activeGroupNames).filter(() => false);
    }
}
