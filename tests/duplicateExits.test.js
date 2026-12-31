import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/utils/duplicateExits.ts', import.meta.url), 'utf8');
const exports = {};
vm.runInNewContext(
    ts.transpileModule(source, {
        compilerOptions: {
            target: ts.ScriptTarget.ES2022,
            module: ts.ModuleKind.CommonJS,
        },
    }).outputText,
    { exports, URL },
);
const { duplicateExitCounts } = exports;

function proxy(id, ip, ipv6) {
    return { id, status: 'running', exitInfo: { status: 'ready', ip, ipv6 } };
}

function counts(...nodes) {
    return Object.fromEntries(duplicateExitCounts(nodes));
}

test('IPv4 probes are compared as trimmed decimal octets, independently of node hostnames', () => {
    assert.deepEqual(
        counts(
            proxy('a', '  192.000.002.010  '),
            proxy('b', '192.0.2.10'),
            { ...proxy('c', '192.0.2.11'), host: '192.0.2.10' },
            { id: 'd', status: 'running', host: '192.0.2.10' },
        ),
        { a: 2, b: 2 },
    );
});

test('stopped or failed nodes and incomplete probes do not contribute cached exit data', () => {
    const node = proxy('active', '192.0.2.23', '2001:db8::23');
    const cached = ['idle', 'checking', 'error'].map((status) => ({
        id: 'probe-' + status,
        status: 'running',
        exitInfo: { ...node.exitInfo, status },
    }));
    assert.deepEqual(
        counts(
            node,
            { ...node, id: 'stopped', status: 'stopped' },
            { ...node, id: 'failed', status: 'error' },
            ...cached,
        ),
        {},
    );
});

test('sharing one node never counts as two proxies even with repeated IP fields', () => {
    const shared = proxy('shared', '192.0.2.24', '::ffff:192.0.2.24');
    assert.deepEqual(counts(shared, { ...shared }), {});
    assert.deepEqual(counts(shared, shared, proxy('another', '192.0.2.24')), {
        shared: 2,
        another: 2,
    });
});

test('equivalent IPv6 spellings match across address fields, adjacent addresses stay separate', () => {
    assert.deepEqual(
        counts(
            proxy('a', undefined, ' 2001:0DB8:0000:0000:0000:0000:0000:00A0 '),
            proxy('b', '2001:db8::a0'),
            proxy('c', undefined, '2001:db8::a1'),
        ),
        { a: 2, b: 2 },
    );
});

test('IPv4-mapped IPv6 matches IPv4 in both dotted and hexadecimal form', () => {
    assert.deepEqual(
        counts(
            proxy('a', '192.0.2.25'),
            proxy('b', undefined, '::FFFF:192.0.2.25'),
            proxy('c', '0:0:0:0:0:ffff:c000:219'),
            proxy('d', '::c000:219'),
        ),
        { a: 3, b: 3, c: 3 },
    );
});

test('a dual-stack node shows the largest group sharing one address, never a sum', () => {
    assert.deepEqual(
        counts(
            proxy('both', '192.0.2.26', '2001:db8::26'),
            proxy('v4', '192.0.2.26'),
            proxy('v6a', undefined, '2001:db8::26'),
            proxy('v6b', undefined, '2001:db8::26'),
        ),
        { both: 3, v4: 2, v6a: 3, v6b: 3 },
    );
});

test('blank, malformed and host:port strings never create a duplicate warning', () => {
    for (const value of [
        '',
        '   ',
        'proxy.example',
        '192.0.2.256',
        '192.0.2.1:443',
        '2001::db8::2',
    ]) {
        assert.deepEqual(counts(proxy('a', value), proxy('b', value)), {}, value);
    }
});
