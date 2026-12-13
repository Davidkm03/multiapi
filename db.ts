import { Database } from "bun:sqlite";
import { config } from "./lib/config";

export function openDatabase(path: string = config.databasePath) {
    const db = new Database(path);
    db.run("PRAGMA journal_mode = WAL");

    db.run(`
      CREATE TABLE IF NOT EXISTS api_keys (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        key TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        last_used_at DATETIME,
        usage_count INTEGER DEFAULT 0
      )
    `);

    // Workflows ("your own n8n"): steps are stored as a JSON string.
    db.run(`
        CREATE TABLE IF NOT EXISTS workflows (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            description TEXT,
            steps_json TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    return db;
}

export interface ApiKey {
    id: number;
    key: string;
    name: string;
    created_at: string;
    last_used_at: string | null;
    usage_count: number;
}

export interface Workflow {
    id: number;
    name: string;
    description: string | null;
    steps: unknown[];
    created_at: string;
}

/** 32 random bytes, URL-safe: "sk-multi-" + 43 characters. */
export function generateKey(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    return 'sk-multi-' + Buffer.from(bytes).toString('base64url');
}

export function createDbManager(db: Database) {
    return {
        // --- API KEYS ---
        createKey(name: string): ApiKey {
            return db.query(`INSERT INTO api_keys (key, name) VALUES ($key, $name) RETURNING *`)
                .get({ $key: generateKey(), $name: name }) as ApiKey;
        },

        listKeys(): ApiKey[] {
            return db.query("SELECT * FROM api_keys ORDER BY created_at DESC").all() as ApiKey[];
        },

        /** Returns true when a key was deleted. */
        deleteKey(id: number): boolean {
            return db.run("DELETE FROM api_keys WHERE id = ?", [id]).changes > 0;
        },

        /** Returns the key's id when valid (and counts the use), otherwise null. */
        validateAndTrack(key: string): number | null {
            const row = db.query("SELECT id FROM api_keys WHERE key = ?").get(key) as { id: number } | null;
            if (!row) return null;
            db.run("UPDATE api_keys SET usage_count = usage_count + 1, last_used_at = CURRENT_TIMESTAMP WHERE id = ?", [row.id]);
            return row.id;
        },

        // --- WORKFLOWS ---
        createWorkflow(name: string, description: string, steps: unknown[]): { id: number } {
            return db.query('INSERT INTO workflows (name, description, steps_json) VALUES ($name, $desc, $steps) RETURNING id')
                .get({ $name: name, $desc: description, $steps: JSON.stringify(steps) }) as { id: number };
        },

        listWorkflows(): Workflow[] {
            const rows = db.query('SELECT * FROM workflows ORDER BY created_at DESC').all() as any[];
            return rows.map(r => ({ ...r, steps: safeParse(r.steps_json) }));
        },

        getWorkflow(id: number): Workflow | null {
            const row = db.query('SELECT * FROM workflows WHERE id = ?').get(id) as any;
            return row ? { ...row, steps: safeParse(row.steps_json) } : null;
        },

        deleteWorkflow(id: number): boolean {
            return db.run('DELETE FROM workflows WHERE id = ?', [id]).changes > 0;
        },
    };
}

function safeParse(json: string): unknown[] {
    try {
        const value = JSON.parse(json);
        return Array.isArray(value) ? value : [];
    } catch {
        return [];
    }
}

export const dbManager = createDbManager(openDatabase());
