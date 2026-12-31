import type { OptionalEnvColumn } from '../../types';

export const optionalColWidths: Record<OptionalEnvColumn, number> = {
    timezone: 144,
    language: 84,
    notes: 150,
    createdAt: 116,
    id: 104,
};

interface Preferences {
    nameWidth: number;
    proxyWidth: number;
    groupWidth: number;
    optionalColumns: OptionalEnvColumn[];
}

// Use the pane's width, not the window. Docking the AI workspace or opening
// details must not shift the action buttons when a profile starts or stops.
export function getEnvironmentTableLayout(
    width: number,
    includeGroup: boolean,
    preferences: Preferences,
) {
    const inset = width >= 1150 ? 32 : width >= 900 ? 24 : width >= 700 ? 18 : 14;
    const available = Math.max(0, width - 2 * inset - 14); // border and vertical scrollbar
    const actionColumnWidth = available >= 790 ? 220 : available >= 478 ? 160 : 112;
    const statusColumnWidth = available >= 650 ? 96 : 86;
    const agentColumnWidth = 102;
    const lastUsedColumnWidth = 100;
    const narrowWindow = available < 920;

    let remaining = available - 44 - 160 - statusColumnWidth - actionColumnWidth;
    const reserve = (size: number) => {
        if (remaining < size) return false;
        remaining -= size;
        return true;
    };

    // The row also carries proxy and session text when their columns are folded.
    const showProxyCol = reserve(150);
    const showAgentCol = showProxyCol && reserve(agentColumnWidth);
    const activeOptionalCols = narrowWindow
        ? []
        : preferences.optionalColumns.filter((column) => reserve(optionalColWidths[column]));
    const showGroupCol = includeGroup && showAgentCol && reserve(88);
    const showLastUsedCol = showAgentCol && reserve(lastUsedColumnWidth);

    // Restore saved widths as the pane grows without overwriting them on resize.
    const expand = (requested: number, minimum: number) => {
        const extra = Math.max(0, Math.min(remaining, requested - minimum));
        remaining -= extra;
        return minimum + extra;
    };
    const nameColumnWidth = expand(preferences.nameWidth, 160);
    const proxyColumnWidth = showProxyCol ? expand(preferences.proxyWidth, 150) : 0;
    const groupColumnWidth = showGroupCol ? expand(preferences.groupWidth, 88) : 0;
    return {
        inset,
        narrowWindow,
        actionColumnWidth,
        statusColumnWidth,
        lastUsedColumnWidth,
        agentColumnWidth,
        showGroupCol,
        showLastUsedCol,
        showProxyCol,
        showAgentCol,
        activeOptionalCols,
        nameColumnWidth,
        proxyColumnWidth,
        groupColumnWidth,
    };
}
