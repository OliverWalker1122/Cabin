import { useState } from 'react';
import {
    Badge,
    Button,
    Input,
    Menu,
    MenuItem,
    MenuList,
    MenuPopover,
    MenuTrigger,
    Spinner,
    Tab,
    TabList,
    makeStyles,
    tokens,
} from '@fluentui/react-components';
import {
    Add20Regular,
    Delete20Regular,
    Edit20Regular,
    Key20Regular,
    LockClosed20Regular,
    LockOpen20Regular,
    Payment20Regular,
    Person20Regular,
    Search20Regular,
} from '@fluentui/react-icons';
import { useI18n } from '../../i18n';
import { useVault } from '../../hooks/useVault';
import type { VaultInput, VaultKind, VaultSummary } from '../../types/vault';
import { ConfirmAction } from '../common/ConfirmAction';
import CardModePicker from './CardModePicker';
import DesktopFillDialog from './DesktopFillDialog';
import VaultDetail from './VaultDetail';
import VaultEditor from './VaultEditor';
import VaultGate from './VaultGate';
import { VaultArchive, IdentityAccess } from './VaultControls';
import { kindNames, kinds, vaultError } from './vaultFields';

const useStyles = makeStyles({
    page: {
        flex: 1,
        minWidth: 0,
        overflowY: 'auto',
        padding: '22px 24px',
        display: 'flex',
        flexDirection: 'column',
        gap: '16px',
        '@media (max-width: 820px)': { padding: '14px 16px' },
    },
    row: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' },
    title: {
        margin: 0,
        fontSize: tokens.fontSizeBase500,
        fontWeight: tokens.fontWeightSemibold,
        lineHeight: tokens.lineHeightBase500,
    },
    left: { marginRight: 'auto' },
    description: { color: tokens.colorNeutralForeground2, margin: '4px 0 0' },
    group: {
        borderRadius: tokens.borderRadiusLarge,
        border: '1px solid var(--glass-border)',
        backgroundColor: 'var(--glass-card)',
        overflow: 'hidden',
        flexShrink: 0,
    },
    item: {
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        padding: '12px 14px',
        ':not(:last-child)': { borderBottom: '1px solid var(--glass-border)' },
        ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover },
    },
    name: {
        textAlign: 'left',
        color: 'inherit',
        backgroundColor: 'transparent',
        font: 'inherit',
        border: 0,
        borderRadius: tokens.borderRadiusMedium,
        display: 'flex',
        gap: '12px',
        alignItems: 'center',
        cursor: 'pointer',
        flex: 1,
        minWidth: 0,
        padding: '3px',
        ':focus-visible': { outline: '2px solid ' + tokens.colorStrokeFocus2 },
    },
    icon: {
        display: 'grid',
        placeItems: 'center',
        width: '36px',
        height: '36px',
        flexShrink: 0,
        borderRadius: tokens.borderRadiusMedium,
        color: tokens.colorBrandForeground2,
        backgroundColor: tokens.colorBrandBackground2,
    },
    text: { minWidth: 0, overflowWrap: 'anywhere' },
    subtitle: {
        display: 'block',
        color: tokens.colorNeutralForeground2,
        fontSize: tokens.fontSizeBase200,
    },
    empty: {
        textAlign: 'center',
        padding: 'clamp(28px, 8vh, 80px) 16px',
        color: tokens.colorNeutralForeground2,
    },
    actions: { display: 'flex', justifyContent: 'center', gap: '8px', flexWrap: 'wrap' },
    error: { color: tokens.colorPaletteRedForeground1, overflowWrap: 'anywhere' },
});

type Modal =
    | { view: 'editor'; kind: VaultKind; item?: VaultSummary }
    | { view: 'detail' | 'delete' | 'fill'; item: VaultSummary };

const icons = { identity: Person20Regular, login: Key20Regular, card: Payment20Regular };

function VaultContents({
    vault,
    initialKind,
}: {
    vault: ReturnType<typeof useVault>;
    initialKind?: VaultKind;
}) {
    const { t } = useI18n();
    const styles = useStyles();
    const [filter, setFilter] = useState<VaultKind | 'all'>(initialKind ?? 'all');
    const [query, setQuery] = useState('');
    const [modal, setModal] = useState<Modal | null>(null);
    const [filled, setFilled] = useState(0);
    const names = kindNames(t);
    const items = vault.status?.items ?? [];
    const search = query.trim().toLowerCase();
    const visible = items.filter(
        (item) =>
            (filter === 'all' || item.kind === filter) &&
            (!search || item.title.toLowerCase().includes(search) || item.last4?.includes(search)),
    );

    const show = (next: Modal | null) => {
        vault.setFailure(null);
        setModal(next);
        if (next) setFilled(0);
    };
    const close = () => show(null);
    const add = (kind: VaultKind) => show({ view: 'editor', kind });
    const edit = (item: VaultSummary) => show({ view: 'editor', kind: item.kind, item });
    const save = async (input: VaultInput) => {
        if (!(await vault.run((api) => api.save(input)))) return;
        setQuery('');
        if (filter !== 'all') setFilter(input.kind);
        close();
    };

    return (
        <>
            <div className={styles.row}>
                <div className={styles.left}>
                    <h1 className={styles.title}>{t('保险库', 'Vault')}</h1>
                    <p className={styles.description}>
                        {t('本地保险库', 'Local vault')} · {items.length}{' '}
                        {t('个条目', items.length === 1 ? 'item' : 'items')}
                    </p>
                </div>
                <VaultArchive vault={vault} />
                <Badge appearance="tint" color="success" icon={<LockOpen20Regular />}>
                    {t('已解锁', 'Unlocked')}
                </Badge>
                <Button icon={<LockClosed20Regular />} onClick={vault.lock}>
                    {t('锁定', 'Lock')}
                </Button>
                <Menu>
                    <MenuTrigger disableButtonEnhancement>
                        <Button appearance="primary" icon={<Add20Regular />}>
                            {t('新建', 'New')}
                        </Button>
                    </MenuTrigger>
                    <MenuPopover>
                        <MenuList>
                            {kinds.map((kind) => {
                                const Icon = icons[kind];
                                return (
                                    <MenuItem key={kind} icon={<Icon />} onClick={() => add(kind)}>
                                        {names[kind]}
                                    </MenuItem>
                                );
                            })}
                        </MenuList>
                    </MenuPopover>
                </Menu>
            </div>
            <CardModePicker />
            {items.length > 0 && (
                <div className={styles.row}>
                    <TabList
                        className={styles.left}
                        size="small"
                        selectedValue={filter}
                        onTabSelect={(_, data) => setFilter(data.value as typeof filter)}
                    >
                        <Tab value="all">{t('全部', 'All')}</Tab>
                        {kinds.map((kind) => (
                            <Tab key={kind} value={kind}>
                                {names[kind]}
                            </Tab>
                        ))}
                    </TabList>
                    <Input
                        type="search"
                        contentBefore={<Search20Regular />}
                        aria-label={t('搜索条目', 'Search items')}
                        placeholder={t('名称或卡号后四位', 'Label or last four digits')}
                        value={query}
                        onChange={(_, data) => setQuery(data.value)}
                        autoComplete="off"
                    />
                </div>
            )}
            {filled > 0 && (
                <div role="status">
                    {t(
                        '已填写 ' + filled + ' 项，未提交。',
                        'Filled ' + filled + ' fields. Nothing submitted.',
                    )}
                </div>
            )}
            <div className={styles.group}>
                {visible.map((item) => {
                    const Icon = icons[item.kind];
                    return (
                        <div key={item.id} className={styles.item}>
                            <button
                                type="button"
                                className={styles.name}
                                title={t('查看条目', 'View item')}
                                onClick={() => show({ view: 'detail', item })}
                            >
                                <span className={styles.icon}>
                                    <Icon />
                                </span>
                                <span className={styles.text}>
                                    <strong>{item.title}</strong>
                                    <span className={styles.subtitle}>
                                        {names[item.kind]}
                                        {item.last4 && ' · •••• ' + item.last4}
                                    </span>
                                </span>
                            </button>
                            {item.kind !== 'login' && (
                                <Button
                                    size="small"
                                    aria-label={t('填入网页 ', 'Fill page ') + item.title}
                                    onClick={() => show({ view: 'fill', item })}
                                >
                                    {t('填入网页', 'Fill page')}
                                </Button>
                            )}
                            {(item.kind === 'identity' || item.sandbox) && (
                                <IdentityAccess vault={vault} item={item} />
                            )}
                            <Button
                                appearance="subtle"
                                icon={<Edit20Regular />}
                                aria-label={t('编辑 ', 'Edit ') + item.title}
                                onClick={() => edit(item)}
                            />
                            <Button
                                appearance="subtle"
                                icon={<Delete20Regular />}
                                aria-label={t('删除 ', 'Delete ') + item.title}
                                onClick={() => show({ view: 'delete', item })}
                            />
                        </div>
                    );
                })}
                {!visible.length && (
                    <div className={styles.empty}>
                        <p>
                            {items.length
                                ? t('没有匹配的条目。', 'No matching items.')
                                : t(
                                      '选择要保存在本机的第一条资料。',
                                      'Choose your first item to store locally.',
                                  )}
                        </p>
                        {items.length > 0 && filter !== 'all' && !query && (
                            <Button onClick={() => add(filter)}>
                                {t('添加', 'Add ') + names[filter]}
                            </Button>
                        )}
                        {!items.length && (
                            <div className={styles.actions}>
                                {kinds.map((kind) => {
                                    const Icon = icons[kind];
                                    return (
                                        <Button
                                            key={kind}
                                            icon={<Icon />}
                                            onClick={() => add(kind)}
                                        >
                                            {names[kind]}
                                        </Button>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                )}
            </div>
            <span className={styles.subtitle}>
                {t(
                    '闲置 15 分钟后锁定。Agent 可申请填写标准表单，网站、卡片和字段由你确认。',
                    'Locks after 15 idle minutes. Review the site, card and fields before approving an agent’s fill request.',
                )}
            </span>
            {modal?.view === 'fill' && (
                <DesktopFillDialog
                    item={modal.item}
                    onClose={close}
                    onFilled={(count) => {
                        setFilled(count);
                        close();
                    }}
                />
            )}
            {modal?.view === 'detail' && (
                <VaultDetail item={modal.item} onClose={close} onEdit={() => edit(modal.item)} />
            )}
            {modal?.view === 'editor' && (
                <VaultEditor
                    kind={modal.kind}
                    item={modal.item}
                    busy={vault.busy}
                    failure={vault.failure}
                    onSave={save}
                    onClose={close}
                />
            )}
            {modal?.view === 'delete' && (
                <ConfirmAction
                    title={t('删除此条目？', 'Delete this item?')}
                    action={t('删除', 'Delete')}
                    onCancel={close}
                    onConfirm={async () => {
                        if (!vault.busy && (await vault.run((api) => api.remove(modal.item.id))))
                            close();
                    }}
                >
                    <span className={styles.text}>
                        {modal.item.title} · {t('删除后无法撤销。', 'This cannot be undone.')}
                    </span>
                    {vault.failure && (
                        <p role="alert" className={styles.error}>
                            {vaultError(vault.failure, t)}
                        </p>
                    )}
                </ConfirmAction>
            )}
        </>
    );
}

export default function VaultPage({ initialKind }: { initialKind?: VaultKind }) {
    const { t } = useI18n();
    const styles = useStyles();
    const vault = useVault();
    const { status, busy, failure, setFailure, refresh, run } = vault;
    const create = status?.state === 'empty';
    return (
        <section className={styles.page} aria-label={t('本地保险库', 'Local vault')}>
            {status?.state === 'unlocked' ? (
                <VaultContents vault={vault} initialKind={initialKind} />
            ) : (
                <>
                    <h1 className={styles.title}>{t('保险库', 'Vault')}</h1>
                    {status ? (
                        <VaultGate
                            create={create}
                            busy={busy}
                            failure={failure}
                            onMismatch={() => setFailure({ ok: false, code: 'mismatch' })}
                            onOpen={(value) =>
                                run((api) => (create ? api.create(value) : api.unlock(value)))
                            }
                        />
                    ) : failure ? (
                        <div className={styles.empty}>
                            <p role="alert" className={styles.error}>
                                {vaultError(failure, t)}
                            </p>
                            <Button onClick={refresh}>{t('重试', 'Retry')}</Button>
                        </div>
                    ) : (
                        <Spinner size="small" />
                    )}
                </>
            )}
        </section>
    );
}
