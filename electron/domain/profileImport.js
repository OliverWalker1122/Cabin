import { normalizeEnvironmentTags } from './environmentTags.js';
import { RESERVED_GROUP_NAMES } from './groupPolicy.js';

const MAX_BYTES = 4 * 1024 * 1024;
const MAX_ROWS = 500;
const MAX_COLUMNS = 256;
const DEFAULT_GROUP = '导入环境';

const fields = new Map();
for (const [field, labels] of Object.entries({
    name: 'name profile profilename environmentname envname browsername windowname 名称 环境名 环境名称 浏览器名称 浏览器环境名称 窗口名 窗口名称',
    groupName:
        'group groupname folder foldername browsergroupname 分组 组名 分组名 分组名称 所属分组 环境分组 浏览器分组 窗口分组',
    tags: 'tag tags tagname tagnames label labels 标签 标签名 标签名称 环境标签 窗口标签',
    notes: 'note notes remark remarks description 备注 备注信息 说明 描述 环境备注 窗口备注',
    proxyName: 'proxyname 代理名称 代理名',
})) {
    for (const key of labels.split(' ')) fields.set(key, field);
}

const vendors = new Map();
for (const [name, signatures] of Object.entries({
    adspower:
        'adspower adspowerbrowser serialnumber profileno userproxyconfig proxysoft fbccproxyaccid fakey adspowerid 环境编号 账号编号',
    bitbrowser:
        'bitbrowser browserfingerprint browserid proxymethod browserseq seq 比特浏览器 窗口编号 窗口序号 窗口名称',
})) {
    for (const key of signatures.split(' ')) vendors.set(key, name);
}

const envelope = new Set([
    'data',
    'list',
    'rows',
    'items',
    'profiles',
    'browsers',
    'browserlist',
    'result',
    'adspower',
    'bitbrowser',
]);
const networkField =
    /proxy|代理|^(?:hostname|host|port|server(?:host|port)?|ip(?:address|port|host|type)?|network|socks5?|vpn|网络设置|主机|端口|服务器|出口ip|ip地址|ip端口|ip类型)$/;
const networkObjects = new Set([
    'proxy',
    'proxyconfig',
    'userproxyconfig',
    '代理',
    '代理配置',
    '代理信息',
]);
const directKeys = new Set([
    'proxy',
    'proxytype',
    'proxysoft',
    'proxymode',
    '代理',
    '代理类型',
    '代理方式',
    '代理模式',
]);
const directValues = new Set([
    'noproxy',
    'no_proxy',
    'no proxy',
    'no-proxy',
    'none',
    'direct',
    '直连',
    '无代理',
    '不代理',
    '不使用代理',
    '本地直连',
]);

function fail(code = 'invalid_file') {
    throw new Error(code);
}

function clean(value, multiline = false) {
    if (typeof value !== 'string') return '';
    return value
        .replace(/\r\n?/g, '\n')
        .replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, (ch) => {
            if (multiline && ch === '\n') return ch;
            return /\s/.test(ch) ? ' ' : '';
        })
        .trim();
}

export function normalizeImportName(name) {
    return clean(name).normalize('NFKC').replace(/\s+/g, ' ').toLowerCase();
}

function column(name) {
    if (typeof name !== 'string' || name.length > 256) return '';
    return normalizeImportName(name).replace(/[\s_\-.]/g, '');
}

function delimited(text) {
    text = text.replace(/\r\n?/g, '\n').replace(/^(?:[ \t]*\n)+/, '');
    let separator = ',';
    let quoted = false;
    for (const c of text) {
        if (c === '"') quoted = !quoted;
        if (!quoted && ',;\t\n'.includes(c)) {
            if (c !== '\n') separator = c;
            break;
        }
    }
    const records = [];
    let row = [];
    let i = 0;
    while (i <= text.length) {
        let value;
        if (text[i] === '"') {
            const start = ++i;
            while (i < text.length) {
                if (text[i] !== '"') i++;
                else if (text[i + 1] === '"') i += 2;
                else break;
            }
            if (i === text.length) fail();
            value = text.slice(start, i++).replaceAll('""', '"');
            while (text[i] === ' ' || (text[i] === '\t' && separator !== '\t')) i++;
            if (i < text.length && text[i] !== separator && text[i] !== '\n') fail();
        } else {
            const start = i;
            while (i < text.length && text[i] !== separator && text[i] !== '\n') {
                if (text[i] === '"') fail();
                i++;
            }
            value = text.slice(start, i);
        }
        row.push(value);
        if (row.length > MAX_COLUMNS) fail();
        if (text[i++] === separator) continue;
        if (row.length > 1 || row[0].trim()) records.push(row);
        if (records.length > MAX_ROWS + 1) fail('too_many');
        row = [];
    }
    const header = records.shift();
    if (!header || !records.length) fail();
    return records.map((values) => {
        if (values.length !== header.length) fail();
        return header.map((key, index) => [key, values[index]]);
    });
}

// JSON.parse silently keeps the last of two equal keys, which can erase a
// proxy requirement or change the meaning of a name. Check decoded keys too.
function parseJson(text) {
    let value;
    try {
        value = JSON.parse(text);
    } catch {
        fail();
    }
    const stack = [];
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (c === '{' || c === '[') {
            if (stack.length >= 32) fail();
            stack.push(c === '{' ? new Set() : null);
        } else if (c === '}' || c === ']') stack.pop();
        else if (c === '"') {
            const start = i++;
            while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
            let next = i + 1;
            while (next < text.length && /\s/.test(text[next])) next++;
            if (text[next] !== ':') continue;
            const keys = stack.at(-1);
            if (!keys || keys.size >= MAX_COLUMNS || i - start > 256) fail();
            const key = JSON.parse(text.slice(start, i + 1));
            if (keys.has(key)) fail();
            keys.add(key);
        }
    }
    return value;
}

function object(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function nestedProxy(value) {
    if (Array.isArray(value)) return value.some(nestedProxy);
    if (!object(value)) return false;
    return Object.keys(value).some(
        (key) => networkField.test(column(key)) || nestedProxy(value[key]),
    );
}

function jsonRows(text, meta) {
    let input = parseJson(text);
    while (object(input)) {
        const entries = Object.entries(input);
        const nested = entries.filter(
            ([key, v]) => envelope.has(column(key)) && v && typeof v === 'object',
        );
        if (nested.length > 1) fail();
        if (!nested.length) break;
        const [[key, child]] = nested;
        for (const [label, value] of entries) {
            const field = column(label);
            if (label === key) meta.vendor(field);
            else if (field === 'source' || field === 'vendor') meta.vendor(column(value));
            else {
                meta.ignored = true;
                if (networkField.test(field) || nestedProxy(value)) meta.forceProxy = true;
            }
        }
        input = child;
    }
    const items = Array.isArray(input) ? input : [input];
    if (items.length > MAX_ROWS) fail('too_many');
    if (!items.length || !items.every(object)) fail();
    return items.map((item) => Object.entries(item));
}

// Interpret only an explicit no-proxy mode. A server, ID, credential or an
// unfamiliar proxy setting takes precedence even if a "direct" flag is set.
function networkHint(state, key, raw, nested = false) {
    state.supplied = true;
    if (raw == null || (typeof raw === 'string' && !raw.trim())) return;
    let value = raw;
    if (
        !nested &&
        networkObjects.has(key) &&
        typeof raw === 'string' &&
        raw.trim().startsWith('{')
    ) {
        try {
            value = parseJson(raw);
        } catch {
            state.attached = true;
            return;
        }
    }
    if (!nested && networkObjects.has(key) && object(value)) {
        if (!Object.keys(value).length) state.attached = true;
        for (const [name, item] of Object.entries(value)) {
            const field = column(name);
            networkHint(state, field === 'type' ? 'proxytype' : field, item, true);
        }
        return;
    }
    if (
        directKeys.has(key) &&
        typeof value === 'string' &&
        value.length <= 64 &&
        directValues.has(value.trim().toLowerCase())
    )
        state.direct = true;
    else if (key === 'proxymethod' && (value === 2 || value === '2'))
        return; // BitBrowser custom settings
    else if (
        ['port', 'proxyport', 'proxyid', 'fbccproxyaccid'].includes(key) &&
        (value === 0 || value === '0')
    )
        return;
    else state.attached = true;
}

function metadata(entries, meta) {
    const values = new Map();
    const keys = new Set();
    const network = { supplied: false, direct: false, attached: false };
    for (const [label, raw] of entries) {
        if (label.length > 256) fail();
        const key = column(label);
        if (!key || keys.has(key)) fail();
        keys.add(key);
        meta.vendor(key);
        const field = fields.get(key);
        if (field) {
            if (values.has(field)) fail();
            values.set(field, raw);
            if (field === 'name') meta.hasName = true;
            continue;
        }
        meta.ignored = true;
        if (key === 'source' || key === 'vendor') meta.vendor(column(raw));
        if (networkField.test(key)) networkHint(network, key, raw);
        else if (
            nestedProxy(raw) ||
            (typeof raw === 'string' && /^\s*[[{]/.test(raw) && /proxy|代理/i.test(raw))
        )
            network.attached = true;
    }
    return { values, network };
}

// A column allow-list alone is insufficient for old exports that put login
// details, links, or spreadsheet formulas into a profile's name or remark.
function unsafe(value) {
    const s = value.normalize('NFKC');
    return (
        /(?:^|\n)\s*[=+@-]|@|:\/\/|\b(?:data|javascript|file|mailto):/i.test(s) ||
        /(?:\d{1,3}\.){3}\d{1,3}|(?:[a-f0-9]{0,4}:){2,}|[a-z0-9_-]:\d{2,5}\b/i.test(s) ||
        /[a-z0-9-]\.[a-z]{2,}\b/i.test(s) ||
        /password|passwd|cookie|token|secret|authorization|credential|api[ _-]?key|private[ _-]?key|bearer\s|fingerprint|密码|口令|密钥|秘钥|令牌|凭据|指纹/i.test(
            s,
        ) ||
        /(?:\w\s*=|\b(?:pwd|username|login|account|auth|session|key|user|pass)\s*:)|(?:账号|用户|帐号)\s*[:=]|[a-z0-9_-]:\S/i.test(
            s,
        ) ||
        /(?:\d[ -]?){13}|\b(?:sk-|gh[pousr]_|mc_live_)/i.test(s) ||
        s.match(/[a-z0-9_-]{28,}/gi)?.some((word) => /\d/.test(word) && /[a-z]/i.test(word))
    );
}

function safeRow({ values, network }, row, meta, seen) {
    let issue;
    const invalid = () => {
        issue = 'invalid_value';
        meta.ignored = true;
        return '';
    };
    function read(raw, max, multiline = false) {
        if (raw == null) return '';
        if (typeof raw !== 'string' || raw.length > max * 4) return invalid();
        const value = clean(raw, true);
        if (value.length > max || unsafe(value)) return invalid();
        return multiline ? value : value.replaceAll('\n', ' ');
    }
    const name = read(values.get('name'), 60);
    let groupName = read(values.get('groupName'), 60);
    if (RESERVED_GROUP_NAMES.has(groupName)) groupName = invalid();
    const notes = read(values.get('notes'), 1500, true);
    const rawTags = values.get('tags') ?? '';
    const labels = Array.isArray(rawTags) ? rawTags : [rawTags];
    const tags = [];
    if (labels.length > MAX_COLUMNS) invalid();
    else {
        for (const label of labels) {
            if (typeof label !== 'string' || label.length > 4096) {
                invalid();
                continue;
            }
            for (const part of label.split(/[,，;；\r\n|]+/)) {
                const tag = read(part, 4096);
                if (tag) tags.push(tag);
            }
        }
    }
    let proxyName;
    const proxy = values.get('proxyName');
    if (proxy != null && !(typeof proxy === 'string' && !proxy.trim())) {
        network.attached = true;
        const label = typeof proxy === 'string' && proxy.length <= 80 ? clean(proxy) : '';
        if (label && !unsafe(label) && !/[:/\\]/.test(label)) proxyName = label;
        else meta.ignored = true;
    }
    const requiresProxy =
        meta.forceProxy ||
        network.attached ||
        (!network.direct && (network.supplied || !!meta.source));
    if (!issue && !name) issue = 'missing_name';
    if (!issue) {
        const key = normalizeImportName(name);
        if (seen.has(key)) issue = 'duplicate';
        seen.add(key);
    }
    return {
        row,
        name,
        groupName: groupName || DEFAULT_GROUP,
        tags: issue === 'invalid_value' ? [] : normalizeEnvironmentTags(tags),
        notes,
        requiresProxy,
        ...(proxyName ? { proxyName } : {}),
        ...(issue ? { issue } : {}),
    };
}

export function parseProfileImport(text) {
    if (typeof text !== 'string') fail();
    if (text.length > MAX_BYTES || Buffer.byteLength(text, 'utf8') > MAX_BYTES) fail('too_many');
    if (!text.trim() || text.includes('\ufffd') || text.includes('\0')) fail();
    text = text.replace(/^\ufeff/, '');
    const first = text.trimStart()[0];
    const json = first === '[' || first === '{';
    const meta = {
        source: null,
        hasName: false,
        ignored: false,
        forceProxy: false,
        vendor(key) {
            const source = vendors.get(key);
            if (source) this.source ||= source;
        },
    };
    const data = json ? jsonRows(text, meta) : delimited(text);
    const records = data.map((entries) => metadata(entries, meta));
    if (!meta.hasName) fail('missing_columns');
    const seen = new Set();
    const rows = records.map((entry, i) => safeRow(entry, i + (json ? 1 : 2), meta, seen));
    return { source: meta.source || (json ? 'json' : 'csv'), rows, ignored: meta.ignored };
}
