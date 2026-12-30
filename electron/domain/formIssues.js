// Only these fixed structural outcomes may cross the browser/automation boundary.
// Never pass through selectors, field names, locations or page error messages.
const ambiguous = new Set(['multiple_tabs', 'multiple_forms', 'field_conflict', 'duplicate_field']);
const writeIssues = new Set([
    'field_not_visible',
    'focus_changed',
    'input_rejected',
    'frame_changed',
    'field_validation',
    'card_type_unverified',
    'form_changed',
]);

export function sanitizeWriteIssue(value) {
    return writeIssues.has(value) ? value : 'form_changed';
}
const issues = new Set([
    ...ambiguous,
    ...writeIssues,
    'insecure_origin',
    'too_many_controls',
    'cross_origin_action',
    'unsupported_control',
    'not_editable',
    'expiry_layout',
    'missing_expiry',
    'unverified_field',
    'recipient_mismatch',
]);

export function sanitizeFormIssue(value) {
    return issues.has(value) ? value : undefined;
}

export function formIssueError(issue) {
    const code = ambiguous.has(issue) ? 'ambiguous_form' : 'unsafe_form';
    return Object.assign(new Error(code), { issue: sanitizeFormIssue(issue) });
}
