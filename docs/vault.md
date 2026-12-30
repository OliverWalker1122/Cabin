# Vault

[简体中文](vault_zh.md)

## Local vault

Open **Vault** and choose a passphrase of at least 10 characters. You need both that passphrase and the original system account's keychain to unlock the vault. There is no reset option. Ordinary settings backups exclude the vault.

Choose **New** and a non-sensitive label.

| Item | Available fields |
| --- | --- |
| Identity | Full name, email, phone, company, mailing address and up to 12 ordinary custom fields. Keep secrets out of custom fields. |
| Login | Username, password and optional website origin. Only the scheme, host and port are kept. |
| Credit card | Cardholder, number, expiry, billing address, contact details and an optional device-only code. The checksum and date checks cannot predict issuer acceptance. |

The list shows labels, types and the last four digits of cards. Select an item, then use the eye button to view one field for up to 20 seconds. It hides on window blur. When editing, leave existing fields blank to preserve them or explicitly clear optional fields. Code storage is off by default. Keep one-time passwords, PINs and bank authentication out of the vault.

Choose **Lock** to lock immediately. The vault also locks after 15 minutes of inactivity, on screen lock or suspend, and when the main window hides to the tray or reloads. Unsaved changes are discarded.

## Import one card from a local JSON file

Unlock **Vault**, choose **New → Credit card** and select **Import from JSON** before entering any card details. Pick one UTF-8 JSON file of up to 256 KB. Cabin processes it in the local editor and leaves existing entries intact. Closing the editor discards the draft.

- Use a top-level `cardNumber` or a `number` inside an object such as `credit_card` or `payment.card`. Use a digit string to preserve the number exactly. Spaces and hyphens are accepted.
- The editor recognizes `nameOnCard`, separate given and family names, `expiry` or separate `exp_month` and `exp_year`. Complete missing details, billing address and contact information yourself. The importer ignores security codes, passwords and unknown fields.
- Check the last four digits, label, cardholder and expiry before choosing **Save**. To save a security code, opt in and type it yourself. Cancel and start again if the file was incorrect.
- Saving protects the vault entry. The source file remains unchanged. Keep it out of repositories and agent conversations. For an encrypted `.cav` archive, use **Restore** instead.

## Back up or move devices

Unlock the vault and choose **Back up**. Set a separate password of at least 10 characters. Save a new `.cav` file. Cabin refuses to overwrite existing files. Store its password separately. Anyone with both can recover all included logins and card numbers.

On the destination device, create or unlock a local vault and choose **Restore**. Enter the backup password and select the file. Restore merges new records, skips existing IDs and discards grants and saved security codes. The archive never includes those values. The original keychain is unnecessary for this portable backup.

## When to use the Vault

Install the [Cabin Skill](quickstart.md) from **AI access → Get started**. Existing MCP and REST clients share the [fill and handback guide in the Skill](../skills/cabin/references/vault.md). Browser access and Vault unlocking are separate.

- **An existing source is available.** The agent uses the task context and authorized tools first. A saved payment method or configured verification flow can cover its own step.
- **The Vault can help.** Ask for a Cabin fill explicitly, or let the agent consider it when required contact or card details have no known source. Participating sites can use [preauthorized contact fields](#preauthorize-identity-fields-for-participating-sites). Identity grants exclude cards.
- **The owner is needed.** Desktop review asks you to confirm this fill. If a site needs personal action or the task is blocked, the agent can [hand back the original page](#ask-for-help-when-blocked). A manual `request_assistance` leaves card selection closed.

### Request a desktop-reviewed fill

Try “Open the checkout in this profile. Ask Cabin to fill my card. Wait for me to review it. Do not submit or read back any values.”

1. The agent keeps the original profile and tab open. For a Cabin card fill it [checks the permitted mode](#choose-a-card-fill-mode) first. It can map empty controls for a whole form or focus the empty number for focused mode. The request uses the merchant origin in the address bar. The agent pauses page operations, snapshots and recording during review.
2. Open the desktop notification or **Review fill** banner. Check the profile, client label and merchant. Unlock the vault and select a card if necessary. For an embedded payment form, check any intermediate sites and the actual recipient, then explicitly approve this payment frame. Decline the request if you do not recognize the sites.
3. Review the fields. Only the holder, number and expiry are selected by default for a card. You can deselect fields or add specific billing or contact details. If a code field is available, leave it blank, enter a one-time code or explicitly select **Use the saved code this time**.
4. Choose **Confirm fill** and check the original browser. Cabin does not click Submit. Only use a trusted site. A website can respond to input events on its own.
5. By default, leave the card page before choosing **Done, resume**. If you opted to [return access after filling](#returning-access-to-the-agent), a verified fill lets the agent reconnect immediately. For a mistaken request, choose **Decline** before filling. **Later** keeps the request pending and other clients waiting.

This local demo shows two loopback origins with different ports. Confirmation stays disabled until the user approves the recipient.

![Desktop approval for a synthetic embedded checkout, labeled Pi](images/vault-review-embedded-zh.png)

### Existing MCP or REST clients

Desktop Skill users can use the [desktop commands](quickstart.md#optional-vault-fills). The requests below are for previously configured MCP or REST clients.

Call `manage_profile` or `POST /api/v1/profiles/manage`. Use the scheme, host and optional port of the top-level site. Never supply an iframe URL. An optional `clientId` label accepts `pi`, `codex`, `claude` or `other`. Never send an entry identifier, selector, personal data, card details or page text.

For a card, query the mode first. Use the whole-form example below only if the result is `form`. For `focused`, use the [focused workflow](#choose-a-card-fill-mode). Contact requests use `reason: "identity"` without a card mode query.

```json
{ "action": "card_mode", "profileId": "<profile UUID>" }
```

```json
{ "action": "request_fill", "profileId": "<profile UUID>", "origin": "https://checkout.example.org", "reason": "card", "clientId": "pi" }
```

```json
{ "action": "assistance_status", "profileId": "<profile UUID>", "requestId": "<request UUID>" }
```

`request_fill` includes a structural check. For a check alone, use `fill_check` with `profileId`, `origin`, `reason` and any optional card positions. This never opens the vault or prompts. It returns no card information, field values, recipient names, selectors or page text.

### Choose a card fill mode

Unlock **Vault** and select **AI card fill mode**. Only the selected mode is allowed across all local profiles. Finish or cancel active AI card requests before switching. Manual fills are unaffected. Selecting a mode does not approve filling, returning control or submission.

When using Cabin for a card, before locating fields run `cabin card-mode` or pass only `action: "card_mode"` and the original `profileId` to query the required `fillMode`. Stop on mismatch.

MCP `manage_profile` and local REST `POST /api/v1/profiles/manage` accept the same JSON. Use CDP to locate fields. Do not switch modes to retry after refusal or interruption.

- `fillMode: "form"` is the default. Review the whole form, optionally with `cardHints`. Browser access stays paused by default.
- `fillMode: "focused"` allows a trusted agent to locate fields individually, including controls that appear later. It requires the desktop, HTTPS and explicit consent to return browser access after the number. Other tools with profile access could then read the card on the page.

Focus the empty card number using normal CDP controls. Send the following to Cabin only. Never type placeholders into the site or mix them with `cardHints`. For preflight use `fill_check` and omit `clientId`.

```json
{
  "action": "request_fill", "profileId": "<original profile UUID>",
  "origin": "https://checkout.example.org", "reason": "card", "clientId": "pi",
  "fillMode": "focused", "placeholder": "{{CABIN:CARD_NUM}}"
}
```

While pending poll only `assistance_status` with the original IDs. The owner chooses a card and allowed fields and approves resuming access after the number. On `user_done` with `resumedAfterFill: true`, reconnect to the same profile. Never read back, capture or record filled data. Focus one approved empty control and send one exact placeholder from `remaining`.

```json
{
  "action": "fill_field", "profileId": "<original profile UUID>",
  "requestId": "<original request UUID>", "placeholder": "{{CABIN:CARD_EXP}}"
}
```

Use either the combined expiry above or separate `{{CABIN:CARD_EXP_M}}` and `{{CABIN:CARD_EXP_Y}}` (together they count as one). Use `{{CABIN:CARD_CVC}}` only if approved. Card type follows the number. Each field is single-use. An empty list ends the authorization. No receipt authorizes submission.

The original tab, merchant and recipient must still match. Same-parent sibling payment frames can share a recipient. Cabin checks focus, purpose, visibility and editability. On failure keep the page for manual review. The authorization lasts two minutes after the number. Polling does not extend it. To revoke unused fields, send `cancel_fill` with the original IDs or use **Stop remaining fills** in Cabin. Expiry, vault lock and profile closure also revoke unused fields. Filled values stay on the page. A one-time code awaiting use stays wrapped by the system keychain in memory and is never written to a file. Ordinary CDP text, scripts and page content never trigger vault access.

### Automatic card type

When the reviewed form has a native card type radio group or dropdown, the desktop preview indicates that approving the number also approves matching its network locally. Cabin supports Visa, Mastercard and American Express. No extra position or card data is sent to the agent. The derived choice does not add to `filled`. Deselecting the card number skips this step.

Cabin identifies the group by explicit names or `autocomplete="cc-type"` and matches option identifiers and labels. A matching selection stays in place. A conflicting selection, ambiguous match or rejected choice stops the fill with `card_type_unverified`. Check custom widgets, unrecognized groups and choices outside the number's form manually. Cabin never activates a submit button.

### Returning access to the agent

By default access stays paused. Review the site, leave the card page and select **Done, resume**. The agent should poll the same request every 15 seconds until a terminal status.

For an agent's card request you can select **Resume agent access after this fill**. Only a verified fill with the desktop still focused and a valid request returns `user_done` with `resumedAfterFill: true`. The agent can immediately reconnect to the original profile. This desktop-only choice is never saved. Conflicting networks, interrupted writes, uncertain results and expiry during the write keep access paused.

**All tools with access to this profile could then read the card number and security code still on the page.** Enable only if you trust them. Cabin does not click Finish. Adding a card, submitting or paying requires separate authorization. Cabin cannot wake an agent that has already ended its turn.

### Keyboard input

Keep the default for ordinary forms. If the page requires keyboard events, select **Type card digits one key at a time** in the desktop review before confirming. Only the desktop user can enable this option for the current fill. It covers card number, expiry and approved security code text inputs. Selects, native month controls and contact fields retain their usual behavior.

Cabin reuses the existing key mapping on its private CDP connection. Keep the review window in front and leave the page, tab and caret unchanged. Focus and previous input are checked before each event, but dispatch is a separate operation. An interruption can leave a partial entry. Cabin does not retry using another method. Review the page and leave it before resuming access.

When billing details are above the card inputs, Cabin scrolls the reviewed control into view after approval, then rechecks the control, visibility and focus. Preview does not scroll. Replaced or covered fields stop the fill.

While `assistance_status` is `pending`, `writing: true` indicates a write in progress. With `uncertain: true`, the owner already approved but delivery could not be verified. Some fields may contain data. Check the original page and do not retry. The fixed `issue` distinguishes covered inputs, focus changes, unexpected input, frame changes, pre-write validation and other changes.

### Suggested positions and manual selection

Keep standard forms on the default path. For separate payment frames or inputs outside a form, an agent may inspect only the empty page structure before handoff. Include the same optional `cardHints` in `fill_check` and `request_fill`. Each payment frame below has one control.

```json
{
  "action": "request_fill", "reason": "card", "clientId": "pi",
  "profileId": "<profile UUID>", "origin": "https://checkout.example.org",
  "cardHints": { "cardNumber": [0, 0], "expiry": [1, 0], "cvc": [2, 0] }
}
```

- Count from **0** in the API. Each path lists the successive iframe indices from the merchant and ends with the index among all `input,select,textarea` controls in document order, including hidden ones. Use `[2]` for the third control on the top page. Never send values, selectors, URLs, screenshots or CDP node IDs. Both CLI commands accept the same positions object as `--card-hints`.
- Include `cardNumber` and either `expiry` or both `month` and `year`. Optional roles are `cardholder` and `cvc`. A code position alone never authorizes supplying a code.
- From the vault, choose **Fill web form → Choose field positions**. Focus an empty control on the page, return to Cabin and click **Use focus** for its role. Repeat and choose **Review positions**. Desktop positions count from **1**. An existing agent request cannot be remapped.
- Cabin independently verifies field purpose, type, visibility and ownership. It can check exact English and Chinese labels. Positions must belong to one document or sibling frames with one exact recipient origin and a common parent. Decline any unexpected merchant, recipient or field.
- A multi-frame write cannot be rolled back as a unit. If the page changes, check what was filled manually. Do not retry. Leave the payment page before resuming the guarded connection.

| Check result | Next step |
| --- | --- |
| `ready` | A form matches. `embedded` indicates a frame. The user still needs to select an item and approve. |
| `busy` | Another request is pending. Only its category and deadline are reported. The user must resolve it. |
| `site_not_found` | Verify the profile and address bar origin. |
| `ambiguous` | Keep only one matching tab and form. Check for duplicate fields. |
| `no_form`, `unsupported`, `unavailable` | Verify visibility, loading and the requested category. Ask for manual help with `request_assistance` if needed. |

Check `issue` on a failed preflight or `error.details.issue` on a refused fill request. These fixed codes exclude page content, URLs, field names and values.

| Issue | Next step |
| --- | --- |
| `multiple_tabs`, `multiple_forms` | Ask the owner to keep one matching tab and form. |
| `field_conflict`, `duplicate_field` | Ask the owner to review conflicting or repeated field hints. |
| `cross_origin_action`, `insecure_origin` | Stop and verify the recipient. The form submits to another origin or the origin is unsuitable. |
| `not_editable`, `unsupported_control`, `too_many_controls` | Check that the page has fully loaded. Required controls are unavailable, unsupported or too numerous. |
| `expiry_layout`, `missing_expiry` | Ask the owner to review conflicting, incomplete or missing expiration controls. |

For manual help, send only `action: "request_assistance"`, `profileId` and the original `reason`. Omit `origin` and `clientId`. The **Manual payment assistance** banner does not open a card picker.

Keep `reason=card` for cards. `identity_catalog` lists identity grants only. On `ASSISTANCE_PENDING` wait for the owner to resolve the previous request. Do not retry or switch categories.

In a bound project, the CLI supports the same workflow. Add the same `--id` to each command if unbound.

```sh
cabin fill-check --kind card --origin https://checkout.example.org --json
cabin fill --kind card --origin https://checkout.example.org --client pi --json
cabin fill-status --request REQUEST_UUID --json
```

While `pending`, poll only the status. A `filled` count means that the specified number of data fields was written. A split expiration counts as one. Keep waiting. Only `user_done` permits reconnecting to the original profile. It does not establish success, accept terms or authorize payment. Stop on `declined` or `expired`. Requests live in memory for ten minutes. Duplicate pending requests for the same profile, origin, category and client label reuse their ID. A terminal decision remains available to the next poll for up to ten more minutes or until a new request replaces it. An expired ticket with `profileBusy=true` means a pending request or a desktop hold still occupies this profile. Previews expire after 90 seconds or one attempt. Closing the profile or quitting Cabin removes the request. Expiry alone cannot restore browser access after a real card write, uncertain delivery or manual card handoff. The owner must confirm that the card page is gone.

## Fill a form yourself

- Keep the intended tab visible. In **Vault**, choose **Fill page** beside a card or identity, select the running profile and site, check the fields and confirm.
- To start at an input, enable **Cabin inline fill suggestions** under the browser extension settings. Save and restart your standard Chrome profile. Select a suggestion to open the same desktop confirmation. The bundled extension is off by default and is omitted from the fingerprint engine.
- On a card or identity choose **Add separate given and family names** to supply `given-name` and `family-name` or the corresponding `cc-given-name` and `cc-family-name` fields. Cabin does not infer a name order from the full name.
- Enter `0930`, `09/30` or `09/2030` when saving a card. The desktop driver supports `MM/YY`, `MM / YY`, `MM/YYYY`, separate month and year controls and HTML month inputs. The fallback is `MM/YY`. Storage stays compatible with `MM/YYYY`.
- To store a code on a personal device, explicitly turn on **Save encrypted CVV or CVC on this device** and enter three or four digits. Viewing it requires the master password again. When replacing the card number, enter a new code or turn saving off. Turning it off and saving removes the stored code. A one-time code is not saved.
- Standard HTML `autocomplete` hints are preferred. Identity details require a top-level form. A card can also go into one visible form inside a same-site or cross-site payment frame. With no useful hints, Cabin recognizes a fixed set of exact normalized names or IDs, such as `card_number`, `card_expiry_month`, `card_expiry_year` and `card_cvn`. A number inferred solely by name needs a matching expiry. Page text is never used to guess fields.
- Card previews skip unsupported or locked optional controls such as billing email and security code. A complete, editable month and year pair may coexist with one hidden combined expiration field inferred by name. Cabin only fills the visible pair and leaves the hidden value untouched. Hidden card numbers, incomplete pairs and conflicting visible fields still block filling.
- Keep one matching merchant tab. Confirmation rechecks the document, frame chain, visibility, controls and destination. Conflicting inputs, multiple candidate forms, custom controls, cross-site submission targets or unverified split fields may require manual handling. Real cards require HTTPS at every level. The fixed simulated card is restricted to the loopback lab at `http://127.0.0.1:port`. The legacy **Test fill** action is limited to the explicit [L5 sandbox](verification.md).

## Try it with a simulated card

1. Run `npm run demo:lab` in the source tree, or `node scripts/cabin-lab.mjs` in the CLI package. Note the printed loopback origin. Its port changes between runs.
2. Save a card labeled “Demo” with holder `Test Person`, the pair `42` repeated eight times and expiry `12/99`. Leave the code empty. Never use real information in the lab.
3. In a standard Chrome profile open the printed address and choose **Sample checkout**. Ask your connected agent to request a card fill without submitting. Alternatively, choose **Fill page** beside the card.
4. Check the loopback port, card and selected fields in Cabin. Enter `000` to try the one-time code. Confirm and verify that the demo page still shows `ready`. Close the test tab before resuming the agent. Press Ctrl+C to stop the lab.

## Ask for help when blocked

Continue normal authorized steps including site checks, waiting and navigation without progress reports. When the agent cannot continue or needs the account holder, preserve the original page and request assistance. For specific manual input use `login`, `identity` or `card`. Poll and resume as above.

```json
{ "action": "request_assistance", "profileId": "<profile UUID>", "reason": "blocked" }
```

## Preauthorize identity fields for participating sites

1. Choose **Access** next to an identity. Select a browser profile, exact site origin (scheme, host and port), client label, non-sensitive alias and the minimum set of fields. Use HTTPS. Local fixtures may use HTTP on `127.0.0.1` or `[::1]`.
2. A grant allows one attempt by default, even if delivery fails. A remembered grant remains usable while unlocked until you revoke it or change a selected value.
3. Open only one tab for that origin in the selected profile. The site must opt in. Cabin requires a visible top-level document, one marked form, a same-origin action and matching writable, visible inputs with no conflicting values. The operation does not submit.

Send these separate requests to `manage_profile` or `POST /api/v1/profiles/manage`. Match the expected alias in the catalog, then use its grant ID and selected fields. The response reports the number filled, action and profile ID. The form below shows the required markers. Use `custom.department` for a custom key named department.

```json
{ "action": "identity_catalog", "profileId": "<UUID>", "origin": "https://portal.example.org", "clientId": "codex" }
```

```json
{ "action": "use_identity", "profileId": "<UUID>", "origin": "https://portal.example.org", "clientId": "codex", "grantId": "<grant UUID>", "fields": ["fullName", "email"] }
```

```html
<form data-cabin-form="identity" autocomplete="off">
  <label>Name <input data-cabin-field="fullName"></label>
  <label>Email <input type="email" data-cabin-field="email"></label>
</form>
```

## Storage and trust

The local provider protects a random device secret with [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage). It combines the secret with a passphrase, a separate salt, scrypt and AES-256-GCM. Ciphertext lives in `identity-vault.json` under the current configuration directory. Linux requires a supported keyring. Copying a data directory through settings includes ciphertext. Switching directories without copying leaves data in place.

The API reports structural status, grant metadata, field counts and handoff status. It cannot unlock or export the vault. Client labels are self-declared. Real card requests disconnect this profile's guarded CDP clients and pause new connections and discovery on the shared and profile-specific routes. Desktop and extension fills also pause access for real cards. The loopback demo and ordinary identity fills still depend on the client pausing reads.

The site can access the values it receives. Guarded CDP cannot control independent desktop, browser, debugger or recording access. Do not resume while details remain on the page. Keep private files, the clipboard, recordings and filled fields out of the model context.

The registry reserves Bitwarden and 1Password providers. Neither is implemented. There is no third-party discovery, import or sync.
