import { useEffect, useState } from 'react';
import {
    automationApi,
    environmentApi,
    profileAssistanceApi,
    subscribeIpcEvent,
} from '../services';
import type { AutomationSession, CliApproval } from '../types';
import type { AssistanceRequest } from '../types/vault';

export type WorkspaceEvent = {
    at: number;
    profileId: string;
    kind: string;
    client?: string;
};

// One event-driven snapshot for the list, the assistance strip and the dock.
// The short history stores no page text, origin, grant, request ID or credentials.
export function useWorkspaceActivity() {
    const [sessions, setSessions] = useState<AutomationSession[]>([]);
    const [requests, setRequests] = useState<AssistanceRequest[]>([]);
    const [approval, setApproval] = useState<CliApproval | null>(null);
    const [events, setEvents] = useState<WorkspaceEvent[]>([]);

    useEffect(() => {
        let sessionVersion = 0;
        let requestVersion = 0;
        let approvalVersion = 0;
        let previous: AutomationSession[] = [];
        const record = (item: Omit<WorkspaceEvent, 'at'>) => {
            const entry = { ...item, at: Date.now() };
            setEvents((current) => [entry, ...current].slice(0, 15));
        };

        async function refreshSessions() {
            const version = ++sessionVersion;
            const next = await automationApi.listSessions().catch(() => null);
            if (version !== sessionVersion || !next) return;
            for (const item of previous) {
                if (!next.some((s) => s.sessionId === item.sessionId)) {
                    record({
                        kind: 'disconnected',
                        profileId: item.profileId,
                        client: item.client,
                    });
                }
            }
            for (const item of next) {
                if (!previous.some((s) => s.sessionId === item.sessionId)) {
                    record({ kind: 'connected', profileId: item.profileId, client: item.client });
                }
            }
            previous = next;
            setSessions(next);
        }
        async function refreshRequests() {
            const version = ++requestVersion;
            const next = await profileAssistanceApi
                .desktop()
                ?.pending()
                .catch(() => null);
            if (version === requestVersion && next) setRequests(next);
        }
        async function refreshApproval() {
            const version = ++approvalVersion;
            const next = await automationApi.cliApproval().catch(() => null);
            if (version === approvalVersion) setApproval(next);
        }
        const unsubscribe = [
            environmentApi.onStatusChanged(refreshSessions),
            profileAssistanceApi.onChange(refreshRequests),
            automationApi.onCliApproval(refreshApproval),
            subscribeIpcEvent('assistance-activity', (payload) => {
                const item = payload as WorkspaceEvent;
                if (typeof item?.kind === 'string' && typeof item.profileId === 'string') {
                    record({ kind: item.kind, profileId: item.profileId });
                }
            }),
        ];
        void refreshSessions();
        void refreshRequests();
        void refreshApproval();
        return () => {
            ++sessionVersion;
            ++requestVersion;
            ++approvalVersion;
            unsubscribe.forEach((stop) => stop());
        };
    }, []);
    return { sessions, requests, approval, events };
}
