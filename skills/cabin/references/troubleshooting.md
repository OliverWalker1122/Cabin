# Recover the original session

Use the error code and safe hint. Keep the original identity, proxy and page. If a submission may have succeeded, verify the receipt or account state before acting. Report an unknown outcome if it cannot be established.

| Symptom | Next step |
| --- | --- |
| `OFFLINE` | Check Cabin's **AI access** and the OS account. For Windows Cabin use Windows Node and a local project directory. Use `cabin doctor` for desktop diagnostics or `multichrome://diagnostics` for configured MCP. |
| `PAIRING_BUSY`, `COMMAND_BUSY` | Let the outstanding command finish. The desktop approval window may still be waiting. |
| `ACCESS_DENIED`, `ACCESS_CANCELLED` | Stop on denial. If the connection ended without a receipt, verify the outcome before proceeding. |
| `PROFILE_MISMATCH`, `PROFILE_AMBIGUOUS` | Check `cabin status` for `projectProfileId`. A bound project takes an exact ID or plain `cabin start`, even when the requested name is correct. Resolve any conflict with the owner. |
| `PROFILE_BUSY` | Wait for the designated profile. A second CDP client competes for the same session. |
| `NO_TAB`, `MULTIPLE_TABS`, `SESSION_ENDED` | Use `cabin tabs` and `cabin tab TAB` to select the intended existing tab. Tab IDs change after disconnect. |
| `STALE_REF` | On an ordinary page refresh the snapshot and locate the control again. Check the prior action's effect first. |
| `SENSITIVE_FIELD` | Use the authorized tool for this account. If the owner needs to act, preserve the page and explain the remaining step. |

## During a fill

- `CARD_REVIEW_ACTIVE`, `ASSISTANCE_PENDING` or a busy preflight takes precedence over connection troubleshooting. Poll only your own original request. Without its ID, wait for the existing owner to finish or decline it.
- Check `issue` in the preflight, desktop `error.issue` or MCP/API `error.details.issue`. For `site_not_found`, check the address bar origin. For `multiple_tabs`, the fill requires a unique matching tab, even if a tab is selected. Preserve open work and ask the owner to resolve ambiguity.
- For a rejected destination, unsupported form or uncertain write, keep the original page for review. Changing profiles or resending the fill could expose data or duplicate an action.
