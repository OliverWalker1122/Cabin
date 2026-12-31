import { mkdir, readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

// Exercise the real renderer components without starting Electron, another
// browser or another profile. The private IPC boundary is a synthetic fixture.
export async function verifyCardReview(browser) {
    const bundle = await build({
        stdin: {
            resolveDir: process.cwd(),
            loader: 'jsx',
            contents: `
                import {createRoot} from 'react-dom/client';
                import {FluentProvider, webLightTheme} from '@fluentui/react-components';
                import DesktopFillDialog from './src/components/vault/DesktopFillDialog';
                import {getWindowTheme} from './src/theme/win11Theme';
                import {IdentityAccess} from './src/components/vault/VaultControls';
                import CliApprovalHost from './src/components/settings/CliApprovalHost';
                import {useWorkspaceActivity} from './src/hooks/useWorkspaceActivity';
                function ApprovalFixture() {
                    const {approval} = useWorkspaceActivity();
                    return <CliApprovalHost request={approval}/>;
                }
                import CliAccessPanel from './src/components/settings/CliAccessPanel';
                const origin = 'https://shop.example.test';
                const card = {id:'card', kind:'card', title:'差旅卡', last4:'4242', hasCode:true};
                const identity = {id:'contact',kind:'identity',title:'工作资料',present:['fullName','email','phone']};
                let path = 0;
                window.electronAPI = {vault: {
                    status: async () => ({ok:true,data:{state:'unlocked',items:[card,identity]}}),
                    fillSites: async () => ({ok:true, data:[origin]}),
                    pickPosition: async () => ({ok:true, data:[path++, 0]}),
                    previewFill: async ({positions,requestId}) => requestId==='identity'
                        ? {ok:true,data:{origin,fields:['fullName','email','phone'],ticket:'identity',expiresAt:Date.now()+90000}}
                        : !positions && !requestId
                        ? {ok:false, code:'no_form'}
                        : {ok:true, data:{origin, positions, cardType:true, fields:['cardNumber', 'expiry'],
                            fillMode:requestId==='focused'?'focused':undefined,
                            ticket:'fixture', expiresAt:Date.now()+90000, cvc:!!requestId, expiryFormat:'MM/YY',
                            frameOrigins:['https://payments.example.org']}},
                    cancelFill: async () => ({ok:true}),
                    confirmFill: async ({approveFrame,approvePositions,fields,keyboard,resumeAfterFill}) =>
                        approveFrame && fields.length === 2 && (
                            (approvePositions && keyboard === true && !resumeAfterFill) ||
                            (!approvePositions && resumeAfterFill === true))
                            ? {ok:true, data:{filled:2}} : {ok:false, code:'invalid_scope'}
                }};
                const root = createRoot(document.getElementById('root'));
                const render = (request,dark=false) => root.render(
                    <FluentProvider theme={getWindowTheme('cabin',dark)}>
                        <DesktopFillDialog key={request?.requestId || 'desktop'} item={card} request={request}
                            onClose={()=>{}} onDecline={request ? ()=>{} : undefined} onFilled={count=>document.body.dataset.filled=count} />
                    </FluentProvider>);
                window.showAgentRequest = (requestId='agent',dark=false) => {
                    delete document.body.dataset.filled;
                    render({requestId,profileId:'one',reason:requestId==='identity'?'identity':'card',origin,source:'agent',
                        clientId:'pi',fillMode:requestId==='focused'?'focused':undefined,protected:requestId!=='identity', expiresAt:Date.now()+600000},dark);
                };
                window.showManual = () => render();
                function IdentityGrantFixture() {
                    const vault={setFailure(){},busy:false,run:async fn=>fn({
                        authorize:async ({fields,remember,profileId})=>{
                            window.confirmed = {fields,remember,profileId};
                            return true;
                        }
                    })};
                    return <IdentityAccess vault={vault} item={identity} />;
                };
                window.showCliAccess = () => {
                    const grants=[{id:'grant',project:'Local project',scope:'one',client:'pi',remember:true}];
                    window.electronAPI.automation={
                        getStatus:async()=>({enabled:true,running:true}),
                        cliAccess:async()=>({ready:true,command:"npx skills add './skills/cabin' --skill cabin -g",grants}),
                        revokeCli:async id=>{if(id!=='grant')return false; grants.length=0;return true;}
                    };
                    root.render(<FluentProvider theme={webLightTheme}><CliAccessPanel/><IdentityGrantFixture/></FluentProvider>);
                };
                window.showApproval = (mode='one') => {
                    const list = mode==='list';
                    document.documentElement.lang = list ? 'en-US' : 'zh-CN';
                    let changed;
                    let request = {id:mode,project:list ? '/work/'+'long-directory-'.repeat(7) : 'D:/Projects/Travel',
                        client:list?'codex':'pi',canRemember:!list,expiresAt:Date.now()+120000,
                        target:list?null:{name:'工作环境',id:'00000000-0000-4000-8000-000000000001'}};
                    window.electronAPI.on = (name,fn) => { if(name==='cli-approval-changed') changed=fn; };
                    window.electronAPI.automation.cliApproval = async () => request;
                    window.electronAPI.automation.decideCli = async (id,scope,remember) => {
                        window.decision={id,scope,remember};
                        request=null;
                        changed();
                        return true;
                    };
                    root.render(<FluentProvider theme={getWindowTheme('cabin',list)}>
                        <ApprovalFixture key={mode}/>
                    </FluentProvider>);
                };
                window.showCliAccess();
            `,
        },
        plugins: [
            {
                name: 'synthetic-profile',
                setup(builder) {
                    builder.onResolve({ filter: /contexts\/EnvironmentContext$/ }, () => ({
                        path: 'environment',
                        namespace: 'fixture',
                    }));
                    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
                        contents:
                            'export const useEnvironment=()=>({state:{environments:[{id:"one",name:"工作环境",isRunning:true}]}});',
                    }));
                },
            },
        ],
        bundle: true,
        write: false,
        jsx: 'automatic',
        minify: true,
        define: { 'process.env.NODE_ENV': '"production"' },
    });
    const context = await browser.newContext({
        serviceWorkers: 'block',
        viewport: { width: 740, height: 640 },
    });
    try {
        await context.route('**/*', (route) => route.abort());
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.name));
        page.setDefaultTimeout(5000);
        await page.setContent(
            '<!doctype html><html lang="zh-CN"><body><div id="root"></div></body></html>',
        );
        await page.addStyleTag({ content: await readFile('src/index.css', 'utf8') });
        const capture = async (name) => {
            if (process.env.CABIN_DIALOG_PREVIEWS !== '1') return;
            // Only this offline, synthetic page. Never capture payment pages.
            const directory = 'release-builds/dialog-previews';
            await mkdir(directory, { recursive: true });
            await page.mouse.move(5, 5);
            await page.screenshot({
                path: directory + '/' + name + '.png',
                animations: 'disabled',
            });
        };
        await page.addScriptTag({ content: bundle.outputFiles[0].text });
        await page.getByText('已就绪', { exact: true }).waitFor();
        assert.match(await page.getByTestId('cli-install-command').innerText(), /^npx skills add /);
        await page.getByText('Pi · 工作环境', { exact: true }).waitFor();
        await page.getByRole('button', { name: '撤销授权' }).click();
        await page
            .getByRole('alertdialog')
            .getByRole('button', { name: '撤销', exact: true })
            .click();
        await page.getByText('还没有已授权的项目。', { exact: true }).waitFor();
        console.log(
            'PASS · local CLI install command, grant list and confirmed revocation (simulated IPC)',
        );
        assert.deepEqual(errors, []);
        await page.locator('button[aria-label=\"授权 工作资料\"]').click();
        const grant = page.getByRole('dialog');
        await grant.getByRole('button', { name: '允许填写' }).click();
        assert.equal(await page.evaluate(() => window.confirmed), undefined);
        await grant.locator('select[name="profileId"]').selectOption('one');
        await grant.locator('input[name="origin"]').fill('https://shop.example.test');
        await grant.locator('input[name="alias"]').fill('Work');
        await grant.locator('input[name="field"][value="email"]').check();
        await capture('identity-grant');
        await grant.getByRole('button', { name: '允许填写' }).click();
        await grant.waitFor({ state: 'detached' });
        assert.deepEqual(await page.evaluate(() => window.confirmed), {
            fields: ['email'],
            remember: false,
            profileId: 'one',
        });
        await page.evaluate(() => window.showApproval());
        const approval = page.getByRole('alertdialog');
        await approval.getByText('Pi 请求访问 Cabin').waitFor();
        assert.ok(await approval.locator('input[value="scope"]').isChecked());
        assert.ok(await approval.locator('input[name="remember"]').isChecked());
        await capture('access');
        await approval.locator('input[value="all"]').check();
        await approval.locator('input[name="remember"]').uncheck();
        await approval.getByRole('button', { name: '允许所有环境' }).click();
        await approval.waitFor({ state: 'detached' });
        assert.deepEqual(await page.evaluate(() => window.decision), {
            id: 'one',
            scope: 'all',
            remember: false,
        });
        await page.setViewportSize({ width: 740, height: 540 });
        await page.evaluate(() => window.showApproval('list'));
        await approval.getByText('List profiles and sessions only').waitFor();
        assert.equal(await approval.locator('input[name="remember"]').count(), 0);

        await approval.getByRole('button', { name: 'Allow listing only' }).scrollIntoViewIfNeeded();
        await capture('access-dark');
        assert.ok(
            await approval.evaluate((el) =>
                [el, el.querySelector('.fui-DialogContent')].every(
                    (node) => node.scrollWidth <= node.clientWidth + 1,
                ),
            ),
        );
        await page.keyboard.press('Escape');
        await approval.waitFor({ state: 'detached' });
        assert.deepEqual(await page.evaluate(() => window.decision), {
            id: 'list',
            scope: 'deny',
            remember: false,
        });
        console.log(
            'PASS · desktop authorization, scoped default, expanded access, temporary grant and Escape denial (simulated IPC)',
        );
        await page.setViewportSize({ width: 740, height: 640 });
        await page.evaluate(() => {
            document.documentElement.lang = 'zh-CN';
            window.showManual();
        });
        const dialog = page.getByRole('dialog');
        const button = (name) => dialog.getByRole('button', { name, exact: true });
        await button('手动指定位置').click();
        assert.ok(await button('核对位置').isDisabled());
        await button('记下位置').nth(0).click();
        await button('记下位置').nth(1).click();
        await button('核对位置').click();
        await dialog.getByText('https://payments.example.org', { exact: true }).waitFor();
        await dialog.getByText(/按卡号自动选择卡种/).waitFor();
        const resume = dialog.locator('input[name="resumeAfterFill"]');
        assert.equal(await resume.count(), 0);
        const keyboard = dialog.locator('input[name="cardKeyboard"]');
        assert.equal(await keyboard.isChecked(), false);
        await keyboard.check({ force: true });
        assert.ok(await button('确认填写').isDisabled());
        await dialog.locator('input[name="approveFrame"]').check({ force: true });
        assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
        await button('确认填写').click();
        // Fluent portals leave the host body with zero layout height.
        await page.locator('body[data-filled="2"]').waitFor({ state: 'attached' });
        await page.evaluate(() => window.showAgentRequest());
        await resume.waitFor({ state: 'attached' });
        assert.equal(await resume.isChecked(), false);
        await dialog.getByText(/都可能读取网页里的卡号/).waitFor();
        await page.setViewportSize({ width: 800, height: 800 });
        assert.ok(await button('确认填写').isDisabled());
        await dialog.locator('input[name="approveFrame"]').check();
        assert.equal(await dialog.locator('input[name="useSavedCode"]').isChecked(), false);
        await capture('card');
        await dialog.locator('input[name="approveFrame"]').uncheck();
        await page.setViewportSize({ width: 740, height: 540 });
        assert.ok(
            await button('确认填写').evaluate(
                (el) => el.getBoundingClientRect().bottom <= window.innerHeight,
            ),
        );
        await resume.check({ force: true });
        const number = dialog.locator('input[name="fillField"]').first();
        await number.uncheck({ force: true });
        await resume.waitFor({ state: 'detached' });
        await number.check({ force: true });
        assert.equal(await resume.isChecked(), false);
        await resume.check({ force: true });
        await dialog.locator('input[name="approveFrame"]').check({ force: true });
        await button('确认填写').click();
        await page.locator('body[data-filled="2"]').waitFor({ state: 'attached' });
        await page.evaluate(() => window.showAgentRequest('focused', true));
        await dialog.getByText(/逐项定位 · 先填卡号/).waitFor();
        assert.ok(await number.isDisabled());
        assert.ok(!(await resume.isChecked()));
        await dialog.locator('input[name="approveFrame"]').check({ force: true });
        assert.ok(await button('确认填写').isDisabled());
        await resume.check({ force: true });
        assert.ok(await button('确认填写').isEnabled());
        assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
        await page.setViewportSize({ width: 800, height: 840 });
        await capture('focused-dark');
        await page.evaluate(() => window.showAgentRequest('identity'));
        await dialog.getByText('申请填入身份资料').waitFor();
        await button('确认填写').waitFor();
        assert.equal(await resume.count(), 0);
        assert.equal(await keyboard.count(), 0);
        assert.equal(await dialog.locator('input[name="fillField"]').count(), 3);
        await page.setViewportSize({ width: 740, height: 540 });
        await capture('identity');
        assert.deepEqual(errors, []);
        console.log(
            'PASS · compact desktop review, position picker and mandatory approval (simulated IPC)',
        );
    } finally {
        await context.close();
    }
}
