import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    Button,
    Dialog,
    DialogActions,
    DialogBody,
    DialogContent,
    DialogSurface,
    DialogTitle,
    MessageBar,
    MessageBarBody,
    Spinner,
    mergeClasses,
} from '@fluentui/react-components';
import {
    ArrowDownloadRegular,
    CheckmarkCircleRegular,
    DocumentTableRegular,
    FolderOpenRegular,
    WarningRegular,
} from '@fluentui/react-icons';
import { useVirtualRows } from '../../hooks/useVirtualRows';
import { useI18n } from '../../i18n';
import { profileImportApi } from '../../services/profileImportApi';
import type { ManagedProxy } from '../../types';
import type {
    ImportFailure,
    ImportPreview,
    ImportResult,
    ImportRow,
    ImportSelection,
} from '../../types/profileImport';
import { useImportStyles } from './ProfileImportDialog.styles';

interface Props {
    proxies: ManagedProxy[];
    onClose: () => void;
    onImported: () => void;
}

const sourceNames = { csv: 'CSV · TSV', json: 'JSON', adspower: 'AdsPower', bitbrowser: 'BitBrowser' };

function downloadTemplate() {
    const template = [
        'name,groupName,tags,notes,proxyName',
        'North Studio,Studio,QA|Review,Weekly reports,',
        'West Studio,Studio,QA,,West Proxy',
        '',
    ].join('\r\n');
    const blob = new Blob(['\uFEFF', template], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'cabin-profiles.csv';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function isEligible(proxy: ManagedProxy) {
    return (
        !proxy.isBuiltin &&
        proxy.mode !== 'direct' &&
        proxy.subscriptionState !== 'missing' &&
        proxy.subscriptionState !== 'pending'
    );
}

function initialChoices(rows: ImportRow[], proxies: ManagedProxy[]) {
    const byName = new Map<string, string | undefined>();
    for (const proxy of proxies) {
        // Ambiguous names and unavailable proxies always need an explicit decision.
        byName.set(proxy.name, byName.has(proxy.name) || !isEligible(proxy) ? undefined : proxy.id);
    }
    const selected = new Set<number>();
    const assigned = new Map<number, string>();
    for (const row of rows) {
        if (row.issue) continue;
        const id = row.proxyName && byName.get(row.proxyName);
        if (id) assigned.set(row.row, id);
        if (id || !row.requiresProxy) selected.add(row.row);
    }
    return { selected, assigned };
}

interface PreviewProps extends Pick<Props, 'proxies' | 'onClose'> {
    preview: ImportPreview;
    busy: boolean;
    onChoose: () => void;
    onApply: (rows: ImportSelection[]) => void;
}

function Preview({ preview, proxies, busy, onClose, onChoose, onApply }: PreviewProps) {
    const { t } = useI18n();
    const styles = useImportStyles();
    const [choices, setChoices] = useState(() => initialChoices(preview.rows, proxies));
    const { selected, assigned } = choices;
    const [bulkId, setBulkId] = useState('');
    const rows = useMemo(() => preview.rows.map((row) => ({ ...row, id: String(row.row) })), [preview]);
    const table = useVirtualRows(rows, { rowHeight: 54, overscan: 4, threshold: 35 });
    const usable = useMemo(() => proxies.filter(isEligible), [proxies]);
    const proxyIds = useMemo(() => new Set(usable.map((proxy) => proxy.id)), [usable]);
    const options = useMemo(() => {
        const counts = new Map<string, number>();
        for (const proxy of usable) counts.set(proxy.name, (counts.get(proxy.name) ?? 0) + 1);
        return usable.map((proxy, index) => (
            <option key={proxy.id} value={proxy.id}>
                {counts.get(proxy.name) === 1
                    ? proxy.name
                    : `${proxy.name} · ${proxy.protocol} #${index + 1}`}
            </option>
        ));
    }, [usable]);
    const valid = rows.filter((row) => !row.issue);
    // If a node disappears after preview, never silently switch its rows to the default network.
    const missing = new Set(
        valid
            .filter((row) => {
                const id = assigned.get(row.row);
                return id ? !proxyIds.has(id) : row.requiresProxy;
            })
            .map((row) => row.row),
    );
    const selectedRows = valid.filter((row) => selected.has(row.row));
    const blocked = selectedRows.some((row) => missing.has(row.row));
    const reasons = {
        missing_name: t('缺少名称', 'Name missing'),
        invalid_value: t('格式有误', 'Invalid field'),
        duplicate: t('文件内重名', 'Duplicate'),
        existing: t('环境已存在', 'Already exists'),
    };

    const selectRow = (number: number, checked: boolean) => {
        const next = new Set(selected);
        if (checked) next.add(number);
        else next.delete(number);
        setChoices({ assigned, selected: next });
    };
    const assign = (numbers: Iterable<number>, id: string) => {
        const next = new Map(assigned);
        const checked = new Set(selected);
        for (const number of numbers) {
            if (id) next.set(number, id);
            else next.delete(number);
            if (id && missing.has(number)) checked.add(number);
        }
        setChoices({ assigned: next, selected: checked });
    };
    const submit = () => {
        if (busy || blocked || !selectedRows.length) return;
        onApply(
            selectedRows.map(({ row }) => {
                const proxyId = assigned.get(row);
                return proxyId ? { row, proxyId } : { row };
            }),
        );
    };
    const spacer = (height: number) =>
        height > 0 && (
            <tr aria-hidden="true">
                <td colSpan={6} style={{ height, padding: 0, border: 0 }} />
            </tr>
        );

    return (
        <>
            <DialogContent className={styles.stack}>
                <div className={styles.toolbar}>
                    <span className={styles.source}>{sourceNames[preview.source]}</span>
                    <span>{t(`共 ${rows.length} 行`, `${rows.length} rows`)}</span>
                    <span>
                        {t(
                            `跳过 ${rows.length - valid.length} 行`,
                            `${rows.length - valid.length} skipped`,
                        )}
                    </span>
                    {missing.size > 0 && (
                        <span className={styles.warning}>
                            <WarningRegular />
                            {t(`${missing.size} 行待绑定代理`, `${missing.size} need a proxy`)}
                        </span>
                    )}
                    <span className={styles.muted}>
                        {t('预览 10 分钟内有效', 'Preview valid for 10 minutes')}
                    </span>
                </div>
                {preview.ignored && (
                    <p className={styles.muted}>
                        {t(
                            '已忽略其他列。Cookie、登录资料、网址、凭据和指纹不会导入。',
                            'Other columns were ignored. Cookies, logins, URLs, credentials and fingerprints stay out.',
                        )}
                    </p>
                )}
                {missing.size > 0 && (
                    <MessageBar intent="warning">
                        <MessageBarBody>
                            {usable.length
                                ? t(
                                      '需要代理的行必须绑定后才能导入。绑定后会自动选中该行。',
                                      'Rows requiring a proxy must be assigned one before import. Assigning one selects the row.',
                                  )
                                : t(
                                      '暂无可用的受管代理。请先在「代理」添加节点，或只导入其余环境。',
                                      'No eligible managed proxies. Add one under Proxies or import only the other rows.',
                                  )}
                        </MessageBarBody>
                    </MessageBar>
                )}
                {usable.length > 0 && valid.length > 0 && (
                    <div className={styles.toolbar}>
                        <div className={styles.batchProxy}>
                            <select
                                className={styles.select}
                                value={proxyIds.has(bulkId) ? bulkId : ''}
                                disabled={busy}
                                aria-label={t('批量指定代理', 'Batch proxy')}
                                data-testid="profile-import-bulk-proxy"
                                onChange={(e) => setBulkId(e.target.value)}
                            >
                                <option value="">{t('批量指定代理', 'Batch proxy')}</option>
                                {options}
                            </select>
                        </div>
                        <Button
                            size="small"
                            disabled={busy || !proxyIds.has(bulkId) || !selected.size}
                            onClick={() => assign(selected, bulkId)}
                        >
                            {t('应用到已选行', 'Apply to selected')}
                        </Button>
                        {missing.size > 0 && (
                            <Button
                                size="small"
                                disabled={busy || !proxyIds.has(bulkId)}
                                onClick={() => assign(missing, bulkId)}
                            >
                                {t('补齐待绑定行', 'Assign missing')}
                            </Button>
                        )}
                    </div>
                )}
                <div className={styles.grid} ref={table.containerRef}>
                    <table
                        aria-label={t('环境导入预览', 'Profile import preview')}
                        aria-rowcount={rows.length + 1}
                    >
                        <thead>
                            <tr>
                                <th>
                                    <input
                                        type="checkbox"
                                        aria-label={t('全选可处理行', 'Select all eligible rows')}
                                        checked={!!valid.length && valid.length === selected.size}
                                        ref={(input) => {
                                            if (input)
                                                input.indeterminate =
                                                    !!selected.size && selected.size < valid.length;
                                        }}
                                        disabled={busy || !valid.length}
                                        onChange={(e) =>
                                            setChoices({
                                                assigned,
                                                selected: new Set(
                                                    e.target.checked ? valid.map((row) => row.row) : [],
                                                ),
                                            })
                                        }
                                    />
                                </th>
                                <th>{t('行', 'Row')}</th>
                                <th>{t('名称与分组', 'Profile and group')}</th>
                                <th>{t('标签与备注', 'Tags and notes')}</th>
                                <th>{t('受管代理', 'Managed proxy')}</th>
                                <th>{t('状态', 'Status')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {spacer(table.topSpacerHeight)}
                            {table.visibleItems.map((item, index) => {
                                const { row, name, groupName, tags, notes, issue } = item;
                                const id = assigned.get(row);
                                const needsProxy = missing.has(row);
                                const label = t(`第 ${row} 行`, `Row ${row}`);
                                return (
                                    <tr
                                        key={item.id}
                                        data-virtual-id={item.id}
                                        data-import-row={row}
                                        aria-rowindex={table.startIndex + index + 2}
                                    >
                                        <td>
                                            <input
                                                type="checkbox"
                                                aria-label={t(`选择${label}`, `Select ${label}`)}
                                                disabled={busy || !!issue}
                                                checked={selected.has(row)}
                                                onChange={(e) => selectRow(row, e.target.checked)}
                                            />
                                        </td>
                                        <td className={styles.muted}>{row}</td>
                                        <td>
                                            <strong className={styles.clipped} title={name}>
                                                {name || '—'}
                                            </strong>
                                            <span
                                                className={mergeClasses(styles.clipped, styles.muted)}
                                                title={groupName}
                                            >
                                                {groupName || '—'}
                                            </span>
                                        </td>
                                        <td>
                                            <span className={styles.clipped} title={tags.join(' · ')}>
                                                {tags.join(' · ') || '—'}
                                            </span>
                                            <span
                                                className={mergeClasses(styles.clipped, styles.muted)}
                                                title={notes}
                                            >
                                                {notes || '—'}
                                            </span>
                                        </td>
                                        <td>
                                            {issue ? (
                                                '—'
                                            ) : (
                                                <select
                                                    className={styles.select}
                                                    disabled={
                                                        busy ||
                                                        (!usable.length && (!id || item.requiresProxy))
                                                    }
                                                    aria-label={t(`${label}代理`, `Proxy for ${label}`)}
                                                    value={id ?? ''}
                                                    onChange={(e) => assign([row], e.target.value)}
                                                >
                                                    {id && !proxyIds.has(id) && (
                                                        <option value={id} disabled>
                                                            {t('代理已失效', 'Proxy unavailable')}
                                                        </option>
                                                    )}
                                                    <option value="" disabled={item.requiresProxy}>
                                                        {item.requiresProxy
                                                            ? t('请选择代理', 'Choose a proxy')
                                                            : t('全局默认网络', 'Global default')}
                                                    </option>
                                                    {options}
                                                </select>
                                            )}
                                            {!issue && item.proxyName && (
                                                <span
                                                    className={mergeClasses(
                                                        styles.clipped,
                                                        styles.muted,
                                                    )}
                                                    title={item.proxyName}
                                                >
                                                    {t('原代理', 'Original')} · {item.proxyName}
                                                </span>
                                            )}
                                        </td>
                                        <td>
                                            {issue ? (
                                                <span className={styles.muted}>{reasons[issue]}</span>
                                            ) : needsProxy ? (
                                                <span className={styles.warning}>
                                                    {t('待绑定', 'Required')}
                                                </span>
                                            ) : (
                                                <span className={styles.ready}>
                                                    {t('就绪', 'Ready')}
                                                </span>
                                            )}
                                        </td>
                                    </tr>
                                );
                            })}
                            {spacer(table.bottomSpacerHeight)}
                        </tbody>
                    </table>
                </div>
            </DialogContent>
            <DialogActions fluid className={styles.actions}>
                <span role="status">
                    {blocked
                        ? t(
                              '请绑定代理或取消勾选待绑定行',
                              'Assign a proxy or uncheck rows that need one',
                          )
                        : t(`已选 ${selected.size} 个环境`, `${selected.size} selected`)}
                </span>
                <Button appearance="subtle" disabled={busy} onClick={onChoose}>
                    {t('重选文件', 'Choose another file')}
                </Button>
                <Button disabled={busy} onClick={onClose}>
                    {t('取消', 'Cancel')}
                </Button>
                <Button
                    appearance="primary"
                    data-testid="profile-import-submit"
                    disabled={busy || blocked || !selectedRows.length}
                    onClick={submit}
                    icon={busy ? <Spinner size="tiny" /> : undefined}
                >
                    {busy ? t('正在导入', 'Importing') : t('确认导入', 'Import selected')}
                </Button>
            </DialogActions>
        </>
    );
}

interface Receipt extends ImportResult {
    excluded: number;
    unselected: number;
}

function ImportSummary({ result }: { result: Receipt }) {
    const { t } = useI18n();
    const styles = useImportStyles();
    const reasons = {
        existing: t('同名环境已经存在', 'A profile with this name already exists'),
        invalid: t('资料有误', 'Invalid data'),
        proxy: t('指定代理不可用', 'Assigned proxy unavailable'),
        failed: t('创建失败', 'Could not create profile'),
    };
    const partial = result.skipped.length > 0;
    return (
        <div data-testid="profile-import-result" className={styles.stack}>
            <div
                className={mergeClasses(styles.result, partial ? styles.warning : styles.ready)}
                role="status"
            >
                {partial ? <WarningRegular /> : <CheckmarkCircleRegular />}
                {t(`已创建 ${result.created} 个环境`, `Profiles created · ${result.created}`)}
            </div>
            {(result.excluded > 0 || result.unselected > 0) && (
                <p className={styles.muted} data-testid="profile-import-excluded">
                    {t(
                        `预览时跳过 ${result.excluded} 行，另有 ${result.unselected} 行未勾选。`,
                        `Skipped in preview · ${result.excluded} / Unchecked · ${result.unselected}`,
                    )}
                </p>
            )}
            {partial && (
                <>
                    <p>
                        {t(
                            `以下 ${result.skipped.length} 行未导入。请修正后重新选择文件预览。`,
                            `Rows not imported · ${result.skipped.length}. Resolve the issues below and preview the file again.`,
                        )}
                    </p>
                    <ul
                        className={styles.errors}
                        tabIndex={0}
                        aria-label={t('未导入的行', 'Rows not imported')}
                    >
                        {result.skipped.map((item) => (
                            <li key={item.row}>
                                {t(`第 ${item.row} 行`, `Row ${item.row}`)} · {reasons[item.reason]}
                            </li>
                        ))}
                    </ul>
                </>
            )}
        </div>
    );
}

export default function ProfileImportDialog({ proxies, onClose, onImported }: Props) {
    const { t } = useI18n();
    const styles = useImportStyles();
    const [preview, setPreview] = useState<ImportPreview>();
    const [result, setResult] = useState<Receipt>();
    const [error, setError] = useState<ImportFailure['code']>();
    const [busy, setBusy] = useState(false);
    const mounted = useRef(false);
    const pending = useRef<'choose' | 'apply'>();
    const ticket = useRef<string>();
    const discard = useCallback(() => {
        const token = ticket.current;
        ticket.current = undefined;
        if (token) void profileImportApi.cancel(token);
    }, []);

    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            discard();
        };
    }, [discard]);

    const close = () => {
        if (pending.current === 'apply' || !mounted.current) return;
        mounted.current = false;
        discard();
        onClose();
    };
    const choose = async () => {
        if (pending.current || !mounted.current) return;
        pending.current = 'choose';
        discard();
        setBusy(true);
        setPreview(undefined);
        setResult(undefined);
        setError(undefined);
        try {
            const reply = await profileImportApi.choose();
            if (!mounted.current) {
                if (reply.ok) void profileImportApi.cancel(reply.ticket);
                return;
            }
            if (reply.ok) {
                ticket.current = reply.ticket;
                setPreview(reply);
            } else if (reply.code !== 'cancelled') setError(reply.code);
        } catch {
            if (mounted.current) setError('unavailable');
        } finally {
            pending.current = undefined;
            if (mounted.current) setBusy(false);
        }
    };
    const apply = async (selection: ImportSelection[]) => {
        if (pending.current || !mounted.current || !preview || preview.ticket !== ticket.current) return;
        pending.current = 'apply';
        setBusy(true);
        try {
            const reply = await profileImportApi.apply(preview.ticket, selection);
            if (!mounted.current) return;
            if (reply.ok) {
                // The main process only receives selected rows. Keep preview exclusions separate
                // from failures that happened after confirmation.
                const excluded = preview.rows.filter((row) => row.issue).length;
                setResult({
                    ...reply,
                    excluded,
                    unselected: preview.rows.length - excluded - selection.length,
                });
                if (reply.created) onImported();
            } else setError(reply.code);
        } catch {
            if (mounted.current) setError('unavailable');
        } finally {
            // Never reuse a commit ticket, even when the reply was lost.
            discard();
            pending.current = undefined;
            if (mounted.current) {
                setPreview(undefined);
                setBusy(false);
            }
        }
    };
    const errors = {
        cancelled: t('已取消导入。', 'Import cancelled.'),
        invalid_file: t(
            '文件无法读取。请选择 UTF-8 编码的 CSV、TSV 或 JSON。',
            'Choose a readable UTF-8 CSV, TSV or JSON file.',
        ),
        too_many: t(
            '请将文件拆分为不超过 4 MiB、500 行的小文件。',
            'Split the file into batches of up to 4 MiB and 500 rows each.',
        ),
        missing_columns: t(
            '缺少环境名称列，请参考 CSV 模板。',
            'Missing the profile name column. Check the CSV template.',
        ),
        expired: t('预览已过期，请重新选择文件。', 'The preview expired. Choose the file again.'),
        unavailable: t(
            '未能确认操作结果。请先查看环境列表，再重新预览。',
            'Result unavailable. Check your profiles before previewing again.',
        ),
    };

    return (
        <Dialog
            open
            onOpenChange={(_, data) => {
                if (!data.open) close();
            }}
        >
            <DialogSurface
                data-testid="profile-import-dialog"
                className={mergeClasses(styles.surface, !!preview && styles.wide)}
            >
                <DialogBody className={styles.body}>
                    <DialogTitle>
                        {preview
                            ? t('核对导入环境', 'Review profiles')
                            : result
                              ? t('导入结果', 'Import results')
                              : t('导入环境', 'Import profiles')}
                    </DialogTitle>
                    {preview ? (
                        <Preview
                            key={preview.ticket}
                            preview={preview}
                            proxies={proxies}
                            busy={busy}
                            onClose={close}
                            onChoose={() => void choose()}
                            onApply={(rows) => void apply(rows)}
                        />
                    ) : (
                        <>
                            <DialogContent className={styles.stack}>
                                {result ? (
                                    <ImportSummary result={result} />
                                ) : (
                                    <>
                                        {error && (
                                            <MessageBar intent="error">
                                                <MessageBarBody>{errors[error]}</MessageBarBody>
                                            </MessageBar>
                                        )}
                                        <div className={styles.intro}>
                                            <DocumentTableRegular />
                                            <div>
                                                <strong>CSV · TSV · JSON</strong>
                                                <p>
                                                    {t(
                                                        '在本机预览表格、AdsPower 或比特浏览器导出文件。请使用 UTF-8 编码，每次最多 4 MiB、500 行。',
                                                        'Preview a table or an AdsPower or BitBrowser export on this device. Use UTF-8, up to 4 MiB and 500 rows.',
                                                    )}
                                                </p>
                                            </div>
                                        </div>
                                        <p>
                                            {t(
                                                '仅导入环境名称、分组、标签和备注。同名环境将跳过。已有代理按唯一名称匹配，可在预览中调整。',
                                                'Imports names, groups, tags and notes. Existing profiles are skipped. Review or change unique proxy name matches before importing.',
                                            )}
                                        </p>
                                        <p className={styles.muted}>
                                            {t(
                                                '不会导入 Cookie、登录资料、网址、代理凭据或指纹。原环境需要代理时，请绑定本机已有的受管代理。',
                                                'Excludes cookies, logins, URLs, proxy credentials and fingerprints. Rows requiring a proxy need a local managed proxy.',
                                            )}
                                        </p>
                                    </>
                                )}
                            </DialogContent>
                            <DialogActions fluid className={styles.actions}>
                                {!result && (
                                    <Button
                                        appearance="transparent"
                                        icon={<ArrowDownloadRegular />}
                                        onClick={downloadTemplate}
                                        disabled={busy}
                                    >
                                        {t('下载 CSV 模板', 'CSV template')}
                                    </Button>
                                )}
                                {(!result ||
                                    !!result.skipped.length ||
                                    !!result.excluded ||
                                    !!result.unselected) && (
                                    <Button
                                        appearance={result ? 'secondary' : 'primary'}
                                        icon={busy ? <Spinner size="tiny" /> : <FolderOpenRegular />}
                                        data-testid="profile-import-choose"
                                        onClick={() => void choose()}
                                        disabled={busy}
                                    >
                                        {result
                                            ? t('重新预览', 'Preview again')
                                            : t('选择文件', 'Choose file')}
                                    </Button>
                                )}
                                <Button appearance={result ? 'primary' : 'secondary'} onClick={close}>
                                    {result ? t('完成', 'Done') : t('取消', 'Cancel')}
                                </Button>
                            </DialogActions>
                        </>
                    )}
                </DialogBody>
            </DialogSurface>
        </Dialog>
    );
}
