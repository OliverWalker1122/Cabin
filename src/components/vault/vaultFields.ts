import type { VaultFailure, VaultField, VaultKind } from '../../types/vault';

type Translate = (zh: string, en: string) => string;

const address: VaultField[] = ['address', 'address2', 'city', 'region', 'postalCode', 'country'];
export const fields: Record<VaultKind, VaultField[]> = {
    identity: ['fullName', 'company', 'givenName', 'familyName', 'email', 'phone', ...address],
    login: ['username', 'password', 'website'],
    card: [
        'cardholder',
        'givenName',
        'familyName',
        'cardNumber',
        'expiry',
        ...address,
        'email',
        'phone',
    ],
};

export const required: VaultField[] = [
    'fullName',
    'username',
    'password',
    'cardholder',
    'cardNumber',
    'expiry',
];

export const kinds: VaultKind[] = ['identity', 'login', 'card'];

export function kindNames(t: Translate): Record<VaultKind, string> {
    return {
        identity: t('身份资料', 'Identity'),
        login: t('登录信息', 'Login'),
        card: t('信用卡', 'Credit card'),
    };
}

export function fieldNames(t: Translate): Record<VaultField | 'title', string> {
    return {
        title: t('条目名称', 'Item name'),
        fullName: t('姓名', 'Full name'),
        givenName: t('名', 'Given name'),
        familyName: t('姓', 'Family name'),
        company: t('公司', 'Company'),
        email: t('电子邮箱', 'Email'),
        phone: t('手机号', 'Phone'),
        address: t('街道地址', 'Street address'),
        address2: t('门牌、房间等', 'Apartment or suite'),
        city: t('城市', 'City'),
        region: t('省或州', 'State or province'),
        postalCode: t('邮政编码', 'Postal code'),
        country: t('国家或地区', 'Country or region'),
        website: t('网站域名', 'Website origin'),
        username: t('用户名', 'Username'),
        password: t('密码', 'Password'),
        cardholder: t('持卡人姓名', 'Cardholder name'),
        cardNumber: t('卡号', 'Card number'),
        expiry: t('有效期（MM/YY）', 'Expiry (MM/YY)'),
    };
}

export function vaultError(error: VaultFailure, t: Translate): string {
    const messages: Record<string, string> = {
        invalid_archive: t(
            '备份密码不正确，或文件无效。',
            'Incorrect backup password or invalid backup.',
        ),
        file_exists: t(
            '文件已存在，请选择新文件名。',
            'Choose a new file name to avoid overwriting an existing file.',
        ),
        invalid_scope: t(
            '请检查网站来源、环境、客户端和别名，至少勾选一个字段。',
            'Check the origin, profile, client and alias. Select at least one field.',
        ),
        grant_denied: t('此授权已失效。', 'This grant is no longer available.'),
        invalid_cvc: t(
            '安全码应为 3 或 4 位数字，模拟卡仅接受 000 或 0000。',
            'Use a 3- or 4-digit code. For a simulated card use only 000 or 0000.',
        ),
        request_expired: t(
            '申请已失效，请检查原环境和页面。',
            'Request expired. Check the original profile and page.',
        ),
        profile_unavailable: t(
            '请先启动原环境，打开需要填写的网页。',
            'Start the original profile and open the target page.',
        ),
        request_busy: t(
            '这个环境正等待本人处理。请先处理或拒绝顶部的申请。',
            'Resolve or decline the pending request for this profile first.',
        ),
        site_not_found: t(
            '没有找到对应的标签页。请核对浏览器地址栏中的网站。',
            'No matching tab. Check the site in the browser address bar.',
        ),
        ambiguous_form: t(
            '发现多个可选标签页、表单或重复字段。请只保留一个目标。',
            'Multiple tabs, forms or duplicate fields match. Keep only one target.',
        ),
        multiple_tabs: t(
            '同一网站打开了多个标签页。请只保留目标标签页，再重新预览。',
            'Keep only the intended tab for this site and preview again.',
        ),
        multiple_forms: t(
            '存在多个可填写的表单或支付框。请只保留一个目标。',
            'Several forms or payment frames match. Keep only the intended one.',
        ),
        field_conflict: t(
            '同一输入框的用途标记互相冲突。请在原网页手动填写。',
            'An input has conflicting field hints. Fill it manually on the original page.',
        ),
        duplicate_field: t(
            '表单中有多个相同用途的字段，无法确定填写位置。请在原网页核对。',
            'Several fields have the same purpose. Review them on the original page.',
        ),
        too_many_controls: t(
            '页面控件过多，无法可靠检查表单。请在原网页手动填写。',
            'The page has too many controls to check reliably. Fill it manually.',
        ),
        cross_origin_action: t(
            '表单的提交目标与表单来源不同，已阻止填写。请核实收款方。',
            'The form submits to another origin. Filling was blocked. Verify the recipient.',
        ),
        unsupported_control: t(
            '关键输入框的类型暂不支持。请在原网页手动填写。',
            'A required control type is unsupported. Fill it manually on the original page.',
        ),
        not_editable: t(
            '关键输入框不可见或不可编辑。请等表单完整显示后再预览。',
            'A required control is hidden or locked. Wait for the form to appear and preview again.',
        ),
        expiry_layout: t(
            '有效期的月份与年份不完整，或存在多种有效期输入框。请在原网页核对。',
            'Expiration controls are incomplete or conflicting. Check the original page.',
        ),
        missing_expiry: t(
            '未识别到配套的有效期输入框，无法确认这是付款表单。请在原网页核对。',
            'No matching expiration control was found to verify the payment form.',
        ),
        unverified_field: t(
            '无法核实指定位置的字段用途。请在原网页检查字段或手动填写。',
            'Could not verify the purpose of a suggested field. Check the page or fill manually.',
        ),
        recipient_mismatch: t(
            '支付框不属于同一收卡方或没有共同的上一级页面。已阻止跨框填写。',
            'The payment frames do not share one recipient and parent. Filling was blocked.',
        ),
        no_form: t(
            '当前页面没有匹配的表单。请检查填写类型，并让表单完整显示。',
            'No matching form. Check the requested type and make the form visible.',
        ),
        unsafe_form: t(
            '表单有隐藏字段、地址不一致或格式不兼容。请在原网页核对处理。',
            'Hidden fields, conflicting destinations or unsupported controls. Review the original page.',
        ),
        form_unavailable: t(
            '无法确认当前表单。请切到原标签页，等页面加载完再核对。',
            'Cannot verify the form. Return to the original tab and let it finish loading.',
        ),
        field_not_visible: t(
            '滚动后输入框仍被遮挡或不在可视区域，已停止填写。请在原网页核对。',
            'The input is still covered or outside the viewport after scrolling. Check the original page.',
        ),
        focus_changed: t(
            '输入框焦点或光标位置发生变化，已停止逐键填写。请在原网页核对。',
            'Focus or the caret moved. Typing stopped. Check the original page.',
        ),
        input_rejected: t(
            '网页没有按预期接收按键，已停止填写。请核对原网页已有的内容。',
            'The page did not accept the expected input. Check what was filled on the original page.',
        ),
        frame_changed: t(
            '支付框发生变化或失去焦点，已停止填写。请在原网页核对。',
            'The payment frame changed or lost focus. Check the original page.',
        ),
        card_type_unverified: t(
            '无法确认唯一匹配的卡种，已停止填写。请本人核对网页上的卡种选项。',
            'Could not confirm one matching card type. Filling stopped. Check the card type on the site.',
        ),
        field_validation: t(
            '有字段未通过写入前检查。请在原网页核对已有内容、有效期选项和输入格式。',
            'A field failed validation. Check existing content, expiry options and input format on the page.',
        ),
        form_changed: t(
            '表单、内容或预览状态有变化。请先核对网页，必要时重新预览。',
            'The page, fields or preview changed. Check the page before previewing again.',
        ),
        sandbox_unavailable: t(
            '未找到唯一可用的本地支付测试表单，请检查环境和端口。',
            'Check the profile and port. Exactly one visible local payment test form is required.',
        ),
        unavailable: t(
            '请在 Cabin 桌面应用中使用保险库。',
            'Open the vault in the Cabin desktop app.',
        ),
        weak_passphrase: t(
            '主密码至少需要 10 个字符。',
            'Use at least 10 characters for your passphrase.',
        ),
        mismatch: t('两次输入的主密码不一致。', 'The passphrases do not match.'),
        unlock_failed: t(
            '主密码不正确，或保险库已损坏。',
            'Incorrect passphrase or damaged vault.',
        ),
        keychain_unavailable: t(
            '无法使用系统密钥库。请先解锁原系统账户的密钥库。',
            'Unlock the original system account’s keychain and try again.',
        ),
        invalid_vault: t(
            '保险库损坏或版本不兼容。已保留原文件。',
            'Damaged or incompatible vault. The original file was preserved.',
        ),
        card_mode_busy: t(
            '请先完成或取消正在进行的 AI 填卡，再切换方式。',
            'Finish or cancel the current AI card request before changing modes.',
        ),
        locked: t('保险库已锁定，请重新解锁。', 'Vault locked. Unlock it again.'),
        vault_busy: t('保险库状态已变化，请重试。', 'Vault state changed. Try again.'),
        vault_changed: t(
            '保险库文件已变化，请重新打开。',
            'The vault file changed. Reopen the vault.',
        ),
        vault_full: t('保险库已达容量限制。', 'Vault capacity reached.'),
        not_found: t('找不到该条目或字段。', 'Item or field not found.'),
        invalid_entry: t('请检查必填项和格式。', 'Check required fields and their format.'),
        expired_card: t('这张卡已过期。', 'This card has expired.'),
        forbidden: t('请回到 Cabin 主窗口操作。', 'Return to the main Cabin window.'),
    };
    if (error.code === 'invalid_entry' && error.field) {
        if (error.field === 'title')
            return t('请填写简短别名，避免使用卡号。', 'Use a short label without a card number.');
        return (
            (fieldNames(t)[error.field] || error.field.slice(7)) +
            t('格式有误，请检查。', ' is missing or invalid.')
        );
    }
    return (
        messages[error.code] ??
        t(
            '无法访问保险库，请检查本机存储后重试。',
            'Vault unavailable. Check local storage and try again.',
        )
    );
}
