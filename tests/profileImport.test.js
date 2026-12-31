import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeImportName, parseProfileImport } from '../electron/domain/profileImport.js';

function parseJson(value) {
    return parseProfileImport(JSON.stringify(value));
}

function rejects(content, reason = 'invalid_file') {
    assert.throws(
        () => parseProfileImport(content),
        (e) => e instanceof Error && e.message === reason,
    );
}

test('Cabin CSV template preserves Unicode and quoted data, blank proxy name means no binding requested', () => {
    const csv =
        '\ufeffname,groupName,tags,notes,proxyName\r\n' +
        '"North, West", 工作组 ,"QA|qa|Team, 日常","first line\r\nsecond ""line""",\r\n' +
        'South,,,,东京备用\r\n';
    assert.deepEqual(parseProfileImport(csv), {
        source: 'csv',
        ignored: false,
        rows: [
            {
                row: 2,
                name: 'North, West',
                groupName: '工作组',
                tags: ['QA', 'Team', '日常'],
                notes: 'first line\nsecond "line"',
                requiresProxy: false,
            },
            {
                row: 3,
                name: 'South',
                groupName: '导入环境',
                tags: [],
                notes: '',
                requiresProxy: true,
                proxyName: '东京备用',
            },
        ],
    });
});

test('Chinese headers, semicolon and tab separators normalize tags and never use notes as a proxy', () => {
    for (const separator of [';', '\t']) {
        const source =
            ['环境名称', '所属分组', '标签', '备注', '代理名称'].join(separator) +
            '\n' +
            ['项目 A', '内部', '"A|a;B；C，D"', '"单号, 2"', ' '].join(separator);
        const { rows, ignored } = parseProfileImport(source);
        assert.equal(ignored, false);
        assert.deepEqual(rows, [
            {
                row: 2,
                name: '项目 A',
                groupName: '内部',
                tags: ['A', 'B', 'C', 'D'],
                notes: '单号, 2',
                requiresProxy: false,
            },
        ]);
    }
});

test('flat JSON, arrays and nested lists apply the same metadata and tag limits', () => {
    const tags = ['测'.repeat(40), 'A', 'a', ...Array.from({ length: 20 }, (_, n) => 'T' + n)];
    const row = { profile_name: 'Study', group_name: 'Learning', tags, remark: 'Read only' };
    for (const value of [
        row,
        [row],
        { profiles: [row] },
        { data: { items: [row] } },
        { result: { rows: [row] } },
    ]) {
        const imported = parseJson(value);
        assert.equal(imported.source, 'json');
        assert.equal(imported.rows[0].row, 1);
        assert.equal(imported.rows[0].name, 'Study');
        assert.equal(imported.rows[0].notes, 'Read only');
        assert.equal(imported.rows[0].tags.length, 12);
        assert.equal(imported.rows[0].tags[0], '测'.repeat(24));
        assert.equal(imported.rows[0].tags[1], 'A');
    }
});

test('AdsPower list maps only approved columns and recognizes explicit no_proxy', () => {
    const data = {
        code: 0,
        data: {
            list: [
                {
                    profile_no: '001',
                    name: 'Shop A',
                    group_name: 'Store',
                    remark: 'Tokyo',
                    user_proxy_config: { proxy_soft: 'no_proxy' },
                },
                {
                    profile_no: '002',
                    name: 'Shop B',
                    username: 'drop-a',
                    password: 'drop-b',
                    cookie: 'drop-c',
                    fakey: 'drop-d',
                    user_proxy_config: {
                        proxy_soft: 'other',
                        proxy_host: '192.0.2.5',
                        proxy_port: '8000',
                        proxy_user: 'drop-e',
                        proxy_password: 'drop-f',
                    },
                    fingerprint_config: { ua: 'drop-g' },
                    open_urls: ['https://drop.example.test/'],
                },
                { profile_no: '003', name: 'Shop C' },
            ],
        },
    };
    const imported = parseJson(data);
    assert.equal(imported.source, 'adspower');
    assert.equal(imported.ignored, true);
    assert.deepEqual(imported.rows, [
        {
            row: 1,
            name: 'Shop A',
            groupName: 'Store',
            tags: [],
            notes: 'Tokyo',
            requiresProxy: false,
        },
        { row: 2, name: 'Shop B', groupName: '导入环境', tags: [], notes: '', requiresProxy: true },
        { row: 3, name: 'Shop C', groupName: '导入环境', tags: [], notes: '', requiresProxy: true },
    ]);
    assert.doesNotMatch(JSON.stringify(imported), /drop-|192\.0/);
});

test('BitBrowser profile settings stay private, missing or contradictory proxy configuration requires re-binding', () => {
    const imported = parseJson({
        success: true,
        data: {
            list: [
                {
                    seq: 1,
                    name: 'Local',
                    groupName: 'Team',
                    proxyMethod: 2,
                    proxyType: 'noproxy',
                    host: '',
                    port: 0,
                },
                {
                    seq: 2,
                    name: 'Work',
                    browserFingerPrint: { webGL: 'drop' },
                    proxyType: 'socks5',
                    host: '192.0.2.1',
                    proxyUserName: 'drop',
                },
                { seq: 3, name: 'Empty', proxyMethod: 2 },
                {
                    seq: 4,
                    name: 'Conflict',
                    proxyType: 'noproxy',
                    proxyMethod: 3,
                    proxyPassword: 'drop',
                },
            ],
        },
    });
    assert.equal(imported.source, 'bitbrowser');
    assert.deepEqual(
        imported.rows.map((x) => x.requiresProxy),
        [false, true, true, true],
    );
    assert.doesNotMatch(JSON.stringify(imported), /drop|192\.0|webGL/);
    for (const value of [
        { source: 'BitBrowser', profiles: [{ name: 'A' }] },
        { adspower: [{ name: 'B' }] },
    ]) {
        assert.equal(parseJson(value).rows[0].requiresProxy, true);
    }
});

test('vendor CSV recognizes nested settings and requires a selection if no reliable direct mode is given', () => {
    const a = parseProfileImport(
        'serial_number,name,user_proxy_config\n1,One,"{""proxy_soft"":""no_proxy""}"\n2,Two,\n3,Three,{bad',
    );
    assert.equal(a.source, 'adspower');
    assert.deepEqual(
        a.rows.map((r) => r.requiresProxy),
        [false, true, true],
    );
    const b = parseProfileImport(
        '窗口序号,窗口名称,代理类型,代理主机\n1,本地,直连,\n2,二号,,\n3,三号,直连,192.0.2.2',
    );
    assert.equal(b.source, 'bitbrowser');
    assert.deepEqual(
        b.rows.map((r) => r.requiresProxy),
        [false, true, true],
    );
    assert.doesNotMatch(JSON.stringify(b), /192\.0/);
});

test('unknown network settings, nested proxy hints and conflicting values never silently permit default network', () => {
    for (const setting of [
        { proxy: 'unknown' },
        { proxy: 'd.i.r.e.c.t' },
        { proxy: '' },
        { proxyId: 0 },
        { proxy: null },
        { host: 'server' },
        { proxyConfig: {} },
        { config: '{"user_proxy_config":{"proxy_soft":"other"}}' },
        { ipType: 'custom' },
        { proxyType: 'direct', proxyPort: 8080 },
        { proxyType: 'none', proxyUser: 'test' },
        { settings: [{ options: { proxyMode: 'custom' } }] },
        { proxy: 'none', proxyName: 'East' },
        { user_proxy_config: { proxy_soft: 'no_proxy', proxy_host: 'example.invalid' } },
    ]) {
        const { rows } = parseJson([{ name: 'Local', ...setting }]);
        assert.equal(rows[0].requiresProxy, true);
    }
    assert.equal(
        parseJson({ proxyConfig: {}, profiles: [{ name: 'A' }] }).rows[0].requiresProxy,
        true,
    );
});

test('only explicit proxyName labels are eligible for display or matching', () => {
    const imported = parseJson([
        { name: 'A', proxy_name: '  East · A  ' },
        { name: 'B', 代理名称: '西区' },
        { name: 'C', proxy: 'RawName' },
        { name: 'D', proxyName: '192.0.2.3:1234' },
        { name: 'E', proxyName: 'socks5://demo.example.test' },
        { name: 'F', proxyName: 'person:synthetic' },
        { name: 'G', proxyName: { name: 'Hidden' } },
        { name: 'H', proxyName: '=SAMPLE()' },
    ]);
    assert.equal(imported.ignored, true);
    assert.deepEqual(imported.rows.map((r) => r.proxyName).filter(Boolean), ['East · A', '西区']);
    assert.ok(imported.rows.every((row) => row.requiresProxy));
    assert.doesNotMatch(JSON.stringify(imported), /192\.0|RawName|socks5|person|Hidden|SAMPLE/);
});

test('duplicates are compared after control removal, compatibility normalization and case-folding', () => {
    assert.equal(normalizeImportName('  標記\u200b　Ａ  B\r\nC  '), '標記 a b c');
    const result = parseJson([
        { name: '	 Tes\u202et  Profile', groupName: '  Te\u200bam ' },
        { name: 'ＴＥＳＴ profile' },
        { name: 'test profile' },
        { name: '  ' },
        { notes: 'no name' },
    ]);
    assert.equal(result.rows[0].name, 'Test  Profile');
    assert.equal(result.rows[0].groupName, 'Team');
    assert.deepEqual(
        result.rows.map((x) => x.issue),
        [undefined, 'duplicate', 'duplicate', 'missing_name', 'missing_name'],
    );
});

test('obvious secrets, accounts, URLs and spreadsheet formulas never survive inside metadata', () => {
    const unsafe = [
        'https://sample.example.test/q',
        'qa.example.test',
        'demo@example.test',
        '192.0.2.6',
        'Password: synthetic',
        'cookie=synthetic',
        'api_key synthetic',
        '令牌 synthetic',
        '\t  =SUM(3,4)',
        '\u200b+CELL()',
        '-CELL()',
        'first\r\n   =CELL()',
        '＠CELL()',
        'proxy-user:sample',
        'session_id=sample',
        '0000 0000 0000 0000',
    ];
    for (const text of unsafe) {
        for (const key of ['notes', 'groupName', 'name', 'tags']) {
            const result = parseJson([{ name: 'A', [key]: text }]);
            assert.equal(result.ignored, true, key);
            assert.equal(result.rows[0].issue, 'invalid_value', key);
            const field = result.rows[0][key];
            assert.ok(
                field === '' || field === '导入环境' || (Array.isArray(field) && !field.length),
            );
        }
    }
});

test('invalid metadata cannot become an environment', () => {
    const rows = parseJson([
        { name: '名'.repeat(61) },
        { name: 'A', groupName: '组'.repeat(61) },
        { name: 'B', notes: '日'.repeat(1501) },
        { name: 'C', tags: [{ id: 1 }] },
        { name: 'D', groupName: '全部' },
        { name: { name: 'A' } },
    ]).rows;
    assert.ok(rows.every((r) => r.issue === 'invalid_value'));
});

test('ambiguous columns and malformed input fail with fixed messages', () => {
    for (const source of [
        '',
        null,
        '\ufeff',
        '[]',
        '[1]',
        '{broken',
        '{"name":"sample","name":"again"}',
        '{"name":"sample","\\u006eame":"again"}',
        '{"name":"sample","环境名":"again"}',
        '{"profiles":[],"items":[]}',
        'name,环境名\nA,B',
        'name,notes,备注\nA,1,2',
        'name,\nA,b',
        '\tname\n\tA',
        'name\n"A',
        'name\n"A"x',
        'name\nA,b',
        'name,notes\nA',
        'name\n',
        'name\nA\0b',
        'name\n\ufffd',
    ])
        rejects(source);
    rejects('username,password\nA,B', 'missing_columns');
    rejects('{"account":"example"}', 'missing_columns');
});

test('row and UTF-8 byte limits are enforced without truncating input or exposing it', () => {
    const rows = Array.from({ length: 500 }, (_, n) => ({ name: 'Row ' + n }));
    assert.equal(parseJson(rows).rows.length, 500);
    const csv = ['name', ...rows.map((row) => row.name)].join('\n');
    assert.equal(parseProfileImport(csv).rows.length, 500);
    rejects(csv + '\nextra', 'too_many');
    rejects(JSON.stringify([...rows, { name: 'extra' }]), 'too_many');
    rejects('name\n' + '字'.repeat(1400000), 'too_many');
});
