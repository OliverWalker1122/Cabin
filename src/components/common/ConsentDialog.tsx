import { createContext, useContext, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
    Button,
    Dialog,
    DialogContent,
    DialogSurface,
    DialogTitle,
    makeStyles,
    shorthands,
    mergeClasses,
    tokens,
} from '@fluentui/react-components';
import { Dismiss20Regular } from '@fluentui/react-icons';

type Kind = 'access' | 'card' | 'identity';
const useStyles = makeStyles({
    surface: {
        padding: '0',
        display: 'flex',
        flexDirection: 'column',
        width: 'calc(100vw - 32px)',
        maxWidth: '570px',
        maxHeight: 'calc(100dvh - 36px)',
        borderRadius: '18px',
        border: '1px solid ' + tokens.colorNeutralStroke2,
        overflow: 'hidden',
        boxShadow: '0 24px 76px #08162838, 0 4px 12px #0816281a',
        '@media (forced-colors: active)': { ...shorthands.borderColor('CanvasText') },
    },
    access: { '--consent-accent': '#215ac0', maxWidth: '504px' },
    card: { '--consent-accent': '#007566' },
    identity: { '--consent-accent': '#6843b5' },
    header: {
        display: 'flex',
        alignItems: 'center',
        gap: '14px',
        padding: '20px 22px 18px',
        flexShrink: 0,
        maxHeight: '32dvh',
        overflowY: 'auto',
        borderBottom: '1px solid ' + tokens.colorNeutralStroke2,
        '@media (max-height: 660px)': { paddingBlock: '12px' },
    },
    mark: { width: '58px', flexShrink: 0, '@media (max-width: 420px)': { width: '40px' } },
    heading: { flex: 1, minWidth: 0, overflowWrap: 'anywhere' },
    title: {
        fontSize: '20px',
        fontWeight: 600,
        lineHeight: '28px',
        fontFamily: 'var(--mc-font-display, inherit)',
    },
    subtitle: {
        marginTop: '3px',
        color: tokens.colorNeutralForeground2,
        fontSize: tokens.fontSizeBase200,
        lineHeight: '18px',
    },
    close: { alignSelf: 'flex-start', marginRight: '-6px', color: tokens.colorNeutralForeground2 },
    content: {
        margin: '0',
        minWidth: 0,
        minHeight: 0,
        overflowY: 'auto',
        padding: '18px 24px',
        overflowWrap: 'anywhere',
        overscrollBehavior: 'contain',
        scrollPaddingBlock: '12px',
        '@media (max-height: 660px)': { paddingBlock: '12px' },
    },
    actions: {
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        flexWrap: 'wrap',
        backgroundColor: tokens.colorNeutralBackground2,
        borderTop: '1px solid ' + tokens.colorNeutralStroke2,
        padding: '14px 24px',
        '& button': { minHeight: '36px', paddingInline: '18px', borderRadius: '8px' },
        '@media (max-height: 660px)': { paddingBlock: '10px' },
    },
    spacer: { flex: 1 },
    primary: {
        color: '#fff',
        backgroundColor: 'var(--consent-accent)',
        ...shorthands.borderColor('transparent'),
        ':hover': {
            backgroundColor: 'color-mix(in srgb, var(--consent-accent), black 12%)',
            color: '#fff',
        },
        ':active': {
            backgroundColor: 'color-mix(in srgb, var(--consent-accent), black 22%)',
            color: '#fff',
        },
        ':disabled': {
            backgroundColor: tokens.colorNeutralBackgroundDisabled,
            color: tokens.colorNeutralForegroundDisabled,
        },
        '@media (forced-colors: active)': { ...shorthands.borderColor('ButtonText') },
    },
});

// A browser with a keyed shield, a chip card, or a photo ID. The title also
// identifies the operation when colour or illustrations are unavailable.
function Mark({ kind }: { kind: Kind }) {
    const styles = useStyles();
    return (
        <svg className={styles.mark} viewBox="0 0 64 56" fill="none" aria-hidden="true">
            {kind === 'access' ? (
                <>
                    <rect
                        x="3"
                        y="6"
                        width="50"
                        height="39"
                        rx="7"
                        fill="#d7e7ff"
                        stroke="#6796ea"
                        strokeWidth="1.5"
                    />
                    <path d="M4 16H52" stroke="#6796ea" strokeWidth="1.5" />
                    <path
                        d="M10 11h.1M15 11h.1M20 11h.1"
                        stroke="#3167b9"
                        strokeWidth="2.6"
                        strokeLinecap="round"
                    />
                    <path
                        d="m12 24 5 4-5 4m8 0h6"
                        stroke="#3167b9"
                        strokeWidth="2.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                    <path
                        d="m45 14 16 6v11c0 10-6 17-16 22-10-5-16-12-16-22V20Z"
                        fill="#215ac0"
                        stroke="#fff"
                        strokeWidth="2"
                    />
                    <circle cx="45" cy="29" r="4.5" fill="white" />
                    <path d="M45 31v8" stroke="white" strokeWidth="4" strokeLinecap="round" />
                </>
            ) : kind === 'card' ? (
                <>
                    <g transform="rotate(-13 31 26)">
                        <rect x="5" y="6" width="51" height="35" rx="6" fill="#9fe4d8" />
                        <path d="M5 16h51" stroke="#4abcaa" strokeWidth="6" />
                    </g>
                    <rect x="9" y="15" width="53" height="36" rx="6" fill="#007566" />
                    <path d="M32 51c14-4 20-14 30-26v20a6 6 0 0 1-6 6Z" fill="#00594e" />
                    <rect x="16" y="23" width="12" height="9" rx="2.2" fill="#ffdb84" />
                    <path d="M16 27h12m-7-4v9" stroke="#ad8440" strokeWidth=".8" />
                    <path
                        d="M17 41h6m4 0h6m4 0h6m4 0h6"
                        stroke="#fff"
                        strokeWidth="2.3"
                        strokeLinecap="round"
                    />
                </>
            ) : (
                <>
                    <rect x="2" y="10" width="60" height="40" rx="7" fill="#6843b5" />
                    <rect x="24" y="4" width="16" height="12" rx="4" fill="#d5bfff" />
                    <circle cx="19" cy="27" r="6" fill="white" />
                    <path d="M9 42a10 8 0 0 1 20 0" fill="white" />
                    <path
                        d="M36 26h16M36 33h11"
                        stroke="#d5bfff"
                        strokeWidth="3.5"
                        strokeLinecap="round"
                    />
                </>
            )}
        </svg>
    );
}

const ActionSlot = createContext<HTMLDivElement | null>(null);

// Keep the live preview's confirm action in the footer without lifting its
// transient approvals, security code or ticket out of the preview.
export function ConsentActions({ children }: { children: ReactNode }) {
    const slot = useContext(ActionSlot);
    return slot ? createPortal(children, slot) : null;
}

export function ConsentButton({
    children,
    disabled,
    onClick,
    form,
}: { children: ReactNode; disabled: boolean } & (
    { onClick: () => void; form?: never } | { form: string; onClick?: never }
)) {
    const styles = useStyles();
    return (
        <Button
            type={form ? 'submit' : 'button'}
            form={form}
            className={styles.primary}
            appearance="primary"
            disabled={disabled}
            onClick={onClick}
        >
            {children}
        </Button>
    );
}

export function ConsentDialog({
    kind,
    title,
    subtitle,
    closeLabel,
    busy,
    onClose,
    secondary,
    actions,
    children,
}: {
    kind: Kind;
    title: string;
    subtitle: ReactNode;
    closeLabel: string;
    busy: boolean;
    onClose: () => void;
    secondary?: ReactNode;
    actions: ReactNode;
    children: ReactNode;
}) {
    const styles = useStyles();
    const [slot, setSlot] = useState<HTMLDivElement | null>(null);
    return (
        <Dialog
            open
            modalType={kind === 'access' ? 'alert' : 'modal'}
            onOpenChange={(_, data) => {
                if (!data.open && !busy) onClose();
            }}
        >
            <DialogSurface className={mergeClasses(styles.surface, styles[kind])}>
                <header className={styles.header}>
                    <Mark kind={kind} />
                    <div className={styles.heading}>
                        <DialogTitle className={styles.title}>{title}</DialogTitle>
                        <div className={styles.subtitle}>{subtitle}</div>
                    </div>
                    <Button
                        className={styles.close}
                        appearance="subtle"
                        icon={<Dismiss20Regular />}
                        aria-label={closeLabel}
                        title={closeLabel}
                        disabled={busy}
                        onClick={onClose}
                    />
                </header>
                <DialogContent className={styles.content}>
                    <ActionSlot.Provider value={slot}>{children}</ActionSlot.Provider>
                </DialogContent>
                <div className={styles.actions} ref={setSlot}>
                    {secondary}
                    <div className={styles.spacer} />
                    {actions}
                </div>
            </DialogSurface>
        </Dialog>
    );
}
