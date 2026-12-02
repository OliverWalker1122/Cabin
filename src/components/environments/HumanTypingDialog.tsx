import React, { useEffect, useState } from 'react';
import {
    Button,
    Dialog,
    DialogActions,
    DialogBody,
    DialogContent,
    DialogSurface,
    DialogTitle,
    Field,
    MessageBar,
    MessageBarBody,
    Select,
    Switch,
    Textarea,
    makeStyles,
    tokens,
} from '@fluentui/react-components';
import {
    ClipboardPasteRegular,
    KeyboardRegular,
    StopRegular,
} from '@fluentui/react-icons';
import type { ChromeEnvironment, HumanTypingSpeed } from '../../types';
import { environmentApi } from '../../services';
import { useNotification } from '../../contexts/NotificationContext';
import { useI18n } from '../../i18n';

export interface HumanTypingDialogProps {
    env: ChromeEnvironment | null;
    onClose: () => void;
}

const useStyles = makeStyles({
    stack: {
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        paddingTop: '4px',
    },
    optionsGrid: {
        display: 'grid',
        gridTemplateColumns: '1fr 1fr',
        gap: '12px',
    },
    switchRow: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '8px',
        paddingTop: '2px',
    },
    labelRow: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        width: '100%',
    },
    hint: {
        fontSize: 'var(--mc-font-size-meta)',
        lineHeight: tokens.lineHeightBase200,
        color: tokens.colorNeutralForeground3,
    },
    mono: {
        fontFamily: 'Consolas, "Courier New", monospace',
        fontSize: 'var(--mc-font-size-meta)',
    },
});

function cleanIpcError(err: unknown, fallback: string): string {
    if (err instanceof Error) {
        return err.message.replace(
            /^Error invoking remote method '[^']+': (?:Error: )?/,
            '',
        );
    }
    return fallback;
}

const HumanTypingDialog: React.FC<HumanTypingDialogProps> = ({
    env,
    onClose,
}) => {
    const styles = useStyles();
    const { isEn, t } = useI18n();
    const { showNotification } = useNotification();
    const [text, setText] = useState('');
    const [speed, setSpeed] = useState<HumanTypingSpeed>('normal');
    const [startDelaySeconds, setStartDelaySeconds] = useState<number>(0);
    const [pressEnterAfter, setPressEnterAfter] = useState(false);
    const [typing, setTyping] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        if (!env) {
            setText('');
            setError('');
            setTyping(false);
        }
    }, [env]);

    const handleReadClipboard = async () => {
        try {
            const clip = await navigator.clipboard.readText();
            if (!clip) {
                showNotification(
                    'info',
                    t('剪贴板当前为空', 'Clipboard is empty'),
                );
                return;
            }
            setText(clip);
            setError('');
        } catch {
            showNotification(
                'error',
                t('无法读取剪贴板，请直接粘贴到文本框', 'Unable to read clipboard'),
            );
        }
    };

    const handleStartTyping = async () => {
        if (!env || !text.length || typing) return;
        try {
            setTyping(true);
            setError('');
            const res = await environmentApi.typeAsHuman(env.id, {
                text,
                speed,
                startDelaySeconds,
                pressEnterAfter,
            });
            if (res.aborted) {
                showNotification(
                    'warning',
                    isEn
                        ? `Stopped human typing (${res.typedCount} of ${res.totalSteps} steps sent)`
                        : `已停止拟人输入（已发送 ${res.typedCount} 步）`,
                );
            } else {
                showNotification(
                    'success',
                    isEn
                        ? `Typed ${res.characterCount} character(s) natively without paste events`
                        : `已通过原生键盘通道拟人输入 ${res.characterCount} 个字符（零扩展、无粘贴痕迹）`,
                );
                setText('');
                onClose();
            }
        } catch (err) {
            setError(
                cleanIpcError(
                    err,
                    t('拟人输入执行失败', 'Human typing failed'),
                ),
            );
        } finally {
            setTyping(false);
        }
    };

    const handleStopTyping = async () => {
        if (!env || !typing) return;
        await environmentApi.cancelHumanTyping(env.id);
    };

    return (
        <Dialog
            open={Boolean(env)}
            onOpenChange={(_, data) => {
                if (!data.open && !typing) {
                    setText('');
                    onClose();
                }
            }}
        >
            <DialogSurface>
                <DialogBody>
                    <DialogTitle>
                        {isEn
                            ? `Type as Human · ${env?.name || ''}`
                            : `拟人化输入 · ${env?.name || ''}`}
                    </DialogTitle>
                    <DialogContent>
                        <div className={styles.stack}>
                            <span className={styles.hint}>
                                {t(
                                    '先在目标浏览器窗口中点选输入框，点击开始后将自动置顶该窗口并通过原生 CDP 模拟真人随机按键间隔输入，不安装扩展且不触发网页剪贴板粘贴风控。',
                                    'Focus the target input field in the browser first. Cabin brings the window forward and dispatches native CDP keystrokes with human cadence and zero paste events.',
                                )}
                            </span>

                            {error && (
                                <MessageBar intent="error" layout="multiline">
                                    <MessageBarBody>{error}</MessageBarBody>
                                </MessageBar>
                            )}

                            <Field
                                label={
                                    <div className={styles.labelRow}>
                                        <span>
                                            {t(
                                                '待输入文本（支持多行与 Tab 切框）',
                                                'Text to Type (supports newlines and Tab)',
                                            )}
                                        </span>
                                        <Button
                                            type="button"
                                            size="small"
                                            appearance="subtle"
                                            icon={<ClipboardPasteRegular />}
                                            disabled={typing}
                                            onClick={() =>
                                                void handleReadClipboard()
                                            }
                                        >
                                            {t(
                                                '读取剪贴板',
                                                'Read Clipboard',
                                            )}
                                        </Button>
                                    </div>
                                }
                            >
                                <Textarea
                                    rows={6}
                                    resize="vertical"
                                    disabled={typing}
                                    textarea={{
                                        className: styles.mono,
                                        spellCheck: false,
                                    }}
                                    placeholder={t(
                                        '在此输入或粘贴口令、邮箱、地址等表单内容…',
                                        'Enter or paste password, email, or form fields here…',
                                    )}
                                    value={text}
                                    onChange={(_, data) => {
                                        setText(data.value);
                                        setError('');
                                    }}
                                />
                            </Field>

                            <div className={styles.optionsGrid}>
                                <Field
                                    label={t('打字速度', 'Typing Cadence')}
                                >
                                    <Select
                                        value={speed}
                                        disabled={typing}
                                        onChange={(_, data) =>
                                            setSpeed(
                                                data.value === 'careful' ||
                                                    data.value === 'fast'
                                                    ? data.value
                                                    : 'normal',
                                            )
                                        }
                                    >
                                        <option value="normal">
                                            {t('标准真人节奏', 'Normal Human')}
                                        </option>
                                        <option value="careful">
                                            {t('谨慎慢速节奏', 'Careful Slow')}
                                        </option>
                                        <option value="fast">
                                            {t('熟练快速节奏', 'Fast Skilled')}
                                        </option>
                                    </Select>
                                </Field>

                                <Field
                                    label={t(
                                        '开始前准备延迟',
                                        'Start Delay',
                                    )}
                                >
                                    <Select
                                        value={String(startDelaySeconds)}
                                        disabled={typing}
                                        onChange={(_, data) =>
                                            setStartDelaySeconds(
                                                Number(data.value) || 0,
                                            )
                                        }
                                    >
                                        <option value="0">
                                            {t(
                                                '立即开始（自动置顶窗口）',
                                                'Immediate (auto-focus window)',
                                            )}
                                        </option>
                                        <option value="2">
                                            {t(
                                                '等待 2 秒（方便手动点选输入框）',
                                                'Wait 2s (click target input)',
                                            )}
                                        </option>
                                        <option value="4">
                                            {t(
                                                '等待 4 秒',
                                                'Wait 4s',
                                            )}
                                        </option>
                                    </Select>
                                </Field>
                            </div>

                            <div className={styles.switchRow}>
                                <span>
                                    {t(
                                        '输入完成后自动按下回车键（Enter）',
                                        'Press Enter automatically when finished',
                                    )}
                                </span>
                                <Switch
                                    checked={pressEnterAfter}
                                    disabled={typing}
                                    aria-label={t(
                                        '输入完成后自动按下回车键',
                                        'Press Enter automatically when finished',
                                    )}
                                    onChange={(_, data) =>
                                        setPressEnterAfter(data.checked)
                                    }
                                />
                            </div>
                        </div>
                    </DialogContent>
                    <DialogActions>
                        {typing ? (
                            <Button
                                appearance="secondary"
                                icon={
                                    <StopRegular
                                        style={{
                                            color: tokens.colorPaletteRedForeground1,
                                        }}
                                    />
                                }
                                onClick={() => void handleStopTyping()}
                            >
                                {t('停止输入', 'Stop Typing')}
                            </Button>
                        ) : (
                            <Button
                                appearance="secondary"
                                onClick={() => {
                                    setText('');
                                    onClose();
                                }}
                            >
                                {t('关闭', 'Close')}
                            </Button>
                        )}
                        <Button
                            appearance="primary"
                            icon={<KeyboardRegular />}
                            disabled={typing || text.length === 0}
                            onClick={() => void handleStartTyping()}
                        >
                            {typing
                                ? t('正在拟人输入…', 'Typing…')
                                : t('开始输入', 'Start Typing')}
                        </Button>
                    </DialogActions>
                </DialogBody>
            </DialogSurface>
        </Dialog>
    );
};

export default HumanTypingDialog;
