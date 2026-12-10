import test from 'node:test';
import assert from 'node:assert/strict';
import { validateMacSignature } from '../scripts/verify-mac-package.mjs';

const metadata = `CodeDirectory v=20500 size=400 flags=0x10002(adhoc,runtime) hashes=8+7 location=embedded\nSignature=adhoc\nCDHash=${'a'.repeat(40)}\n`;
const entitlements = '<plist><dict><key>com.apple.security.cs.allow-jit</key><true/><key>com.apple.security.cs.disable-library-validation</key><true/></dict></plist>';

test('macOS package acceptance rejects unsigned builds and ad-hoc builds missing Electron runtime permissions', () => {
    assert.equal(validateMacSignature(metadata, entitlements), 'a'.repeat(40));
    assert.throws(() => validateMacSignature('code object is not signed at all', entitlements), /ad-hoc signature/);
    assert.throws(() => validateMacSignature(metadata.replace('adhoc,runtime', 'adhoc'), entitlements), /Hardened Runtime/);
    assert.throws(() => validateMacSignature(metadata, entitlements.replace('allow-jit', 'unrelated')), /allow-jit/);
    assert.throws(() => validateMacSignature(metadata, entitlements.replace('disable-library-validation', 'unrelated')), /disable-library-validation/);
    assert.throws(() => validateMacSignature(metadata, entitlements.replaceAll('<true/>', '<false/>')), /entitlement/);
});
