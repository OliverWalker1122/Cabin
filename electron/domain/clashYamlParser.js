const MAX_YAML_BYTES = 1024 * 1024;
const MAX_DEPTH = 32;
const MAX_NODES = 20000;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ALLOWED_TAGS = new Set(['!!str', '!!int', '!!float', '!!bool', '!!null']);
const ANCHOR_NAME_PATTERN = /^&([^\s[\]{},]+)(?=\s|$)/;
const ALIAS_NAME_PATTERN = /^\*([^\s[\]{},]+)(?=\s|$)/;
const TAG_PATTERN = /^(!!?[A-Za-z0-9_/:.+-]+)(?=\s|$)/;

function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function defineSafeProperty(target, key, value) {
    if (FORBIDDEN_KEYS.has(key)) {
        throw new Error('Clash YAML 配置包含非法键名');
    }
    Object.defineProperty(target, key, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
    });
}

function assertNodeBudget(ctx, count = 1) {
    ctx.nodes += count;
    if (ctx.nodes > MAX_NODES) {
        throw new Error('Clash YAML 节点数量超过安全限制');
    }
}

function cloneWithBudget(value, ctx, depth) {
    if (depth > MAX_DEPTH) {
        throw new Error('Clash YAML 嵌套层级过深');
    }
    assertNodeBudget(ctx, 1);
    if (Array.isArray(value)) {
        return value.map((item) => cloneWithBudget(item, ctx, depth + 1));
    }
    if (isPlainObject(value)) {
        const result = {};
        for (const [k, v] of Object.entries(value)) {
            defineSafeProperty(result, k, cloneWithBudget(v, ctx, depth + 1));
        }
        return result;
    }
    return value;
}

function stripInlineComment(text) {
    let inSingle = false;
    let inDouble = false;
    let escaped = false;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (inDouble) {
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === '"') inDouble = false;
        } else if (inSingle) {
            if (ch === "'" && text[i + 1] === "'") i += 1;
            else if (ch === "'") inSingle = false;
        } else if (ch === '"') {
            inDouble = true;
        } else if (ch === "'") {
            inSingle = true;
        } else if (
            ch === '#' &&
            (i === 0 || text[i - 1] === ' ' || text[i - 1] === '\t')
        ) {
            return text.slice(0, i).trimEnd();
        }
    }
    return text.trimEnd();
}

function hasBalancedQuotesAndFlow(text) {
    let inSingle = false;
    let inDouble = false;
    let escaped = false;
    let braces = 0;
    let brackets = 0;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (inDouble) {
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === '"') inDouble = false;
        } else if (inSingle) {
            if (ch === "'" && text[i + 1] === "'") i += 1;
            else if (ch === "'") inSingle = false;
        } else if (ch === '"') {
            inDouble = true;
        } else if (ch === "'") {
            inSingle = true;
        } else if (
            ch === '#' &&
            (i === 0 || text[i - 1] === ' ' || text[i - 1] === '\t')
        ) {
            break;
        } else if (ch === '{') {
            braces += 1;
        } else if (ch === '}') {
            braces -= 1;
        } else if (ch === '[') {
            brackets += 1;
        } else if (ch === ']') {
            brackets -= 1;
        }
    }
    return !inSingle && !inDouble && braces === 0 && brackets === 0;
}

function isSequenceMarker(content) {
    return (
        content === '-' ||
        content.startsWith('- ') ||
        content.startsWith('-\t')
    );
}

function isDocumentStart(trimmed) {
    return (
        trimmed === '---' ||
        trimmed.startsWith('--- ') ||
        trimmed.startsWith('---\t')
    );
}

function isDocumentEnd(trimmed) {
    return (
        trimmed === '...' ||
        trimmed.startsWith('... ') ||
        trimmed.startsWith('...\t')
    );
}

function findMappingColon(content) {
    if (!content) return -1;
    const first = content[0];
    if (first === '"') {
        let escaped = false;
        for (let i = 1; i < content.length; i += 1) {
            const ch = content[i];
            if (escaped) {
                escaped = false;
            } else if (ch === '\\') {
                escaped = true;
            } else if (ch === '"') {
                let j = i + 1;
                while (
                    j < content.length &&
                    (content[j] === ' ' || content[j] === '\t')
                ) {
                    j += 1;
                }
                return content[j] === ':' ? j : -1;
            }
        }
        return -1;
    }
    if (first === "'") {
        for (let i = 1; i < content.length; i += 1) {
            if (content[i] === "'") {
                if (content[i + 1] === "'") {
                    i += 1;
                    continue;
                }
                let j = i + 1;
                while (
                    j < content.length &&
                    (content[j] === ' ' || content[j] === '\t')
                ) {
                    j += 1;
                }
                return content[j] === ':' ? j : -1;
            }
        }
        return -1;
    }
    if (
        first === '{' ||
        first === '[' ||
        first === '#' ||
        first === '&' ||
        first === '*' ||
        first === '!' ||
        first === '|' ||
        first === '>' ||
        isSequenceMarker(content)
    ) {
        return -1;
    }
    for (let i = 0; i < content.length; i += 1) {
        const ch = content[i];
        if (
            ch === '#' &&
            i > 0 &&
            (content[i - 1] === ' ' || content[i - 1] === '\t')
        ) {
            return -1;
        }
        if (ch === ':') {
            const next = content[i + 1];
            if (next === undefined || next === ' ' || next === '\t') {
                return i;
            }
        }
    }
    return -1;
}

function isBlockScalarHeader(text) {
    const clean = stripInlineComment(text).trim();
    return /^[|>](?:[+-][1-9]?|[1-9][+-]?)?$/.test(clean);
}

function countLeadingSpaces(line) {
    let count = 0;
    while (count < line.length && line[count] === ' ') {
        count += 1;
    }
    return count;
}

function hasInlineNonBlockValue(entryText) {
    const colonIdx = findMappingColon(entryText);
    if (colonIdx < 0) return false;
    const rawRest = stripInlineComment(entryText.slice(colonIdx + 1)).trim();
    if (!rawRest) return false;
    if (isBlockScalarHeader(rawRest)) return false;
    if (/^[&*]/.test(rawRest) && !/\s/.test(rawRest)) return false;
    return true;
}

/**
 * Recovers common copy-paste indentation accidents when a user selects a single
 * Clash proxy block from inside a `proxies:` section without grabbing the
 * leading spaces (or `- `) on the very first line.
 * Never mutates valid YAML structures (nested mappings, block scalars, multi-line quotes).
 */
function normalizePastedIndentation(rawLines) {
    const lines = [...rawLines];
    const contentIndices = [];
    for (let i = 0; i < lines.length; i += 1) {
        const trimmed = lines[i].trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        contentIndices.push(i);
    }
    if (contentIndices.length < 2) return lines;

    const firstIdx = contentIndices[0];
    const firstLine = lines[firstIdx];
    const firstTrimmed = firstLine.trimStart();
    if (isDocumentStart(firstTrimmed) || isDocumentEnd(firstTrimmed)) {
        return lines;
    }
    if (
        firstTrimmed.startsWith('{') ||
        firstTrimmed.startsWith('[') ||
        firstTrimmed.startsWith('|') ||
        firstTrimmed.startsWith('>')
    ) {
        return lines;
    }
    if (!hasBalancedQuotesAndFlow(firstTrimmed)) {
        return lines;
    }

    const firstIndent = countLeadingSpaces(firstLine);
    if (firstIndent !== 0) return lines;

    let minRestIndent = Infinity;
    for (let k = 1; k < contentIndices.length; k += 1) {
        const idx = contentIndices[k];
        if (lines[idx].startsWith('\t')) return lines;
        const ind = countLeadingSpaces(lines[idx]);
        if (ind < minRestIndent) minRestIndent = ind;
    }
    if (!Number.isFinite(minRestIndent) || minRestIndent <= 0) {
        return lines;
    }

    let dedentBy = 0;
    if (isSequenceMarker(firstTrimmed)) {
        const hasSiblingDashAtMin = contentIndices.slice(1).some((idx) => {
            const ind = countLeadingSpaces(lines[idx]);
            return (
                ind === minRestIndent &&
                isSequenceMarker(lines[idx].slice(ind))
            );
        });
        if (hasSiblingDashAtMin) {
            dedentBy = minRestIndent;
        } else {
            const afterDashRaw = firstTrimmed.slice(1);
            const spacesAfterDash = countLeadingSpaces(afterDashRaw);
            const afterDash = afterDashRaw.slice(spacesAfterDash);
            const itemCol = 1 + spacesAfterDash;
            if (
                minRestIndent > itemCol &&
                hasInlineNonBlockValue(afterDash)
            ) {
                dedentBy = minRestIndent - itemCol;
            }
        }
    } else if (hasInlineNonBlockValue(firstTrimmed)) {
        dedentBy = minRestIndent;
    }

    if (dedentBy > 0) {
        for (let i = firstIdx + 1; i < lines.length; i += 1) {
            const ind = countLeadingSpaces(lines[i]);
            if (ind >= dedentBy) {
                lines[i] = lines[i].slice(dedentBy);
            }
        }
    }
    return lines;
}

function parseDoubleQuotedString(source, startPos) {
    let i = startPos + 1;
    let out = '';
    while (i < source.length) {
        const ch = source[i];
        if (ch === '"') {
            return { value: out, nextPos: i + 1 };
        }
        if (ch === '\\') {
            i += 1;
            if (i >= source.length) {
                throw new Error('Clash YAML 双引号字符串未闭合');
            }
            const esc = source[i];
            if (esc === '\n') {
                i += 1;
                while (
                    i < source.length &&
                    (source[i] === ' ' || source[i] === '\t')
                ) {
                    i += 1;
                }
                continue;
            }
            if (esc === '"') out += '"';
            else if (esc === '\\') out += '\\';
            else if (esc === '/') out += '/';
            else if (esc === 'b') out += '\b';
            else if (esc === 'f') out += '\f';
            else if (esc === 'n') out += '\n';
            else if (esc === 'r') out += '\r';
            else if (esc === 't') out += '\t';
            else if (esc === '0') out += '\0';
            else if (esc === 'a') out += '\x07';
            else if (esc === 'v') out += '\v';
            else if (esc === 'e') out += '\x1b';
            else if (esc === ' ') out += ' ';
            else if (esc === 'x') {
                const hex = source.slice(i + 1, i + 3);
                if (!/^[0-9a-fA-F]{2}$/.test(hex)) {
                    throw new Error('Clash YAML 字符串转义序列无效');
                }
                out += String.fromCharCode(parseInt(hex, 16));
                i += 2;
            } else if (esc === 'u') {
                const hex = source.slice(i + 1, i + 5);
                if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
                    throw new Error('Clash YAML 字符串转义序列无效');
                }
                out += String.fromCharCode(parseInt(hex, 16));
                i += 4;
            } else if (esc === 'U') {
                const hex = source.slice(i + 1, i + 9);
                if (!/^[0-9a-fA-F]{8}$/.test(hex)) {
                    throw new Error('Clash YAML 字符串转义序列无效');
                }
                const cp = parseInt(hex, 16);
                if (cp > 0x10ffff) {
                    throw new Error('Clash YAML 字符串转义序列无效');
                }
                out += String.fromCodePoint(cp);
                i += 8;
            } else {
                throw new Error('Clash YAML 字符串转义序列无效');
            }
            i += 1;
            continue;
        }
        if (ch === '\n') {
            // YAML double-quoted line folding
            let newlines = 0;
            while (i < source.length && source[i] === '\n') {
                newlines += 1;
                i += 1;
                while (
                    i < source.length &&
                    (source[i] === ' ' || source[i] === '\t')
                ) {
                    i += 1;
                }
            }
            out = out.replace(/[ \t]+$/, '');
            out += newlines === 1 ? ' ' : '\n'.repeat(newlines - 1);
            continue;
        }
        out += ch;
        i += 1;
    }
    throw new Error('Clash YAML 双引号字符串未闭合');
}

function parseSingleQuotedString(source, startPos) {
    let i = startPos + 1;
    let out = '';
    while (i < source.length) {
        const ch = source[i];
        if (ch === "'") {
            if (source[i + 1] === "'") {
                out += "'";
                i += 2;
                continue;
            }
            return { value: out, nextPos: i + 1 };
        }
        if (ch === '\n') {
            let newlines = 0;
            while (i < source.length && source[i] === '\n') {
                newlines += 1;
                i += 1;
                while (
                    i < source.length &&
                    (source[i] === ' ' || source[i] === '\t')
                ) {
                    i += 1;
                }
            }
            out = out.replace(/[ \t]+$/, '');
            out += newlines === 1 ? ' ' : '\n'.repeat(newlines - 1);
            continue;
        }
        out += ch;
        i += 1;
    }
    throw new Error('Clash YAML 单引号字符串未闭合');
}

function applyTagToValue(value, tag, wasQuoted) {
    if (!tag) return value;
    if (!ALLOWED_TAGS.has(tag)) {
        throw new Error('Clash YAML 包含不支持的标签类型');
    }
    if (tag === '!!str') {
        return value === null ? '' : String(value);
    }
    if (tag === '!!null') {
        return null;
    }
    if (tag === '!!bool') {
        if (typeof value === 'boolean') return value;
        const lower = String(value ?? '').trim().toLowerCase();
        if (lower === 'true') return true;
        if (lower === 'false') return false;
        throw new Error('Clash YAML 布尔值格式无效');
    }
    if (tag === '!!int') {
        const text = String(value ?? '').trim();
        if (!/^-?\d+$/.test(text)) {
            throw new Error('Clash YAML 整数格式无效');
        }
        const parsed = Number(text);
        return Number.isSafeInteger(parsed) ? parsed : text;
    }
    if (tag === '!!float') {
        const text = String(value ?? '').trim();
        const parsed = Number(text);
        if (!Number.isFinite(parsed)) {
            throw new Error('Clash YAML 数值格式无效');
        }
        return parsed;
    }
    return wasQuoted ? String(value) : value;
}

/**
 * Clash-safe YAML 1.2 scalar typing:
 * - Preserves leading-zero strings (`01234567`, `001234`) so Reality short-ids and passwords never lose leading zeros.
 * - Preserves scientific-looking hex (`6e123456`) and `0x...` hex strings as exact strings.
 * - Preserves integers beyond Number.MAX_SAFE_INTEGER (e.g. 16-digit numeric short-ids) as exact strings.
 * - Avoids YAML 1.1 Norway bug (`NO`/`YES`/`ON`/`OFF` stay strings) and Date auto-coercion (`2026-01-01` stays string).
 */
function parsePlainScalar(rawText, tag = '') {
    const trimmed = rawText.trim();
    if (tag) {
        return applyTagToValue(trimmed, tag, false);
    }
    if (
        trimmed === '' ||
        trimmed === 'null' ||
        trimmed === 'Null' ||
        trimmed === 'NULL' ||
        trimmed === '~'
    ) {
        return null;
    }
    if (trimmed === 'true' || trimmed === 'True' || trimmed === 'TRUE') {
        return true;
    }
    if (trimmed === 'false' || trimmed === 'False' || trimmed === 'FALSE') {
        return false;
    }
    if (/^-?(?:0|[1-9]\d*)$/.test(trimmed)) {
        const num = Number(trimmed);
        if (Number.isSafeInteger(num)) {
            return num;
        }
        return trimmed;
    }
    if (/^-?(?:0|[1-9]\d*)\.\d+$/.test(trimmed)) {
        const num = Number(trimmed);
        if (Number.isFinite(num)) {
            return num;
        }
    }
    return trimmed;
}

function parseLeadingModifiers(text) {
    let rest = text.trimStart();
    let anchor = '';
    let tag = '';
    let changed = true;
    while (changed) {
        changed = false;
        const anchorMatch = rest.match(ANCHOR_NAME_PATTERN);
        if (anchorMatch && !anchor) {
            anchor = anchorMatch[1];
            rest = rest.slice(anchorMatch[0].length).trimStart();
            changed = true;
            continue;
        }
        const tagMatch = rest.match(TAG_PATTERN);
        if (tagMatch && !tag) {
            if (!ALLOWED_TAGS.has(tagMatch[1])) {
                throw new Error('Clash YAML 包含不支持的标签类型');
            }
            tag = tagMatch[1];
            rest = rest.slice(tagMatch[0].length).trimStart();
            changed = true;
        }
    }
    return { anchor, tag, rest };
}

function applyMergeTargets(target, explicitKeys, mergeValues) {
    for (const mergeVal of mergeValues) {
        const sources = Array.isArray(mergeVal) ? mergeVal : [mergeVal];
        for (const source of sources) {
            if (!isPlainObject(source)) {
                throw new Error('Clash YAML 合并锚点格式无效');
            }
            for (const [k, v] of Object.entries(source)) {
                if (!explicitKeys.has(k) && !Object.prototype.hasOwnProperty.call(target, k)) {
                    defineSafeProperty(target, k, v);
                }
            }
        }
    }
}

function skipFlowTrivia(source, startPos) {
    let i = startPos;
    while (i < source.length) {
        const ch = source[i];
        if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
            i += 1;
            continue;
        }
        if (
            ch === '#' &&
            (i === 0 ||
                source[i - 1] === ' ' ||
                source[i - 1] === '\t' ||
                source[i - 1] === '\n')
        ) {
            while (i < source.length && source[i] !== '\n') {
                i += 1;
            }
            continue;
        }
        break;
    }
    return i;
}

function parseFlowKey(source, startPos) {
    const i = skipFlowTrivia(source, startPos);
    if (i >= source.length) {
        throw new Error('Clash YAML 对象语法不完整');
    }
    const ch = source[i];
    if (ch === '"') {
        const parsed = parseDoubleQuotedString(source, i);
        const after = skipFlowTrivia(source, parsed.nextPos);
        if (source[after] !== ':') {
            throw new Error('Clash YAML 对象缺少冒号分隔符');
        }
        return { key: parsed.value, quoted: true, nextPos: after + 1 };
    }
    if (ch === "'") {
        const parsed = parseSingleQuotedString(source, i);
        const after = skipFlowTrivia(source, parsed.nextPos);
        if (source[after] !== ':') {
            throw new Error('Clash YAML 对象缺少冒号分隔符');
        }
        return { key: parsed.value, quoted: true, nextPos: after + 1 };
    }

    let cursor = i;
    let firstColon = -1;
    let standardColon = -1;
    while (cursor < source.length) {
        const c = source[cursor];
        if (c === ',' || c === '}' || c === ']' || c === '{' || c === '[') {
            break;
        }
        if (
            c === '#' &&
            cursor > i &&
            (source[cursor - 1] === ' ' ||
                source[cursor - 1] === '\t' ||
                source[cursor - 1] === '\n')
        ) {
            break;
        }
        if (c === ':') {
            if (firstColon < 0) firstColon = cursor;
            const next = source[cursor + 1];
            if (
                next === undefined ||
                next === ' ' ||
                next === '\t' ||
                next === '\n' ||
                next === ',' ||
                next === '}' ||
                next === ']'
            ) {
                standardColon = cursor;
                break;
            }
        }
        cursor += 1;
    }
    const colonPos = standardColon >= 0 ? standardColon : firstColon;
    if (colonPos < 0) {
        throw new Error('Clash YAML 对象缺少冒号分隔符');
    }
    const key = source.slice(i, colonPos).trim();
    if (!key) {
        throw new Error('Clash YAML 对象键名不能为空');
    }
    return { key, quoted: false, nextPos: colonPos + 1 };
}

function parseFlowPlainScalar(source, startPos, tag) {
    let cursor = startPos;
    while (cursor < source.length) {
        const ch = source[cursor];
        if (ch === ',' || ch === '}' || ch === ']') {
            break;
        }
        if (
            ch === '#' &&
            cursor > startPos &&
            (source[cursor - 1] === ' ' ||
                source[cursor - 1] === '\t' ||
                source[cursor - 1] === '\n')
        ) {
            break;
        }
        cursor += 1;
    }
    const raw = source.slice(startPos, cursor).trim();
    return { value: parsePlainScalar(raw, tag), nextPos: cursor };
}

function parseFlowNode(source, startPos, ctx, depth) {
    if (depth > MAX_DEPTH) {
        throw new Error('Clash YAML 嵌套层级过深');
    }
    assertNodeBudget(ctx, 1);
    let pos = skipFlowTrivia(source, startPos);

    let anchor = '';
    let tag = '';
    let changed = true;
    while (changed && pos < source.length) {
        changed = false;
        const slice = source.slice(pos);
        const anchorMatch = slice.match(/^&([^\s[\]{},]+)/);
        if (anchorMatch && !anchor) {
            anchor = anchorMatch[1];
            pos = skipFlowTrivia(source, pos + anchorMatch[0].length);
            changed = true;
            continue;
        }
        const tagMatch = slice.match(/^(!!?[A-Za-z0-9_/:.+-]+)/);
        if (tagMatch && !tag) {
            if (!ALLOWED_TAGS.has(tagMatch[1])) {
                throw new Error('Clash YAML 包含不支持的标签类型');
            }
            tag = tagMatch[1];
            pos = skipFlowTrivia(source, pos + tagMatch[0].length);
            changed = true;
        }
    }

    if (pos >= source.length) {
        return { value: applyTagToValue(null, tag, false), nextPos: pos };
    }

    const ch = source[pos];
    let result;

    if (ch === '{') {
        const obj = {};
        const explicitKeys = new Set();
        const merges = [];
        let cursor = skipFlowTrivia(source, pos + 1);
        while (cursor < source.length && source[cursor] !== '}') {
            const { key, quoted, nextPos } = parseFlowKey(source, cursor);
            cursor = skipFlowTrivia(source, nextPos);
            let val;
            if (
                cursor < source.length &&
                (source[cursor] === ',' || source[cursor] === '}')
            ) {
                val = null;
            } else {
                const parsedVal = parseFlowNode(source, cursor, ctx, depth + 1);
                val = parsedVal.value;
                cursor = skipFlowTrivia(source, parsedVal.nextPos);
            }
            if (key === '<<' && !quoted) {
                merges.push(val);
            } else {
                defineSafeProperty(obj, key, val);
                explicitKeys.add(key);
            }
            if (source[cursor] === ',') {
                cursor = skipFlowTrivia(source, cursor + 1);
                continue;
            }
            if (source[cursor] === '}') {
                break;
            }
            throw new Error('Clash YAML 对象缺少逗号或闭合大括号');
        }
        if (source[cursor] !== '}') {
            throw new Error('Clash YAML 对象未闭合');
        }
        applyMergeTargets(obj, explicitKeys, merges);
        result = { value: obj, nextPos: cursor + 1 };
    } else if (ch === '[') {
        const arr = [];
        let cursor = skipFlowTrivia(source, pos + 1);
        while (cursor < source.length && source[cursor] !== ']') {
            if (source[cursor] === ',') {
                arr.push(null);
                cursor = skipFlowTrivia(source, cursor + 1);
                continue;
            }
            const parsedItem = parseFlowNode(source, cursor, ctx, depth + 1);
            arr.push(parsedItem.value);
            cursor = skipFlowTrivia(source, parsedItem.nextPos);
            if (source[cursor] === ',') {
                cursor = skipFlowTrivia(source, cursor + 1);
                continue;
            }
            if (source[cursor] === ']') {
                break;
            }
            throw new Error('Clash YAML 数组缺少逗号或闭合中括号');
        }
        if (source[cursor] !== ']') {
            throw new Error('Clash YAML 数组未闭合');
        }
        result = { value: arr, nextPos: cursor + 1 };
    } else if (ch === '"') {
        const parsed = parseDoubleQuotedString(source, pos);
        result = {
            value: applyTagToValue(parsed.value, tag, true),
            nextPos: parsed.nextPos,
        };
    } else if (ch === "'") {
        const parsed = parseSingleQuotedString(source, pos);
        result = {
            value: applyTagToValue(parsed.value, tag, true),
            nextPos: parsed.nextPos,
        };
    } else if (ch === '*') {
        const aliasMatch = source.slice(pos).match(/^\*([^\s[\]{},]+)/);
        if (!aliasMatch) {
            throw new Error('Clash YAML 锚点引用格式无效');
        }
        const aliasName = aliasMatch[1];
        if (!ctx.anchors.has(aliasName)) {
            throw new Error('Clash YAML 引用了未定义的锚点');
        }
        const cloned = cloneWithBudget(
            ctx.anchors.get(aliasName),
            ctx,
            depth + 1,
        );
        result = {
            value: cloned,
            nextPos: pos + aliasMatch[0].length,
        };
    } else if (ch === ',' || ch === '}' || ch === ']') {
        result = { value: applyTagToValue(null, tag, false), nextPos: pos };
    } else {
        result = parseFlowPlainScalar(source, pos, tag);
    }

    if (anchor) {
        ctx.anchors.set(anchor, result.value);
    }
    return result;
}

function parseFlowComplete(text, ctx, depth) {
    const parsed = parseFlowNode(text, 0, ctx, depth);
    const trailing = skipFlowTrivia(text, parsed.nextPos);
    if (trailing < text.length) {
        throw new Error('Clash YAML 格式无效，请检查括号、冒号和引号');
    }
    return parsed.value;
}

function collectFlowOrQuotedFragment(lines, startLineIdx, initialFragment) {
    let combined = initialFragment;
    let idx = startLineIdx;
    let inSingle = false;
    let inDouble = false;
    let escaped = false;
    let braces = 0;
    let brackets = 0;

    const scanSegment = (segment) => {
        for (let i = 0; i < segment.length; i += 1) {
            const ch = segment[i];
            if (inDouble) {
                if (escaped) escaped = false;
                else if (ch === '\\') escaped = true;
                else if (ch === '"') inDouble = false;
            } else if (inSingle) {
                if (ch === "'" && segment[i + 1] === "'") i += 1;
                else if (ch === "'") inSingle = false;
            } else if (ch === '"') {
                inDouble = true;
            } else if (ch === "'") {
                inSingle = true;
            } else if (
                ch === '#' &&
                (i === 0 || segment[i - 1] === ' ' || segment[i - 1] === '\t')
            ) {
                break;
            } else if (ch === '{') {
                braces += 1;
            } else if (ch === '}') {
                braces -= 1;
                if (braces < 0) {
                    throw new Error('Clash YAML 括号不匹配');
                }
            } else if (ch === '[') {
                brackets += 1;
            } else if (ch === ']') {
                brackets -= 1;
                if (brackets < 0) {
                    throw new Error('Clash YAML 括号不匹配');
                }
            }
        }
    };

    scanSegment(initialFragment);
    while (
        (inSingle || inDouble || braces > 0 || brackets > 0) &&
        idx + 1 < lines.length
    ) {
        idx += 1;
        const nextLine = lines[idx];
        combined += `\n${nextLine}`;
        scanSegment(nextLine);
    }

    if (inSingle || inDouble || braces !== 0 || brackets !== 0) {
        throw new Error('Clash YAML 括号或引号未正确闭合');
    }
    return { text: combined, nextLineIdx: idx + 1 };
}

function parseBlockScalar(ctx, headerText, parentIndent) {
    const clean = stripInlineComment(headerText).trim();
    const style = clean[0]; // '|' or '>'
    let chomp = 'clip';
    let explicitIndent = 0;
    for (const ch of clean.slice(1)) {
        if (ch === '-') chomp = 'strip';
        else if (ch === '+') chomp = 'keep';
        else if (ch >= '1' && ch <= '9') explicitIndent = Number(ch);
    }

    const rawLines = [];
    let contentIndent = explicitIndent > 0 ? parentIndent + explicitIndent : -1;

    while (ctx.index < ctx.lines.length) {
        const line = ctx.lines[ctx.index];
        const trimmed = line.trim();
        if (trimmed === '') {
            rawLines.push({ empty: true, text: '' });
            ctx.index += 1;
            continue;
        }
        const ind = countLeadingSpaces(line);
        if (contentIndent < 0) {
            if (ind <= parentIndent) break;
            contentIndent = ind;
        }
        if (ind < contentIndent) break;
        rawLines.push({ empty: false, text: line.slice(contentIndent) });
        ctx.index += 1;
    }

    let trailingEmpty = 0;
    while (rawLines.length > 0 && rawLines[rawLines.length - 1].empty) {
        rawLines.pop();
        trailingEmpty += 1;
    }

    let body = '';
    if (style === '|') {
        body = rawLines.map((item) => item.text).join('\n');
    } else {
        for (let i = 0; i < rawLines.length; i += 1) {
            const item = rawLines[i];
            if (i === 0) {
                body += item.text;
            } else if (item.empty) {
                body += '\n';
            } else if (rawLines[i - 1].empty) {
                body += item.text;
            } else {
                body += ` ${item.text}`;
            }
        }
    }

    if (rawLines.length === 0) {
        return chomp === 'keep' ? '\n'.repeat(trailingEmpty) : '';
    }
    if (chomp === 'strip') return body;
    if (chomp === 'keep') return `${body}\n${'\n'.repeat(trailingEmpty)}`;
    return `${body}\n`;
}

function skipBlankAndCommentLines(ctx) {
    while (ctx.index < ctx.lines.length) {
        const line = ctx.lines[ctx.index];
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) {
            ctx.index += 1;
            continue;
        }
        if (line.startsWith('\t')) {
            throw new Error('Clash YAML 不支持使用 Tab 缩进，请改用空格缩进');
        }
        return {
            indent: countLeadingSpaces(line),
            content: line.trimStart(),
            raw: line,
        };
    }
    return null;
}

function parseMappingKeyToken(rawKeyText) {
    const trimmed = rawKeyText.trim();
    if (!trimmed) {
        throw new Error('Clash YAML 键名不能为空');
    }
    if (trimmed[0] === '"') {
        const parsed = parseDoubleQuotedString(trimmed, 0);
        if (trimmed.slice(parsed.nextPos).trim()) {
            throw new Error('Clash YAML 键名格式无效');
        }
        return { key: parsed.value, quoted: true };
    }
    if (trimmed[0] === "'") {
        const parsed = parseSingleQuotedString(trimmed, 0);
        if (trimmed.slice(parsed.nextPos).trim()) {
            throw new Error('Clash YAML 键名格式无效');
        }
        return { key: parsed.value, quoted: true };
    }
    return { key: trimmed, quoted: false };
}

function parseInlineOrNestedValue(
    ctx,
    rawAfterColon,
    lineIdx,
    parentIndent,
    depth,
) {
    if (depth > MAX_DEPTH) {
        throw new Error('Clash YAML 嵌套层级过深');
    }
    assertNodeBudget(ctx, 1);

    const { anchor, tag, rest } = parseLeadingModifiers(rawAfterColon);
    const effective = rest.startsWith('#') ? '' : rest;
    let value;

    if (!effective) {
        const next = skipBlankAndCommentLines(ctx);
        if (
            next &&
            !isDocumentStart(next.content) &&
            !isDocumentEnd(next.content) &&
            (next.indent > parentIndent ||
                (next.indent === parentIndent &&
                    isSequenceMarker(next.content)))
        ) {
            value = parseBlockNode(ctx, next.indent, depth + 1);
        } else {
            value = applyTagToValue(null, tag, false);
        }
    } else if (isBlockScalarHeader(effective)) {
        const scalar = parseBlockScalar(ctx, effective, parentIndent);
        value = applyTagToValue(scalar, tag, true);
    } else if (effective.startsWith('{') || effective.startsWith('[')) {
        const collected = collectFlowOrQuotedFragment(
            ctx.lines,
            lineIdx,
            effective,
        );
        ctx.index = collected.nextLineIdx;
        const parsed = parseFlowComplete(collected.text, ctx, depth + 1);
        value = tag ? applyTagToValue(parsed, tag, false) : parsed;
    } else if (effective.startsWith('"') || effective.startsWith("'")) {
        const collected = collectFlowOrQuotedFragment(
            ctx.lines,
            lineIdx,
            effective,
        );
        ctx.index = collected.nextLineIdx;
        const text = collected.text;
        const parsed =
            text[0] === '"'
                ? parseDoubleQuotedString(text, 0)
                : parseSingleQuotedString(text, 0);
        const trailing = stripInlineComment(text.slice(parsed.nextPos)).trim();
        if (trailing) {
            throw new Error('Clash YAML 字符串后存在多余内容');
        }
        value = applyTagToValue(parsed.value, tag, true);
    } else if (effective.startsWith('*')) {
        const clean = stripInlineComment(effective).trim();
        const aliasMatch = clean.match(ALIAS_NAME_PATTERN);
        if (!aliasMatch || clean.slice(aliasMatch[0].length).trim()) {
            throw new Error('Clash YAML 锚点引用格式无效');
        }
        const aliasName = aliasMatch[1];
        if (!ctx.anchors.has(aliasName)) {
            throw new Error('Clash YAML 引用了未定义的锚点');
        }
        value = cloneWithBudget(ctx.anchors.get(aliasName), ctx, depth + 1);
    } else {
        const clean = stripInlineComment(effective).trim();
        value = parsePlainScalar(clean, tag);
    }

    if (anchor) {
        ctx.anchors.set(anchor, value);
    }
    return value;
}

function parseBlockMapping(ctx, mapIndent, depth, initialEntry = null) {
    if (depth > MAX_DEPTH) {
        throw new Error('Clash YAML 嵌套层级过深');
    }
    assertNodeBudget(ctx, 1);

    const obj = {};
    const explicitKeys = new Set();
    const merges = [];

    const consumeEntry = (entryContent, lineIdx) => {
        const colonIdx = findMappingColon(entryContent);
        if (colonIdx < 0) {
            throw new Error('Clash YAML 键值格式无效，请检查冒号与缩进');
        }
        const { key, quoted } = parseMappingKeyToken(
            entryContent.slice(0, colonIdx),
        );
        const afterColon = entryContent.slice(colonIdx + 1);
        const value = parseInlineOrNestedValue(
            ctx,
            afterColon,
            lineIdx,
            mapIndent,
            depth + 1,
        );
        if (key === '<<' && !quoted) {
            merges.push(value);
        } else {
            defineSafeProperty(obj, key, value);
            explicitKeys.add(key);
        }
    };

    if (initialEntry) {
        consumeEntry(initialEntry.content, initialEntry.lineIdx);
    }

    while (ctx.index < ctx.lines.length) {
        const next = skipBlankAndCommentLines(ctx);
        if (!next) break;
        if (isDocumentStart(next.content) || isDocumentEnd(next.content)) {
            break;
        }
        if (next.indent < mapIndent) break;
        if (next.indent > mapIndent) {
            throw new Error('Clash YAML 缩进格式无效，请检查同级键对齐');
        }
        if (isSequenceMarker(next.content)) break;
        const lineIdx = ctx.index;
        ctx.index += 1;
        consumeEntry(next.content, lineIdx);
    }

    applyMergeTargets(obj, explicitKeys, merges);
    return obj;
}

function parseSequenceItemContent(ctx, rest, itemCol, seqIndent, lineIdx, depth) {
    if (depth > MAX_DEPTH) {
        throw new Error('Clash YAML 嵌套层级过深');
    }
    const { anchor, tag, rest: afterMods } = parseLeadingModifiers(rest);
    const effective = afterMods.startsWith('#') ? '' : afterMods;
    let value;

    if (!effective) {
        const next = skipBlankAndCommentLines(ctx);
        if (
            next &&
            !isDocumentStart(next.content) &&
            !isDocumentEnd(next.content) &&
            next.indent > seqIndent
        ) {
            value = parseBlockNode(ctx, next.indent, depth + 1);
        } else {
            value = applyTagToValue(null, tag, false);
        }
    } else if (isSequenceMarker(effective)) {
        const innerAfterDashRaw = effective.slice(1);
        const innerSpaces = countLeadingSpaces(innerAfterDashRaw);
        const innerRest = innerAfterDashRaw.slice(innerSpaces);
        const nestedSeqIndent = itemCol;
        const innerItemCol = nestedSeqIndent + 1 + innerSpaces;
        const firstInner = parseSequenceItemContent(
            ctx,
            innerRest,
            innerItemCol,
            nestedSeqIndent,
            lineIdx,
            depth + 1,
        );
        const nestedArr = [firstInner];
        const nextNested = skipBlankAndCommentLines(ctx);
        if (
            nextNested &&
            nextNested.indent === nestedSeqIndent &&
            isSequenceMarker(nextNested.content)
        ) {
            const more = parseBlockSequence(ctx, nestedSeqIndent, depth + 1);
            nestedArr.push(...more);
        }
        value = nestedArr;
    } else if (effective.startsWith('{') || effective.startsWith('[')) {
        const collected = collectFlowOrQuotedFragment(
            ctx.lines,
            lineIdx,
            effective,
        );
        ctx.index = collected.nextLineIdx;
        value = parseFlowComplete(collected.text, ctx, depth + 1);
    } else if (isBlockScalarHeader(effective)) {
        const scalar = parseBlockScalar(ctx, effective, seqIndent);
        value = applyTagToValue(scalar, tag, true);
    } else if (findMappingColon(effective) >= 0) {
        value = parseBlockMapping(ctx, itemCol, depth + 1, {
            content: effective,
            lineIdx,
        });
    } else {
        value = parseInlineOrNestedValue(
            ctx,
            rest,
            lineIdx,
            seqIndent,
            depth + 1,
        );
        return value;
    }

    if (anchor) {
        ctx.anchors.set(anchor, value);
    }
    return value;
}

function parseBlockSequence(ctx, seqIndent, depth) {
    if (depth > MAX_DEPTH) {
        throw new Error('Clash YAML 嵌套层级过深');
    }
    assertNodeBudget(ctx, 1);

    const arr = [];
    while (ctx.index < ctx.lines.length) {
        const next = skipBlankAndCommentLines(ctx);
        if (!next) break;
        if (isDocumentStart(next.content) || isDocumentEnd(next.content)) {
            break;
        }
        if (next.indent < seqIndent) break;
        if (next.indent > seqIndent) {
            throw new Error('Clash YAML 列表缩进格式无效');
        }
        if (!isSequenceMarker(next.content)) break;

        const lineIdx = ctx.index;
        ctx.index += 1;
        const afterDashRaw = next.content.slice(1);
        const spacesAfterDash = countLeadingSpaces(afterDashRaw);
        const rest = afterDashRaw.slice(spacesAfterDash);
        const itemCol = seqIndent + 1 + spacesAfterDash;

        const item = parseSequenceItemContent(
            ctx,
            rest,
            itemCol,
            seqIndent,
            lineIdx,
            depth + 1,
        );
        arr.push(item);
    }
    return arr;
}

function parseBlockNode(ctx, minIndent, depth) {
    if (depth > MAX_DEPTH) {
        throw new Error('Clash YAML 嵌套层级过深');
    }
    const next = skipBlankAndCommentLines(ctx);
    if (!next) return null;
    if (isDocumentStart(next.content) || isDocumentEnd(next.content)) {
        return null;
    }
    if (next.indent < minIndent) return null;

    if (isSequenceMarker(next.content)) {
        return parseBlockSequence(ctx, next.indent, depth + 1);
    }
    if (next.content.startsWith('{') || next.content.startsWith('[')) {
        const lineIdx = ctx.index;
        const collected = collectFlowOrQuotedFragment(
            ctx.lines,
            lineIdx,
            next.content,
        );
        ctx.index = collected.nextLineIdx;
        return parseFlowComplete(collected.text, ctx, depth + 1);
    }
    if (findMappingColon(next.content) >= 0) {
        return parseBlockMapping(ctx, next.indent, depth + 1);
    }

    const lineIdx = ctx.index;
    ctx.index += 1;
    return parseInlineOrNestedValue(
        ctx,
        next.content,
        lineIdx,
        next.indent,
        depth + 1,
    );
}

/**
 * Parses Clash / Mihomo YAML text into a JS object, array, or scalar.
 * Supports block mappings/sequences, zero-indent sequences under mapping keys,
 * single-line flow nodes (`- {name: ...}` / `{name: ...}`), full Clash configs
 * (`proxies: [...]`), multi-document streams (`---`), anchors/aliases/merge keys (`<<`),
 * and copy-pasted indented snippets.
 * Never echoes raw input or secrets in error messages.
 */
export function parseClashYaml(rawText) {
    if (typeof rawText !== 'string') {
        throw new Error('Clash YAML 内容无效');
    }
    if (Buffer.byteLength(rawText, 'utf8') > MAX_YAML_BYTES) {
        throw new Error('Clash YAML 配置超过 1 MiB 大小限制');
    }
    const cleaned = rawText
        .replace(/^\uFEFF/, '')
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n');

    const lines = normalizePastedIndentation(cleaned.split('\n'));
    const ctx = {
        lines,
        index: 0,
        anchors: new Map(),
        nodes: 0,
    };

    const docs = [];
    while (ctx.index < ctx.lines.length) {
        const next = skipBlankAndCommentLines(ctx);
        if (!next) break;
        if (isDocumentStart(next.content)) {
            const afterMarker = stripInlineComment(next.content.slice(3)).trim();
            const lineIdx = ctx.index;
            ctx.index += 1;
            if (afterMarker) {
                const inlineDoc = parseInlineOrNestedValue(
                    ctx,
                    afterMarker,
                    lineIdx,
                    0,
                    0,
                );
                if (inlineDoc !== null) docs.push(inlineDoc);
            }
            continue;
        }
        if (isDocumentEnd(next.content)) {
            ctx.index += 1;
            continue;
        }
        const doc = parseBlockNode(ctx, 0, 0);
        if (doc !== null) {
            docs.push(doc);
        }
        const trailing = skipBlankAndCommentLines(ctx);
        if (
            trailing &&
            !isDocumentStart(trailing.content) &&
            !isDocumentEnd(trailing.content)
        ) {
            throw new Error('Clash YAML 格式无效，请检查缩进、冒号和引号');
        }
    }

    if (docs.length === 0) {
        throw new Error('Clash YAML 内容为空');
    }
    if (docs.length === 1) {
        return docs[0];
    }
    return docs.flatMap((item) => (Array.isArray(item) ? item : [item]));
}

/**
 * Checks if a single line is a Clash YAML flow mapping (optionally prefixed with `- `).
 */
export function isSingleLineClashFlow(text) {
    if (typeof text !== 'string') return false;
    const trimmed = text.trim();
    if (!trimmed || trimmed.includes('\n') || trimmed.includes('\r')) {
        return false;
    }
    const stripped = trimmed.replace(/^-\s+/, '');
    return stripped.startsWith('{') && stripped.endsWith('}');
}

/**
 * Conservative heuristic distinguishing Clash YAML documents from plain proxy lines,
 * share URIs, and native JSON so batch import never hijacks line-based inputs.
 */
export function looksLikeClashYaml(rawText) {
    if (typeof rawText !== 'string') return false;
    const cleaned = rawText
        .replace(/^\uFEFF/, '')
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n');
    const lines = cleaned.split('\n');
    const contentLines = [];
    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        contentLines.push({ raw: line, trimmed });
    }
    if (contentLines.length === 0) return false;

    const first = contentLines[0].trimmed;
    // JSON / JSONC comments start with `{`, `[`, or `//` — let JSON path handle those first.
    if (first.startsWith('{') || first.startsWith('[') || first.startsWith('//')) {
        return false;
    }
    if (isDocumentStart(first)) {
        return true;
    }
    if (/^["']?(?:proxies|outbounds)["']?\s*:(?:\s|$)/.test(first)) {
        return true;
    }
    if (isSequenceMarker(first)) {
        const afterDash = first.slice(1).trim();
        if (
            afterDash === '' ||
            afterDash.startsWith('{') ||
            findMappingColon(afterDash) >= 0
        ) {
            return true;
        }
    }

    // Full Clash YAML config (e.g. starts with `port: 7890` and contains top-level `proxies:`)
    const hasTopLevelProxies = contentLines.some(({ raw, trimmed }) => {
        const indent = countLeadingSpaces(raw);
        return (
            indent === 0 &&
            /^["']?(?:proxies|outbounds)["']?\s*:(?:\s|$)/.test(trimmed)
        );
    });
    if (hasTopLevelProxies && findMappingColon(first) >= 0) {
        return true;
    }

    // Single block-style Clash node pasted directly (`name: ...` / `type: ...` / `server: ...`)
    if (
        findMappingColon(first) >= 0 &&
        !first.includes('://') &&
        !first.includes('\t')
    ) {
        const hasNodeKeys = contentLines.some(({ trimmed }) =>
            /^(?:-\s+)?["']?(?:type|server|server_port|port)["']?\s*:(?:\s|$)/.test(
                trimmed,
            ),
        );
        if (hasNodeKeys) {
            return true;
        }
    }

    return false;
}
