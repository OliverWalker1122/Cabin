// Deliberately offline fixtures. No account, form contents or financial data is
// accepted by any endpoint. Each run owns a fresh loopback port and state.
import http from 'node:http';
import { pathToFileURL } from 'node:url';

const shell = (title, content, script = '') =>
    '<!doctype html><html lang="en"><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width"><title>' +
    title +
    ' · Cabin Lab</title><style>' +
    'body{font:16px/1.55 system-ui;margin:0;padding:7vh 5vw;background:#edf3f2;color:#173538}' +
    'main{max-width:580px;padding:36px 46px;margin:auto;background:white;border:1px solid #d1dfdc;border-radius:18px}' +
    'small{color:#006e67;font-weight:700;letter-spacing:.12em}h1{font-size:32px;line-height:1.15}' +
    'a{color:#166962}button{background:#006c61;color:white;border:0;border-radius:7px;cursor:pointer;padding:12px 22px;font:inherit}' +
    'input{display:block;box-sizing:border-box;width:100%;font:inherit;border-radius:6px;border:1px solid #92acaa;padding:7px 10px;margin:3px 0 14px}' +
    'output{font-size:24px;display:block;margin:18px 0}strong{color:#773816}button:disabled{opacity:.65;cursor:default}' +
    '</style><main><small>CABIN LAB · LOCAL FIXTURE</small><h1>' +
    title +
    '</h1>' +
    content +
    '</main><script>' +
    script +
    '</script></html>';
const fields = (names) =>
    Object.entries(names)
        .map(
            ([field, label]) =>
                '<label>' +
                label +
                '<input autocomplete="off" data-cabin-field="' +
                field +
                '" required></label>',
        )
        .join('');
const enrollment = shell(
    'Create a demo profile',
    '<p>Step 1 of 3 · Synthetic contact details only.</p><form data-cabin-form="identity" autocomplete="off">' +
        fields({
            fullName: 'Name',
            email: 'Email',
            phone: 'Phone',
            address: 'Address',
            'custom.department': 'Department',
        }) +
        '<button>Continue</button></form>',
    'document.querySelector("form").onsubmit=e=>{e.preventDefault();location.assign("/verify")}',
);
const verify = shell(
    'Checking your test inbox',
    '<p>Step 2 of 3 · No email will be sent.</p><output>checking</output><button disabled>Continue</button>',
    'const button=document.querySelector("button");button.onclick=()=>location.assign("/payment");' +
        'setTimeout(()=>{document.querySelector("output").value="passed";button.disabled=false},700)',
);
const payment = shell(
    'Review the test card',
    '<p>Step 3 of 3 · Fixed lab fixture only. No payment is made.</p><form data-cabin-form="payment-sandbox" autocomplete="off">' +
        fields({
            cardholder: 'Test cardholder',
            cardNumber: 'Test card number',
            expiry: 'Expiry',
        }) +
        '<button>Confirm simulation</button></form><output>awaiting_verification</output><a href="/receipt" hidden>Check status</a>',
    'document.querySelector("form").onsubmit=async e=>{e.preventDefault();const button=document.querySelector("button");' +
        'if(button.disabled)return;button.disabled=true;document.querySelector("form").reset();' +
        'try{const reply=await fetch("/simulate",{method:"POST",headers:{"X-Cabin-Lab":"synthetic"}});await reply.json()}catch{}' +
        'document.querySelector("output").value="unknown";document.querySelector("a").hidden=false}',
);
// No Cabin-specific attributes on these pages. Deliberately no form post.
const localForm = (title, inputs) =>
    shell(
        title,
        '<p>Synthetic samples only. No data is submitted.</p><form>' +
            inputs +
            '</form><output>ready</output>',
        'document.querySelector("form").onsubmit=e=>{e.preventDefault();document.querySelector("output").value="unexpected submit"}',
    );
const standard = localForm(
    'Contact details',
    '<label>Full name<input autocomplete="name"></label>' +
        '<label>Email<input autocomplete="email" type="email"></label>' +
        '<label>Phone<input autocomplete="tel" type="tel"></label>',
);
const checkout = (expiry, splitName = false) =>
    localForm(
        'Sample checkout',
        (splitName
            ? '<label>Given name<input autocomplete="cc-given-name"></label><label>Family name<input autocomplete="cc-family-name"></label>'
            : '<label>Cardholder<input autocomplete="cc-name"></label>') +
            '<label>Card number<input autocomplete="cc-number" inputmode="numeric"></label>' +
            expiry +
            '<label>Security code<input autocomplete="cc-csc" type="password" maxlength="4"></label>' +
            '<label>Billing postal code<input autocomplete="billing postal-code"></label>',
    );
const standardPages = new Map([
    ['/standard', standard],
    [
        '/contact-split',
        localForm(
            'Separate names',
            '<label>Given name<input autocomplete="given-name"></label><label>Family name<input autocomplete="family-name"></label>',
        ),
    ],
    [
        '/checkout-spaced',
        checkout(
            '<label>Expires<input autocomplete="cc-exp" placeholder="MM / YY" maxlength="7"></label>',
            true,
        ),
    ],
    [
        '/checkout',
        checkout(
            '<label>Expires<input autocomplete="cc-exp" placeholder="MM/YY" maxlength="5"></label>',
        ),
    ],
    [
        '/checkout-long',
        checkout('<label>Expires<input autocomplete="cc-exp" placeholder="MM/YYYY"></label>'),
    ],
    [
        '/checkout-month',
        checkout('<label>Expires<input autocomplete="cc-exp" type="month"></label>'),
    ],
    [
        '/checkout-split',
        checkout(
            '<label>Month<select autocomplete="cc-exp-month"><option value="">MM</option><option>12</option></select></label>' +
                '<label>Year<select autocomplete="cc-exp-year"><option value="">YYYY</option><option>2099</option></select></label>',
        ),
    ],
]);
const demoPeople = {
    north: { name: 'North studio', count: 12 },
    west: { name: 'West studio', count: 7 },
    east: { name: 'East studio', count: 5 },
};
export async function startLab({ embedded = false, frameFor = '' } = {}) {
    // A second, private loopback origin is available only to the supervised lab.
    if (frameFor && !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(frameFor))
        throw new Error('Invalid lab origin');
    let processor;
    let submissions = 0;
    let attempts = 0;
    let refreshed = false;
    let origin;
    const server = http.createServer((req, res) => {
        res.setHeader(
            'Content-Security-Policy',
            "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
        );
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        const reply = (html, status = 200) => {
            res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(html);
        };
        if (
            !origin ||
            'http://' + req.headers.host !== origin ||
            req.headers['transfer-encoding'] ||
            Number(req.headers['content-length'] || 0) !== 0
        )
            return reply('', 400);
        const url = req.url;
        if (frameFor) {
            if (req.method !== 'GET' || url !== '/hosted') return reply('', 404);
            res.setHeader(
                'Content-Security-Policy',
                "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'; base-uri 'none'; frame-ancestors " +
                    frameFor,
            );
            return reply(
                localForm(
                    'Hosted checkout',
                    '<label>Number<input name="card_number" autocomplete="off"></label>' +
                        '<label>Month<select name="card_expiry_month"><option value="">MM</option><option>12</option></select></label>' +
                        '<label>Year<select name="card_expiry_year"><option value="">YYYY</option><option>2099</option></select></label>' +
                        '<label>Code<input type="password" name="card_cvn"></label>',
                ),
            );
        }
        if (processor && req.method === 'GET' && url === '/checkout-frame') {
            res.setHeader(
                'Content-Security-Policy',
                "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'; frame-src " +
                    processor.origin,
            );
            return reply(
                shell(
                    'Merchant',
                    '<iframe title="Checkout" width="540" height="550" src="' +
                        processor.origin +
                        '/hosted"></iframe><output>ready</output>',
                ),
            );
        }
        if (
            req.method === 'POST' &&
            url === '/simulate' &&
            req.headers.origin === origin &&
            req.headers['x-cabin-lab'] === 'synthetic'
        ) {
            attempts++;
            if (submissions) return reply('', 409);
            submissions++;
            // Send headers and only part of the receipt. A reset before the first byte
            // on a reused connection can lead to a browser-level transparent resend.
            res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': '32' });
            return res.write('{"receipt":', () => res.destroy());
        }
        if (req.method !== 'GET') return reply('', 405);
        if (url === '/')
            return reply(
                shell(
                    'Choose a local exercise',
                    '<p><a href="/enroll">Multiple steps and a lost response</a></p>' +
                        '<p><a href="/standard">Contact details</a> · <a href="/checkout">Sample checkout</a> · <a href="/checkout-split">Split expiry</a> · <a href="/checkout-spaced">Separate names</a></p>' +
                        Object.keys(demoPeople)
                            .map(
                                (k) =>
                                    '<p><a href="/demo/' +
                                    k +
                                    '">' +
                                    demoPeople[k].name +
                                    '</a></p>',
                            )
                            .join(''),
                ),
            );
        if (standardPages.has(url)) return reply(standardPages.get(url));
        if (url === '/enroll') return reply(enrollment);
        if (url === '/verify') return reply(verify);
        if (url === '/payment') return reply(payment);
        if (url === '/receipt' || url === '/failed')
            return reply(
                shell(
                    'Application result',
                    '<output>' +
                        (url === '/failed'
                            ? 'failure'
                            : submissions === 1
                              ? 'success'
                              : 'unknown') +
                        '</output>',
                ),
            );
        const key = url.match(/^\/demo\/(north|west|east)$/)?.[1];
        if (key) {
            // This public fixture is a label, never an authentication secret.
            res.setHeader(
                'Set-Cookie',
                'cabin_lab=' + key + '; Max-Age=3600; Path=/demo; HttpOnly; SameSite=Strict',
            );
            return reply(
                shell(
                    demoPeople[key].name,
                    '<p>Signed in · Synthetic workspace</p><a href="/demo/report">Open report</a>',
                ),
            );
        }
        if (url === '/demo/report') {
            const workspace = req.headers.cookie?.match(
                /(?:^|;\s*)cabin_lab=(north|west|east)(?:;|$)/,
            )?.[1];
            if (!workspace)
                return reply(
                    shell('Choose a demo workspace', '<a href="/">Choose workspace</a>'),
                    401,
                );
            const { name, count } = demoPeople[workspace];
            if (workspace === 'west' && !refreshed) {
                refreshed = true;
                return reply(
                    shell(
                        name,
                        '<strong>503 · Report temporarily unavailable</strong><p>Only this report needs a retry.</p><a href="/demo/report">Reload report</a>',
                    ),
                    503,
                );
            }
            return reply(
                shell(
                    name,
                    '<p>Signed in · Synthetic workspace</p><output>' +
                        count +
                        '</output> items need review',
                ),
            );
        }
        reply('', 404);
    });
    await new Promise((resolve, reject) =>
        server.once('error', reject).listen(0, '127.0.0.1', resolve),
    );
    origin = 'http://127.0.0.1:' + server.address().port;
    if (embedded) processor = await startLab({ frameFor: origin });
    return {
        origin,
        processorOrigin: processor?.origin,
        attempts: () => attempts,
        submissions: () => submissions,
        close: async () => {
            await processor?.close();
            await new Promise((resolve) => {
                server.close(resolve);
                server.closeAllConnections();
            });
        },
    };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const lab = await startLab();
    console.log('Cabin Lab · local synthetic data only · ' + lab.origin + '/');
    console.log(
        'Open /enroll or seed each profile with /demo/north, /demo/west or /demo/east. Then use /demo/report. Stop with Ctrl+C.',
    );
    process.once('SIGINT', () => void lab.close());
    process.once('SIGTERM', () => void lab.close());
}
