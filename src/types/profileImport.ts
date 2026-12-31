export interface ImportRow {
    row: number;
    name: string;
    groupName: string;
    tags: string[];
    notes: string;
    requiresProxy: boolean;
    proxyName?: string;
    issue?: 'missing_name' | 'invalid_value' | 'duplicate' | 'existing';
}

export interface ImportPreview {
    ok: true;
    ticket: string;
    source: 'csv' | 'json' | 'adspower' | 'bitbrowser';
    rows: ImportRow[];
    ignored: boolean;
}

export interface ImportFailure {
    ok: false;
    code: 'cancelled' | 'invalid_file' | 'too_many' | 'missing_columns' | 'expired' | 'unavailable';
}

export interface ImportSelection {
    row: number;
    proxyId?: string;
}

export interface ImportResult {
    ok: true;
    created: number;
    skipped: { row: number; reason: 'existing' | 'invalid' | 'proxy' | 'failed' }[];
}

export interface ProfileImportApi {
    choose(): Promise<ImportPreview | ImportFailure>;
    apply(ticket: string, selection: ImportSelection[]): Promise<ImportResult | ImportFailure>;
    cancel(ticket: string): Promise<void>;
}
