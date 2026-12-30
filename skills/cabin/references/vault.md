# Cabin Vault

Use this workflow only for the missing information or the source the user chose. For example, keep a supplied billing address and request only the missing card. A configured tool can handle verification codes independently. Cabin has no code retrieval service.

## Request one reviewed fill

Keep the same profile and intended tab. Use the address bar origin (scheme, host and optional port), even when a payment provider owns an iframe. Replace `https://shop.example.org` below with that origin. Keep values, page content, selectors and private files out of requests. Cabin shows the recipient and fields for desktop approval.

Use **one column**. The right column lists actions for `manage_profile` or `POST /api/v1/profiles/manage`. Include the original `profileId` in each action. For `request_fill` include `origin` and optionally `clientId` (`pi`, `codex`, `claude` or `other`).

| Task | Desktop script | MCP or REST |
| --- | --- | --- |
| Contact details | `cabin fill --kind identity --origin https://shop.example.org` | `request_fill` with `reason: "identity"` |
| Before locating card controls | `cabin card-mode` | `card_mode` with only the profile ID |
| If `fillMode` is `form` | `cabin card --mode form --origin https://shop.example.org` | `request_fill` with `reason: "card", fillMode: "form"` |
| If `fillMode` is `focused`, after focusing the number | `cabin card --mode focused --origin https://shop.example.org` | `request_fill` with `reason: "card", fillMode: "focused", placeholder: "{{CABIN:CARD_NUM}}"` |
| Poll this request | `cabin fill-status --request UUID` | `assistance_status` with `requestId` |

Use only the owner's returned mode. For `form`, Cabin normally finds the controls. For `focused`, use HTTPS, locate the empty number by structure (`cabin snapshot --structure`) and focus it with `cabin focus REF` or the existing CDP client. The desktop script supplies the number placeholder. Placeholders go only to Cabin, never into the page.

The request includes preflight. For diagnosis without a prompt, use `cabin fill-check --kind card --mode form --origin https://shop.example.org` for a form-mode card, or `fill_check` with the matching request fields except `clientId`. A mode mismatch or refusal ends the attempt. Preserve the page and report the issue instead of retrying with another mode, source or category.

## Wait for the handback

Use the returned `requestId` for UUID. While `pending`, keep the task active and poll only the original request every 15 seconds. Pause page actions, reads and capture. A dropped CDP connection during card review is expected. If you lack the request ID, wait for the existing handoff to finish.

| Receipt | Next action |
| --- | --- |
| `pending`, `writing: true` | Cabin is writing. Keep polling. |
| `pending` with `filled` | The owner still has control. Remind them once to review the result, leave the card page if applicable and click **Done, resume** (已处理，继续). Keep polling. |
| `pending`, `uncertain: true` | Some fields may have been written. Share the `issue` code once, ask the owner to check the original page and keep polling. No second fill. |
| `declined` or `expired` | Stop this workflow. Leave the page intact. |
| `user_done` | Resume the same profile. With `resumedAfterFill: true`, resume immediately without another confirmation. The card may still be visible. Use only structural references, without reading or capturing filled data. |

A fill receipt covers only the fill. Proceed to Finish, submission, terms or payment only if the user separately authorized that action. If the outcome is unclear, check the original receipt or account status instead of submitting again.

## Focused continuation

On `user_done` with a nonempty `remaining`, the owner approved individual fields for two minutes from the number fill. Reconnect to the same profile and reselect the original tab if necessary. For each approved empty control:

1. Refresh structure and focus the exact control. Choose one literal label from the latest `remaining`. Use `{{CABIN:CARD_EXP}}` for combined expiry or `{{CABIN:CARD_EXP_M}}` and `{{CABIN:CARD_EXP_Y}}` for separate controls. Use `{{CABIN:CARD_CVC}}` only when offered.
2. Run `cabin fill-field --request UUID --placeholder 'LABEL'` with the actual label, or send `fill_field` with only `profileId`, `requestId` and `placeholder`.
3. Follow the updated list. Finish when empty. If blocked, revoke unused permission with `cabin cancel-fill --request UUID` or `cancel_fill` with both IDs. Polling does not extend the window.

## Optional positions for form mode

For nonstandard empty fields, use `--card-hints` with a single JSON argument or `cardHints` only if the full structure is verified. Use identical positions for preflight and the request. This example describes three sibling frames:

```json
{"cardNumber":[0,0],"expiry":[1,0],"cvc":[2,0]}
```

Count iframe indices from the merchant starting at zero. The final index counts **all** `input`, `select` and `textarea` elements in document order, including hidden controls. `[2]` means the third top-level control. Visible snapshot references omit hidden controls and cannot establish these indices. Omit unverified hints.

Include `cardNumber` and either `expiry` or both `month` and `year`. Optional roles are `cvc` and `cardholder`. Cabin checks each position and requires a common parent and recipient for split frames. Focused mode uses no hints.
