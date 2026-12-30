export type VaultKind = 'identity' | 'login' | 'card';

export type VaultField =
    | `custom.${string}`
    | 'fullName'
    | 'givenName'
    | 'familyName'
    | 'email'
    | 'phone'
    | 'company'
    | 'website'
    | 'username'
    | 'password'
    | 'cardNumber'
    | 'cardholder'
    | 'expiry'
    | 'address'
    | 'address2'
    | 'city'
    | 'region'
    | 'postalCode'
    | 'country';

export interface VaultSummary {
    id: string;
    kind: VaultKind;
    title: string;
    present: VaultField[];
    last4?: string;
    grants?: VaultGrant[];
    sandbox?: boolean;
    hasCode?: boolean;
}

export interface VaultGrant {
    id: string;
    profileId: string;
    clientId: string;
    origin: string;
    alias: string;
    remember: boolean;
    fields: VaultField[];
    createdAt: number;
}

export interface VaultInput {
    id?: string;
    kind: VaultKind;
    title: string;
    fields: Partial<Record<VaultField, string>>;
    saveCode?: boolean;
    securityCode?: string;
}

export interface VaultStatus {
    state: 'empty' | 'locked' | 'unlocked';
    items: VaultSummary[];
    saved?: boolean;
    sandboxFilled?: boolean;
    imported?: number;
    skipped?: number;
}

export interface VaultFailure {
    ok: false;
    code: string;
    field?: VaultField | 'title';
}

export type VaultReply<T> = Promise<{ ok: true; data: T } | VaultFailure>;

export type CardRole = 'cardNumber' | 'expiry' | 'month' | 'year' | 'cvc' | 'cardholder';
export type CardPositions = Partial<Record<CardRole, number[]>>;

export interface FillPreview {
    fillMode?: 'focused';
    ticket: string;
    expiresAt: number;
    origin: string;
    fields: VaultField[];
    cvc: boolean;
    cardType?: boolean;
    expiryFormat: string;
    frameOrigins?: string[];
    positions?: CardPositions;
}

interface FillTarget {
    profileId: string;
    itemId: string;
    requestId?: string;
}

export type CardMode = 'form' | 'focused';

export interface VaultApi {
    cardMode(): VaultReply<CardMode>;
    setCardMode(mode: CardMode): VaultReply<CardMode>;
    fillSites(data: FillTarget): VaultReply<string[]>;
    pickPosition(data: FillTarget & { origin: string }): VaultReply<number[]>;
    previewFill(
        data: FillTarget & { origin: string; positions?: CardPositions },
    ): VaultReply<FillPreview>;
    cancelFill(ticket: string): VaultReply<void>;
    confirmFill(data: {
        ticket: string;
        fields: VaultField[];
        cvc?: string;
        useSavedCode?: boolean;
        approveFrame?: boolean;
        approvePositions?: boolean;
        keyboard?: boolean;
        resumeAfterFill?: boolean;
    }): VaultReply<{ filled: number }>;
    fillTestCard(data: {
        itemId: string;
        profileId: string;
        origin: string;
    }): VaultReply<VaultStatus>;
    authorize(
        data: Omit<VaultGrant, 'id' | 'createdAt'> & { itemId: string },
    ): VaultReply<VaultStatus>;
    revoke(id: string): VaultReply<VaultStatus>;
    archive(password: string): VaultReply<VaultStatus>;
    restore(password: string): VaultReply<VaultStatus>;
    status(): VaultReply<VaultStatus>;
    create(passphrase: string): VaultReply<VaultStatus>;
    unlock(passphrase: string): VaultReply<VaultStatus>;
    lock(): VaultReply<void>;
    save(item: VaultInput): VaultReply<VaultStatus>;
    remove(id: string): VaultReply<VaultStatus>;
    reveal(id: string, field: VaultField): VaultReply<string>;
    revealCode(id: string, passphrase: string): VaultReply<string>;
}

export interface AssistanceRequest {
    fillMode?: 'focused';
    focusActive?: boolean;
    profileId: string;
    requestId: string;
    reason: VaultKind | 'blocked';
    origin?: string;
    selectedItem?: string;
    source?: 'agent' | 'extension' | 'desktop';
    clientId?: 'pi' | 'codex' | 'claude' | 'other';
    protected?: boolean;
    writing?: boolean;
    uncertain?: boolean;
    issue?: string;
    expired?: boolean;
    filled?: number;
    expiresAt: number;
}

export interface ProfileAssistanceApi {
    pending(): Promise<AssistanceRequest[]>;
    resolve(
        profileId: string,
        requestId: string,
        decision: 'user_done' | 'declined',
    ): Promise<boolean>;
}
